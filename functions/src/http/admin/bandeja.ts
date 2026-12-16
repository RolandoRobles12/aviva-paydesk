import { onCall, onRequest, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { z } from "zod";
import { assertAdmin, assertSuperAdmin, type AdminCaller } from "../../auth/adminGuard";
import { esLimiteExcedido, limitar, MENSAJE_LIMITE } from "../../auth/rateLimit";
import { AppCheckError, exigirAppCheckHttp } from "../../auth/appCheck";
import { verifyBearerToken } from "../../auth/requestAuth";
import { parseMultipart } from "../multipart";
import { ArchivosInvalidosError } from "../unirArchivos";
import { getAdminRosterEntry } from "../../firestore/adminsRepository";
import { getConcesionario } from "../../firestore/concesionariosRepository";
import { conBitacora } from "../../firestore/bitacoraConfig";
import { urlHiloHubspot } from "../../hubspot/ligas";
import { nombreTienda } from "../../kyc/expedientes/folio";
import { COL, configRef, estadoRef, faltantes, leerConfig, type ConfigBandeja } from "../../bandeja/config";
import {
  actualizarContacto,
  cambiarEstadoHilo,
  enviarMensaje,
  ErrorHubspot,
  leerActor,
  listarBandejas,
  listarCuentasWhatsapp,
  subirArchivo,
  urlArchivo,
} from "../../bandeja/hubspot";
import { expedienteAtendido, leerEstadoBot, pausarBot, type MotivoBot } from "../../bandeja/bot";
import { estadoSync, hiloRef, sincronizarBandeja, sincronizarHilo, type HiloBandeja, type TiendaLigada } from "../../bandeja/sync";
import {
  cerrarDesde,
  cierreVentana,
  conFirma,
  MAX_PIE,
  MAX_TEXTO,
  mensajeDe,
  revisarArchivo,
  ventanaAbierta,
  vistaPrevia,
  type MensajeBandeja,
} from "../../bandeja/tipos";

/**
 * Bandeja de WhatsApp en el panel (/admin/bandeja): el equipo de Aviva conversa
 * con las tiendas. Cualquier admin la usa; la configuración es de super admins.
 * Ver bandeja/tipos.ts y docs/ARCHITECTURE.md, «Bandeja de WhatsApp».
 */
const OPCIONES = { region: "us-central1", secrets: ["HUBSPOT_PRIVATE_APP_TOKEN"] };

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  return r.data;
}

/** Un error de HubSpot, en palabras para quien usa la bandeja. */
function errorHubspot(err: unknown, accion: string): never {
  if (err instanceof HttpsError) throw err;
  logger.error(`bandeja: ${accion}`, err);
  if (err instanceof ErrorHubspot && (err.status === 401 || err.status === 403))
    throw new HttpsError(
      "failed-precondition",
      `HubSpot no dio permiso para ${accion}. Revisa que el private app de Paydesk tenga los permisos de Conversaciones.`,
    );
  throw new HttpsError("unavailable", `No se pudo ${accion} en HubSpot. Intenta de nuevo en un momento.`);
}

async function configLista(): Promise<ConfigBandeja> {
  const cfg = await leerConfig();
  const f = faltantes(cfg);
  if (f.length)
    throw new HttpsError("failed-precondition", `La bandeja no está configurada: falta ${f.join(", ")}. Un super admin la configura en Configuración → Bandeja de WhatsApp.`);
  return cfg;
}

async function hiloExistente(threadId: string): Promise<HiloBandeja> {
  const snap = await hiloRef(threadId).get();
  if (!snap.exists) throw new HttpsError("not-found", "No encontramos esa conversación.");
  return snap.data() as HiloBandeja;
}

/** Lo que la pantalla necesita de un hilo, con la ventana de 24 h ya calculada. */
function vista(h: HiloBandeja, ahora = Date.now()) {
  return {
    ...h,
    ventanaAbierta: ventanaAbierta(h.ultimoEntranteMs, ahora),
    cierreVentanaMs: cierreVentana(h.ultimoEntranteMs, ahora),
    cerrarDesdeMs: cerrarDesde(h.ultimoEntranteMs, ahora),
  };
}

/** Quién manda: un admin de un callable o el dueño del token de una subida. */
type Quien = Pick<AdminCaller, "uid" | "email">;

async function nombreDe(caller: Quien): Promise<string | null> {
  const r = await getAdminRosterEntry(caller.uid).catch(() => null);
  return r?.displayName?.trim() || caller.email?.split("@")[0] || null;
}

const ThreadId = z.string().regex(/^\d{1,30}$/, "Conversación inválida.");

// --- Lista de conversaciones ---

export const adminBandejaHilos = onCall({ ...OPCIONES, timeoutSeconds: 300 }, async (request) => {
  assertAdmin(request);
  const cfg = await leerConfig();
  const f = faltantes(cfg);
  if (f.length) return { configurada: false, faltantes: f, hilos: [], sync: null };

  let syncError: string | null = null;
  try {
    await sincronizarBandeja(cfg);
  } catch (err) {
    syncError = err instanceof ErrorHubspot && (err.status === 401 || err.status === 403)
      ? "HubSpot no dio permiso de leer la bandeja: revisa los permisos de Conversaciones del private app."
      : "No se pudo traer lo nuevo de HubSpot; se muestra lo último que se guardó.";
    logger.error("bandeja: falló la sincronización", err);
  }
  const [snap, estado] = await Promise.all([
    getFirestore().collection(COL.hilos).orderBy("ultimoMs", "desc").limit(300).get(),
    estadoSync(),
  ]);
  const ahora = Date.now();
  return {
    configurada: true,
    faltantes: [],
    hilos: snap.docs.map((d) => vista(d.data() as HiloBandeja, ahora)),
    sync: { ultimaMs: estado.ultimaMs ?? null, error: syncError ?? estado.error ?? null },
  };
});

// --- Una conversación ---

export const adminBandejaHilo = onCall({ ...OPCIONES, timeoutSeconds: 120 }, async (request) => {
  assertAdmin(request);
  const { threadId, marcarLeido } = parse(
    z.object({ threadId: ThreadId, marcarLeido: z.boolean().default(true) }),
    request.data,
  );
  const cfg = await configLista();
  const ref = hiloRef(threadId);
  let hilo = (await ref.get()).data() as HiloBandeja | undefined;
  let syncError: string | null = null;
  // Mientras la conversación está abierta en pantalla se pregunta cada pocos segundos: a HubSpot, como mucho cada 3 s.
  if (!hilo || Date.now() - (hilo.sincronizadoMs ?? 0) > 3000) {
    try {
      hilo = (await sincronizarHilo(threadId, cfg)) ?? hilo;
    } catch (err) {
      if (!hilo) errorHubspot(err, "abrir la conversación");
      syncError = "No se pudo traer lo nuevo de HubSpot; se muestra lo último que se guardó.";
      logger.warn(`bandeja: no se pudo sincronizar el hilo ${threadId}`, err);
    }
  }
  if (!hilo) throw new HttpsError("not-found", "Esa conversación no es del WhatsApp de tiendas.");
  if (marcarLeido && (hilo.noLeidos > 0 || hilo.leidoMs < hilo.ultimoMs)) {
    const leidoMs = Math.max(Date.now(), hilo.ultimoMs);
    await ref.update({ leidoMs, noLeidos: 0 });
    hilo = { ...hilo, leidoMs, noLeidos: 0 };
  }
  const snap = await ref.collection("mensajes").orderBy("elMs", "desc").limit(400).get();
  return {
    hilo: vista(hilo),
    mensajes: snap.docs.map((d) => d.data() as MensajeBandeja).reverse(),
    urlHubspot: await urlHiloHubspot(threadId),
    plantillaDisponible: !!cfg.propiedadPlantilla,
    syncError,
    bot: await vistaBot(threadId, hilo, cfg),
  };
});

/** Los estados en los que el asistente no atiende. */
const ESTADOS_EXPEDIENTE: Record<string, string> = {
  cancelado: "cancelado",
  firmado: "firmado y sin documentos por actualizar",
};

/** Lo último que hizo el asistente en la conversación, en palabras. */
const ULTIMA_REVISION: Record<MotivoBot, string> = {
  contesto: "contestó",
  sin_expediente: "no contestó: la conversación no estaba ligada a un expediente",
  expediente_inactivo: "no contestó: el expediente no estaba en curso",
  humano: "no contestó: alguien de Aviva había escrito en las últimas 12 horas",
  pausado: "no contestó: estaba pausado",
  fallo_claude: "no pudo contestar: falló la llamada a Claude (se reintenta cada minuto; a la tercera falla avisa a la tienda y pasa con una persona)",
};

/**
 * El asistente en esta conversación, para la bandeja: si contesta aquí y, si no,
 * por qué; si está pausado, y qué hizo la última vez.
 */
async function vistaBot(threadId: string, hilo: HiloBandeja, cfg: ConfigBandeja) {
  const e = await leerEstadoBot(threadId);
  const pausado = (e?.pausadoHastaMs ?? 0) > Date.now();
  const ultima = e?.ultimaRevision ? { ms: e.ultimaRevision.ms, texto: ULTIMA_REVISION[e.ultimaRevision.motivo] ?? e.ultimaRevision.motivo } : null;
  const base = {
    activo: cfg.botActivo,
    pausado,
    pausadoPor: pausado ? (e?.pausadoPor ?? null) : null,
    pausadoHastaMs: pausado ? e!.pausadoHastaMs! : null,
    ultimaRevision: ultima,
  };
  if (!cfg.botActivo)
    return { ...base, atiende: false, motivo: "El asistente está apagado: se prende en Configuración → Bandeja de WhatsApp." };
  const atendido = await expedienteAtendido(hilo);
  if ("motivo" in atendido)
    return {
      ...base,
      atiende: false,
      motivo:
        atendido.motivo === "sin_expediente"
          ? "El asistente no contesta aquí: la conversación no está ligada a un expediente en curso. Lígala con «Ligar tienda»."
          : `El asistente no contesta aquí: el expediente está ${ESTADOS_EXPEDIENTE[atendido.estado ?? ""] ?? atendido.estado}.`,
    };
  return { ...base, atiende: true, motivo: null };
}

/** Pausar o reactivar el bot de expedientes en una conversación. */
export const adminBandejaBot = onCall(OPCIONES, async (request) => {
  const caller = assertAdmin(request);
  const { threadId, pausar } = parse(z.object({ threadId: ThreadId, pausar: z.boolean() }), request.data);
  const cfg = await leerConfig();
  const hilo = await hiloExistente(threadId);
  await pausarBot(threadId, pausar, caller.email ?? caller.uid);
  return { bot: await vistaBot(threadId, hilo, cfg) };
});

// --- Responder ---

export const adminBandejaEnviar = onCall({ ...OPCIONES, timeoutSeconds: 60 }, async (request) => {
  const caller = assertAdmin(request);
  const { threadId, texto } = parse(
    z.object({
      threadId: ThreadId,
      texto: z.string().trim().min(1, "Escribe un mensaje.").max(MAX_TEXTO, `El mensaje pasa de ${MAX_TEXTO} caracteres.`),
    }),
    request.data,
  );
  return { mensaje: await enviarAlHilo(caller, threadId, texto, null) };
});

interface ArchivoParaEnviar {
  nombre: string;
  mime: string;
  tipo: "imagen" | "video" | "archivo";
  contenido: Buffer;
}

/**
 * Manda un mensaje a la conversación (texto, o un archivo con pie opcional),
 * lo guarda en el espejo y actualiza el hilo. Revisa la ventana de 24 h con lo
 * último de HubSpot, no con lo que tenía la pantalla.
 */
async function enviarAlHilo(
  caller: Quien,
  threadId: string,
  texto: string,
  archivo: ArchivoParaEnviar | null,
): Promise<MensajeBandeja> {
  await limitar("bandejaEnviar", caller.uid, { max: 60, ventanaSeg: 600 });
  const cfg = await configLista();
  let hilo: HiloBandeja | null;
  try {
    hilo = await sincronizarHilo(threadId, cfg);
  } catch (err) {
    errorHubspot(err, "revisar la conversación antes de enviar");
  }
  if (!hilo) throw new HttpsError("not-found", "Esa conversación no es del WhatsApp de tiendas.");
  if (!ventanaAbierta(hilo.ultimoEntranteMs))
    throw new HttpsError(
      "failed-precondition",
      "Pasaron más de 24 horas desde el último mensaje de la tienda: WhatsApp solo deja mandar una plantilla. Usa «Enviar plantilla».",
    );

  let fileId: string | undefined;
  if (archivo) {
    try {
      fileId = await subirArchivo(archivo);
    } catch (err) {
      if (err instanceof ErrorHubspot && (err.status === 401 || err.status === 403))
        throw new HttpsError(
          "failed-precondition",
          "HubSpot no dio permiso para subir el archivo. Revisa que el private app de Paydesk tenga el permiso «files».",
        );
      errorHubspot(err, "subir el archivo");
    }
  }

  const nombre = await nombreDe(caller);
  const firmado = cfg.firmar ? conFirma(texto, nombre) : texto;
  let enviado;
  try {
    enviado = await enviarMensaje(threadId, {
      texto: firmado,
      remitenteActorId: cfg.remitenteActorId,
      canalId: hilo.canalId || cfg.canalId,
      cuentaCanalId: hilo.cuentaCanalId || cfg.cuentaCanalId,
      fileId,
    });
  } catch (err) {
    errorHubspot(err, archivo ? "enviar el archivo" : "enviar el mensaje");
  }
  const ahora = Date.now();
  const base = mensajeDe(enviado);
  const adjuntosLocales = archivo && fileId ? [{ tipo: archivo.tipo, nombre: archivo.nombre, fileId, url: null }] : [];
  const mensaje: MensajeBandeja = {
    ...(base ?? {
      id: String(enviado.id),
      direccion: "saliente" as const,
      texto: firmado,
      elMs: ahora,
      estado: "enviado" as const,
      error: null,
      remitente: null,
      telefono: null,
      adjuntos: adjuntosLocales,
    }),
    enviadoPor: { email: caller.email ?? caller.uid, nombre },
  };
  // Si HubSpot no devolvió el adjunto en la respuesta, se guarda el que se mandó para que se vea de inmediato.
  if (!mensaje.adjuntos.length && adjuntosLocales.length) mensaje.adjuntos = adjuntosLocales;
  const ref = hiloRef(threadId);
  await ref.collection("mensajes").doc(mensaje.id).set(mensaje, { merge: true });
  await ref.update({
    ultimoMs: Math.max(hilo.ultimoMs, mensaje.elMs),
    ultimaDireccion: "saliente",
    vistaPrevia: vistaPrevia(mensaje),
    leidoMs: Math.max(hilo.leidoMs, mensaje.elMs),
    noLeidos: 0,
  });
  return mensaje;
}

/**
 * Manda una foto, un video o un documento (multipart: `threadId`, `texto`
 * opcional como pie y un `file`). Es onRequest porque un callable no recibe
 * multipart, igual que las subidas de documentos.
 */
export const adminBandejaEnviarArchivo = onRequest(
  { ...OPCIONES, cors: true, timeoutSeconds: 120, memory: "512MiB" as const },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method Not Allowed");
      return;
    }
    try {
      await exigirAppCheckHttp(req);
      const auth = await verifyBearerToken(req);
      if (!auth?.admin) {
        res.status(401).json({ error: "Esta operación requiere una cuenta de administrador de Aviva." });
        return;
      }
      const { fields, files } = await parseMultipart(req);
      if (files.length !== 1) {
        res.status(400).json({ error: "Manda un archivo a la vez." });
        return;
      }
      const threadId = ThreadId.safeParse(fields.threadId ?? "");
      if (!threadId.success) {
        res.status(400).json({ error: "Conversación inválida." });
        return;
      }
      const texto = (fields.texto ?? "").trim();
      if (texto.length > MAX_PIE) {
        res.status(400).json({ error: `El pie del archivo pasa de ${MAX_PIE} caracteres.` });
        return;
      }
      const f = files[0];
      const revisado = revisarArchivo(f.fileName, f.mimeType, f.buffer.length);
      if (!revisado.ok) {
        res.status(400).json({ error: revisado.error });
        return;
      }
      const mensaje = await enviarAlHilo({ uid: auth.uid, email: auth.email }, threadId.data, texto, {
        nombre: f.fileName.replace(/[\r\n"]/g, "_").slice(0, 200) || "archivo",
        mime: revisado.mime,
        tipo: revisado.tipo,
        contenido: f.buffer,
      });
      res.status(200).json({ mensaje });
    } catch (err) {
      if (err instanceof AppCheckError) {
        res.status(403).json({ error: err.message });
        return;
      }
      if (esLimiteExcedido(err)) {
        res.status(429).json({ error: MENSAJE_LIMITE });
        return;
      }
      if (err instanceof ArchivosInvalidosError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof HttpsError) {
        res.status(err.httpErrorCode.status).json({ error: err.message });
        return;
      }
      logger.error("adminBandejaEnviarArchivo: falló", err);
      res.status(500).json({ error: "No se pudo mandar el archivo. Intenta de nuevo en un momento." });
    }
  },
);

// --- Plantilla (ventana de 24 h cerrada) ---

export const adminBandejaPlantilla = onCall(OPCIONES, async (request) => {
  const caller = assertAdmin(request);
  const { threadId } = parse(z.object({ threadId: ThreadId }), request.data);
  await limitar("bandejaPlantilla", caller.uid, { max: 20, ventanaSeg: 3600 });
  const cfg = await configLista();
  if (!cfg.propiedadPlantilla)
    throw new HttpsError("failed-precondition", "No hay plantilla configurada. Un super admin la configura en Configuración → Bandeja de WhatsApp.");
  const hilo = await hiloExistente(threadId);
  if (!hilo.contactoId) throw new HttpsError("failed-precondition", "La conversación no tiene un contacto de HubSpot ligado.");
  if (ventanaAbierta(hilo.ultimoEntranteMs))
    throw new HttpsError("failed-precondition", "La ventana de 24 horas sigue abierta: puedes escribir normal.");
  if (hilo.plantilla && Date.now() - hilo.plantilla.solicitadaMs < 10 * 60 * 1000)
    throw new HttpsError("failed-precondition", "Ya se pidió la plantilla hace menos de 10 minutos. Espera a que llegue o a que la tienda conteste.");
  try {
    await actualizarContacto(hilo.contactoId, { [cfg.propiedadPlantilla]: new Date().toISOString() });
  } catch (err) {
    if (err instanceof ErrorHubspot && err.status === 400)
      throw new HttpsError(
        "failed-precondition",
        `HubSpot no aceptó la propiedad «${cfg.propiedadPlantilla}» del contacto. Revisa que exista (texto de una línea).`,
      );
    errorHubspot(err, "pedir la plantilla");
  }
  const plantilla = { solicitadaMs: Date.now(), por: caller.email ?? caller.uid };
  await hiloRef(threadId).update({ plantilla });
  return { plantilla };
});

// --- Cerrar / reabrir, archivos, tienda ---

export const adminBandejaEstado = onCall(OPCIONES, async (request) => {
  assertAdmin(request);
  const { threadId, estado } = parse(z.object({ threadId: ThreadId, estado: z.enum(["OPEN", "CLOSED"]) }), request.data);
  const hilo = await hiloExistente(threadId);
  if (estado === "CLOSED" && cerrarDesde(hilo.ultimoEntranteMs) !== null)
    throw new HttpsError(
      "failed-precondition",
      "La tienda escribió en los últimos 2 días: la conversación se puede cerrar cuando pasen 2 días sin mensajes suyos.",
    );
  try {
    await cambiarEstadoHilo(threadId, estado);
  } catch (err) {
    errorHubspot(err, estado === "CLOSED" ? "cerrar la conversación" : "reabrir la conversación");
  }
  await hiloRef(threadId).update({ estado });
  return { estado };
});

export const adminBandejaAdjunto = onCall(OPCIONES, async (request) => {
  const caller = assertAdmin(request);
  const { threadId, mensajeId, fileId } = parse(
    z.object({ threadId: ThreadId, mensajeId: z.string().min(1).max(100), fileId: z.string().min(1).max(100) }),
    request.data,
  );
  await limitar("bandejaAdjunto", caller.uid, { max: 300, ventanaSeg: 600 });
  // Solo archivos de esa conversación: la función no abre cualquier archivo de HubSpot.
  const m = (await hiloRef(threadId).collection("mensajes").doc(mensajeId).get()).data() as MensajeBandeja | undefined;
  const adjunto = m?.adjuntos?.find((a) => a.fileId === fileId);
  if (!adjunto) throw new HttpsError("not-found", "No encontramos ese archivo en la conversación.");
  if (adjunto.url) return { url: adjunto.url };
  try {
    return { url: await urlArchivo(fileId) };
  } catch (err) {
    errorHubspot(err, "abrir el archivo");
  }
});

export const adminBandejaLigarTienda = onCall(OPCIONES, async (request) => {
  const caller = assertAdmin(request);
  const { threadId, tienda } = parse(
    z.object({
      threadId: ThreadId,
      tienda: z.object({ tipo: z.enum(["tienda", "expediente"]), id: z.string().min(1).max(200) }).nullable(),
    }),
    request.data,
  );
  const hilo = await hiloExistente(threadId);
  let ligada: TiendaLigada | null = null;
  if (tienda?.tipo === "tienda") {
    const t = await getConcesionario(tienda.id);
    if (!t) throw new HttpsError("not-found", "No existe esa tienda en Paydesk.");
    ligada = { tipo: "tienda", id: tienda.id, nombre: t.nombre, manual: true };
  } else if (tienda?.tipo === "expediente") {
    const e = (await getFirestore().collection("paydesk_kyc_expedientes").doc(tienda.id).get()).data();
    if (!e) throw new HttpsError("not-found", "No existe ese expediente.");
    ligada = { tipo: "expediente", id: tienda.id, nombre: nombreTienda(e as { numeroTienda: string | null; nombreTienda: string }), manual: true };
  }
  // La liga es del contacto: vale para todas sus conversaciones.
  const db = getFirestore();
  if (hilo.contactoId) {
    await db.collection(COL.contactos).doc(hilo.contactoId).set({
      tienda: ligada,
      por: caller.email ?? caller.uid,
      el: FieldValue.serverTimestamp(),
    });
    const otros = await db.collection(COL.hilos).where("contactoId", "==", hilo.contactoId).get();
    const b = db.batch();
    otros.docs.forEach((d) => b.update(d.ref, { tienda: ligada }));
    await b.commit();
  } else {
    await hiloRef(threadId).update({ tienda: ligada });
  }
  return { tienda: ligada };
});

// --- Configuración (super admins) ---

async function opcionesHubspot(cfg: ConfigBandeja) {
  const intentar = async <T>(fn: () => Promise<T>): Promise<{ datos: T | null; error: string | null }> => {
    try {
      return { datos: await fn(), error: null };
    } catch (err) {
      return { datos: null, error: err instanceof Error ? err.message : String(err) };
    }
  };
  const [bandejas, cuentas, actor] = await Promise.all([
    intentar(listarBandejas),
    intentar(() => listarCuentasWhatsapp(cfg.canalId)),
    cfg.remitenteActorId ? intentar(() => leerActor(cfg.remitenteActorId)) : Promise.resolve({ datos: null, error: null }),
  ]);
  return { bandejas, cuentas, actor };
}

export const adminBandejaGetConfig = onCall({ ...OPCIONES, timeoutSeconds: 60 }, async (request: CallableRequest<unknown>) => {
  assertSuperAdmin(request);
  const cfg = await leerConfig();
  const estado = await estadoSync();
  return {
    config: cfg,
    faltantes: faltantes(cfg),
    sync: { ultimaMs: estado.ultimaMs ?? null, error: estado.error ?? null, pendientes: Object.keys(estado.pendientes ?? {}).length },
    hubspot: await opcionesHubspot(cfg),
  };
});

const ConfigSchema = z.object({
  inboxId: z.string().trim().max(40).regex(/^\d*$/, "La bandeja es un número."),
  canalId: z.string().trim().max(20).regex(/^\d*$/, "El canal es un número."),
  cuentaCanalId: z.string().trim().max(40).regex(/^\d*$/, "La cuenta de WhatsApp es un número."),
  remitenteActorId: z.string().trim().max(40).regex(/^(A-\d+)?$/, "El usuario que envía se escribe como A-12345."),
  propiedadPlantilla: z.string().trim().max(100).regex(/^[a-z0-9_]*$/, "El nombre interno de la propiedad va en minúsculas, sin espacios."),
  firmar: z.boolean(),
  diasIniciales: z.number().int().min(1).max(90),
  botActivo: z.boolean().default(false),
});

export const adminBandejaSetConfig = onCall(OPCIONES, async (request) => {
  const caller = assertSuperAdmin(request);
  const datos = parse(ConfigSchema, request.data);
  const antes = await leerConfig();
  // Al prenderlo se anota desde cuándo: el bot no contesta lo que llegó antes.
  const nueva = {
    ...datos,
    botActivoDesdeMs: datos.botActivo ? (antes.botActivo ? antes.botActivoDesdeMs : Date.now()) : 0,
  };
  await conBitacora(configRef(), caller.email ?? caller.uid, (ref) => ref.set(nueva));
  // Otra bandeja u otro número: se vuelve a traer desde cero (los últimos `diasIniciales` días).
  if (antes.inboxId !== nueva.inboxId || antes.cuentaCanalId !== nueva.cuentaCanalId || antes.canalId !== nueva.canalId) {
    await estadoRef().set({ cursorMs: FieldValue.delete(), pendientes: {} }, { merge: true });
  }
  return { ok: true };
});
