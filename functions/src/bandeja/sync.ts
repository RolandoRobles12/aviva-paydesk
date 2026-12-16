import { getFirestore, type WriteBatch } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { concesionariosCollection } from "../firestore/concesionariosRepository";
import { nombreTienda } from "../kyc/expedientes/folio";
import { COL, estadoRef, faltantes, type ConfigBandeja } from "./config";
import { hilosConActividad, leerContacto, leerHilo, mensajesDelHilo } from "./hubspot";
import { mensajeDe, nombreContacto, vistaPrevia, type HiloHs, type MensajeBandeja } from "./tipos";

/**
 * El espejo de la bandeja en Firestore, al estilo del bot de redirección: un
 * cursor con traslape, los hilos con actividad desde ahí, y de cada uno sus
 * mensajes. No hay tarea programada: se sincroniza mientras alguien tiene la
 * bandeja abierta (la pantalla pregunta cada pocos segundos), con un candado para
 * que varias personas a la vez no multipliquen las llamadas a HubSpot.
 */
const db = () => getFirestore();
const SOLAPE_MS = 2 * 60 * 1000;
const CANDADO_MS = 4 * 60 * 1000;
const MAX_INTENTOS = 5;
const CONCURRENCIA = 5;
const REFRESCAR_CONTACTO_MS = 24 * 3600 * 1000;
/**
 * Sin tienda ni expediente ligado se vuelve a buscar seguido: el expediente pudo
 * crearse después de que la conversación se trajo (la invitación llega a un chat
 * que ya existía) y el asistente solo contesta conversaciones ligadas.
 */
const REFRESCAR_SIN_TIENDA_MS = 2 * 60 * 1000;

export interface TiendaLigada {
  /** Una tienda de Paydesk, o un expediente KYC (la tienda todavía no se da de alta). */
  tipo: "tienda" | "expediente";
  id: string;
  nombre: string;
  /** La ligó alguien de Aviva a mano (si no, se encontró por el correo o el teléfono). */
  manual: boolean;
}

export interface HiloBandeja {
  id: string;
  contactoId: string | null;
  nombre: string;
  telefono: string | null;
  email: string | null;
  tienda: TiendaLigada | null;
  estado: "OPEN" | "CLOSED";
  canalId: string;
  cuentaCanalId: string;
  ultimoMs: number;
  ultimoEntranteMs: number | null;
  ultimaDireccion: "entrante" | "saliente" | null;
  vistaPrevia: string;
  /** Hasta cuándo lo leyó el equipo (la bandeja es compartida, como un WhatsApp Business). */
  leidoMs: number;
  noLeidos: number;
  plantilla: { solicitadaMs: number; por: string } | null;
  sincronizadoMs: number;
  contactoLeidoMs: number;
}

export const hiloRef = (id: string) => db().collection(COL.hilos).doc(id);

const ultimos10 = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "").slice(-10);

/** Con qué tienda se habla: la ligada a mano, la tienda de Paydesk del correo, o el expediente KYC del correo o teléfono. */
async function buscarTienda(contactoId: string | null, email: string | null, telefono: string | null): Promise<TiendaLigada | null> {
  if (contactoId) {
    const manual = await db().collection(COL.contactos).doc(contactoId).get();
    if (manual.exists) {
      const ligada = (manual.data()?.tienda as TiendaLigada | null) ?? null;
      // Ligada a mano a un expediente que ya se volvió tienda (se ligó a la tienda de Paydesk): se muestra la tienda.
      if (ligada?.tipo === "expediente") {
        const e = (await db().collection("paydesk_kyc_expedientes").doc(ligada.id).get()).data();
        if (e?.concesionarioId) {
          const t = await concesionariosCollection().doc(String(e.concesionarioId)).get();
          if (t.exists) return { tipo: "tienda", id: t.id, nombre: String(t.data()?.nombre ?? t.id), manual: true };
        }
      }
      return ligada;
    }
  }
  if (email) {
    const t = await concesionariosCollection().where("usuarios", "array-contains", email.toLowerCase()).limit(1).get();
    const d = t.docs[0];
    if (d) return { tipo: "tienda", id: d.id, nombre: String(d.data().nombre ?? d.id), manual: false };
  }
  const tel = ultimos10(telefono);
  if (!email && tel.length < 10) return null;
  const exps = await db()
    .collection("paydesk_kyc_expedientes")
    .select("contacto", "numeroTienda", "nombreTienda", "estado", "concesionarioId")
    .get();
  for (const d of exps.docs) {
    const e = d.data();
    if (e.estado === "cancelado") continue;
    const mismoCorreo = !!email && String(e.contacto?.email ?? "").toLowerCase() === email.toLowerCase();
    const mismoTel = tel.length === 10 && ultimos10(e.contacto?.telefono) === tel;
    if (!mismoCorreo && !mismoTel) continue;
    if (e.concesionarioId) {
      const t = await concesionariosCollection().doc(String(e.concesionarioId)).get();
      if (t.exists) return { tipo: "tienda", id: t.id, nombre: String(t.data()?.nombre ?? t.id), manual: false };
    }
    return { tipo: "expediente", id: d.id, nombre: nombreTienda(e as { numeroTienda: string | null; nombreTienda: string }), manual: false };
  }
  return null;
}

async function escribirEnLotes(escrituras: Array<(b: WriteBatch) => void>) {
  for (let i = 0; i < escrituras.length; i += 450) {
    const b = db().batch();
    escrituras.slice(i, i + 450).forEach((w) => w(b));
    await b.commit();
  }
}

/**
 * Trae un hilo de HubSpot y actualiza su espejo: mensajes nuevos o que cambiaron
 * de estado (enviado → entregado → leído), datos del contacto y la tienda.
 * `inicial`: la primera sincronización de la bandeja; lo que ya había se da por leído.
 */
export async function sincronizarHilo(
  threadId: string,
  cfg: ConfigBandeja,
  opts: { hilo?: HiloHs; inicial?: boolean } = {},
): Promise<HiloBandeja | null> {
  const ref = hiloRef(threadId);
  const [hilo, crudos, previoSnap] = await Promise.all([
    opts.hilo ? Promise.resolve(opts.hilo) : leerHilo(threadId),
    mensajesDelHilo(threadId),
    ref.get(),
  ]);
  if (String(hilo.originalChannelId ?? cfg.canalId) !== cfg.canalId) return null;
  if (cfg.cuentaCanalId && hilo.originalChannelAccountId !== undefined && String(hilo.originalChannelAccountId) !== cfg.cuentaCanalId)
    return null;
  const previo = previoSnap.exists ? (previoSnap.data() as HiloBandeja) : null;
  const ahora = Date.now();

  const mensajes = crudos
    .map(mensajeDe)
    .filter((m): m is MensajeBandeja => !!m)
    .sort((a, b) => a.elMs - b.elMs);

  const existentes = await ref.collection("mensajes").select("estado", "error", "texto").get();
  const vistos = new Map(existentes.docs.map((d) => [d.id, d.data()]));
  const cambios = mensajes.filter((m) => {
    const v = vistos.get(m.id);
    return !v || v.estado !== m.estado || v.error !== m.error || v.texto !== m.texto;
  });
  // merge: no se toca `enviadoPor`, que solo sabe Paydesk.
  await escribirEnLotes(cambios.map((m) => (b: WriteBatch) => b.set(ref.collection("mensajes").doc(m.id), m, { merge: true })));

  const contactoId = hilo.associatedContactId !== undefined ? String(hilo.associatedContactId) : null;
  const telefono = mensajes.find((m) => m.telefono)?.telefono ?? previo?.telefono ?? null;
  let { nombre, email, tienda, contactoLeidoMs } = previo ?? { nombre: "", email: null, tienda: null, contactoLeidoMs: 0 };
  const refrescar = !tienda ? REFRESCAR_SIN_TIENDA_MS : REFRESCAR_CONTACTO_MS;
  if (!previo || previo.contactoId !== contactoId || ahora - (contactoLeidoMs ?? 0) > refrescar) {
    try {
      const p = contactoId ? await leerContacto(contactoId) : {};
      nombre = nombreContacto(p) || mensajes.find((m) => m.direccion === "entrante" && m.remitente)?.remitente || "";
      email = p.email?.trim().toLowerCase() || null;
      tienda = await buscarTienda(contactoId, email, telefono ?? p.hs_whatsapp_phone_number ?? p.mobilephone ?? p.phone ?? null);
      contactoLeidoMs = ahora;
    } catch (err) {
      logger.warn(`bandeja: no se pudo leer el contacto del hilo ${threadId}`, err);
    }
  }

  const ultimo = mensajes[mensajes.length - 1];
  const entrantes = mensajes.filter((m) => m.direccion === "entrante");
  const ultimoEntranteMs = entrantes.length ? entrantes[entrantes.length - 1].elMs : null;
  const leidoMs = previo?.leidoMs ?? (opts.inicial ? ahora : 0);
  const doc: HiloBandeja = {
    id: threadId,
    contactoId,
    nombre: nombre || telefono || "Sin nombre",
    telefono,
    email,
    tienda,
    estado: hilo.status === "CLOSED" ? "CLOSED" : "OPEN",
    canalId: String(hilo.originalChannelId ?? cfg.canalId),
    cuentaCanalId: hilo.originalChannelAccountId !== undefined ? String(hilo.originalChannelAccountId) : cfg.cuentaCanalId,
    ultimoMs: ultimo?.elMs ?? previo?.ultimoMs ?? 0,
    ultimoEntranteMs,
    ultimaDireccion: ultimo?.direccion ?? null,
    vistaPrevia: ultimo ? vistaPrevia(ultimo) : "",
    leidoMs,
    noLeidos: entrantes.filter((m) => m.elMs > leidoMs).length,
    plantilla: previo?.plantilla ?? null,
    sincronizadoMs: ahora,
    contactoLeidoMs: contactoLeidoMs ?? 0,
  };
  await ref.set(doc);
  return doc;
}

interface EstadoSync {
  cursorMs?: number;
  ultimaMs?: number;
  bloqueadoHasta?: number;
  pendientes?: Record<string, number>;
  error?: string | null;
  errorMs?: number | null;
}

export async function estadoSync(): Promise<EstadoSync> {
  return ((await estadoRef().get()).data() as EstadoSync | undefined) ?? {};
}

/**
 * Trae lo nuevo de la bandeja. Si otra persona sincronizó hace menos de
 * `minimoSeg` segundos, o hay una sincronización en curso, no hace nada: la
 * pantalla lee lo que ya está en Firestore.
 */
export async function sincronizarBandeja(cfg: ConfigBandeja, minimoSeg = 8): Promise<{ omitida: boolean; hilos: number; errores: number }> {
  if (faltantes(cfg).length) return { omitida: true, hilos: 0, errores: 0 };
  const ahora = Date.now();
  const tomado = await db().runTransaction(async (tx) => {
    const d = ((await tx.get(estadoRef())).data() as EstadoSync | undefined) ?? {};
    if ((d.bloqueadoHasta ?? 0) > ahora) return null;
    if (d.ultimaMs && ahora - d.ultimaMs < minimoSeg * 1000) return null;
    tx.set(estadoRef(), { bloqueadoHasta: ahora + CANDADO_MS }, { merge: true });
    return d;
  });
  if (!tomado) return { omitida: true, hilos: 0, errores: 0 };

  const inicial = !tomado.cursorMs;
  const desde = tomado.cursorMs ? tomado.cursorMs - SOLAPE_MS : ahora - cfg.diasIniciales * 864e5;
  const pendientes = { ...(tomado.pendientes ?? {}) };
  try {
    const conActividad = await hilosConActividad(cfg.inboxId, desde);
    const objetivos = new Map<string, HiloHs | undefined>(conActividad.map((h) => [String(h.id), h]));
    for (const id of Object.keys(pendientes)) if (!objetivos.has(id)) objetivos.set(id, undefined);

    let errores = 0;
    const lista = [...objetivos.entries()];
    for (let i = 0; i < lista.length; i += CONCURRENCIA) {
      await Promise.all(
        lista.slice(i, i + CONCURRENCIA).map(async ([id, hilo]) => {
          try {
            await sincronizarHilo(id, cfg, { hilo, inicial });
            delete pendientes[id];
          } catch (err) {
            errores++;
            const n = (pendientes[id] ?? 0) + 1;
            if (n >= MAX_INTENTOS) {
              delete pendientes[id];
              logger.error(`bandeja: el hilo ${id} se descartó tras ${MAX_INTENTOS} intentos`, err);
            } else {
              pendientes[id] = n;
              logger.warn(`bandeja: falló el hilo ${id} (intento ${n})`, err);
            }
          }
        }),
      );
    }
    // mergeFields reemplaza `pendientes` completo (con merge, los hilos ya resueltos se quedarían en el mapa).
    await estadoRef().set(
      { cursorMs: ahora, ultimaMs: Date.now(), bloqueadoHasta: 0, pendientes, error: null, errorMs: null },
      { mergeFields: ["cursorMs", "ultimaMs", "bloqueadoHasta", "pendientes", "error", "errorMs"] },
    );
    return { omitida: false, hilos: objetivos.size, errores };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await estadoRef().set({ bloqueadoHasta: 0, ultimaMs: Date.now(), error: msg, errorMs: Date.now() }, { merge: true });
    throw err;
  }
}
