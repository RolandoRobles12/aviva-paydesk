import { FilterOperatorEnum } from "@hubspot/api-client/lib/codegen/crm/contacts/models/Filter";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { getHubspotClient } from "../hubspot/client";
import { COL, faltantes, leerConfig, type ConfigBandeja } from "../bandeja/config";
import { conversacionDeExpediente, enviarTexto } from "../bandeja/enviar";
import type { HiloBandeja, TiendaLigada } from "../bandeja/sync";
import { ventanaAbierta } from "../bandeja/tipos";
import { normalizarTelefono, partirNombre } from "./expedientes/contacto";
import { expedientes, nombreTienda } from "./expedientes/repository";
import { EDITABLE_POR_CONCESIONARIO, type Expediente } from "./expedientes/types";
import { logActivity, SISTEMA } from "./lib/activityLog";

/**
 * Los avisos al concesionario por WhatsApp. WhatsApp solo deja escribirle a alguien
 * con texto libre durante 24 h después de su último mensaje; fuera de esa ventana,
 * solo con una plantilla aprobada por Meta, y la API de HubSpot no manda plantillas.
 *
 * - Ventana abierta (la tienda escribió en las últimas 24 h): el aviso sale como
 *   mensaje normal en su conversación de la bandeja.
 * - Ventana cerrada, invitación: la única plantilla. Paydesk escribe en el contacto
 *   de HubSpot la liga, su token y la fecha, y un workflow de HubSpot (reinscripción al cambiar
 *   `paydesk_kyc_invitacion`) manda la plantilla.
 * - Ventana cerrada, cualquier otro aviso: se guarda en el expediente y sale en
 *   cuanto la tienda escriba (lo entrega la tarea de cada minuto, bandejaBot). El
 *   correo sale siempre, así que el aviso no se pierde.
 *
 * Pasos en docs/ARCHITECTURE.md, «Expedientes KYC».
 */
export const PROPIEDADES_WHATSAPP_KYC = {
  /** Texto de una línea: la liga completa del formulario, para ponerla en el texto de la plantilla. */
  enlace: "paydesk_kyc_enlace",
  /**
   * Texto de una línea: solo el token del formulario (lo que va después de
   * `/expediente/`), para un botón de URL dinámica de la plantilla, cuya URL base
   * es `{PAYDESK_BASE_URL}/expediente/` y la variable es este token.
   */
  token: "paydesk_kyc_token",
  /** Texto de una línea: la fecha de la invitación; al cambiar, el workflow manda la plantilla. */
  invitacion: "paydesk_kyc_invitacion",
} as const;

export type AvisoWhatsappKyc =
  | "invitacion"
  | "recordatorio"
  | "observaciones"
  | "vence_antes_de_firmar"
  | "convenio"
  | "firmado"
  | "por_vencer";

/** En qué estados del expediente sigue teniendo sentido cada aviso (uno en espera que ya no aplica no se manda). */
const VIGENTE: Record<AvisoWhatsappKyc, (e: Pick<Expediente, "estado" | "actualizacion">) => boolean> = {
  invitacion: (e) => e.estado === "invitado" || e.estado === "en_captura",
  recordatorio: (e) => e.estado === "invitado" || e.estado === "en_captura",
  observaciones: (e) => e.estado === "observado",
  vence_antes_de_firmar: (e) => EDITABLE_POR_CONCESIONARIO.includes(e.estado),
  convenio: (e) => e.estado === "contrato_enviado",
  firmado: (e) => e.estado === "firmado",
  por_vencer: (e) => e.estado === "firmado" && !!e.actualizacion?.slots?.length,
};

/** Un aviso en espera no se manda pasado este tiempo: ya llegó por correo y estaría viejo. */
const VIGENCIA_EN_ESPERA_MS = 15 * 864e5;

/** Si un aviso en espera todavía se manda: el expediente sigue en un estado donde aplica y no es viejo. */
export function avisoVigente(
  aviso: AvisoWhatsappKyc,
  exp: Pick<Expediente, "estado" | "actualizacion">,
  pedidoMs: number,
  ahora = Date.now(),
): boolean {
  return !!VIGENTE[aviso]?.(exp) && ahora - pedidoMs < VIGENCIA_EN_ESPERA_MS;
}

/** El texto de cada aviso: fijo, con el nombre y la liga. */
export function textoAviso(aviso: AvisoWhatsappKyc, nombre: string, enlace: string): string {
  const hola = `Hola${nombre ? ` ${nombre}` : ""}`;
  switch (aviso) {
    case "invitacion":
      return `${hola} 👋 Para sumar tu tienda a la alianza Aviva Tu Casa necesitamos integrar tu expediente. Captura tus datos y sube tus documentos aquí (es personal, no lo compartas):\n${enlace}`;
    case "recordatorio":
      return `${hola}, tu expediente con Aviva sigue pendiente. Lo puedes completar aquí:\n${enlace}`;
    case "observaciones":
      return `${hola}, Legal revisó tu expediente y hay documentos por corregir. Revísalos aquí:\n${enlace}`;
    case "vence_antes_de_firmar":
      return `${hola}, hay documentos de tu expediente que vencen antes de que firmemos el convenio. Sube una versión reciente aquí (en cada documento del SAT vienen los pasos para descargarlo):\n${enlace}`;
    case "convenio":
      return `${hola}, tu convenio con Aviva está listo para firmar ✍️ Fírmalo aquí:\n${enlace}\nCada firmante recibe también su enlace por correo.`;
    case "firmado":
      return `${hola}, el convenio con Aviva quedó firmado por todas las partes 🎉 Te mandamos una copia por correo. ¡Bienvenidos a la alianza!`;
    case "por_vencer":
      return `${hola}, hay documentos de tu expediente por vencer. Actualízalos aquí:\n${enlace}`;
  }
}

export interface ResultadoWhatsapp {
  enviado: boolean;
  /** Salió después: la tienda no ha escrito en 24 h y el aviso espera a que escriba. */
  enEspera: boolean;
  /** Por qué no salió, o una nota para el panel. */
  aviso: string | null;
}

const primerNombre = (exp: Pick<Expediente, "contacto">) => exp.contacto.nombre.trim().split(/\s+/)[0] ?? "";

/**
 * La propiedad nativa de HubSpot con el número al que se manda WhatsApp: sin ella,
 * el workflow no tiene a quién mandarle la plantilla (no usa «Número de teléfono»).
 */
const WHATSAPP_HUBSPOT = "hs_whatsapp_phone_number";

/**
 * La plantilla de invitación: busca el contacto por correo (o lo crea con nombre,
 * correo y teléfono) y escribe el número de WhatsApp, la liga y la fecha que
 * disparan el workflow. A un contacto que ya existe no se le cambian el nombre ni
 * los números que ya tenga: si su WhatsApp es otro, se avisa.
 */
async function pedirPlantillaInvitacion(p: { nombre: string; email: string; telefono: string; enlace: string; token: string }) {
  const contactos = getHubspotClient().crm.contacts;
  const encontrados = await contactos.searchApi.doSearch({
    filterGroups: [{ filters: [{ propertyName: "email", operator: FilterOperatorEnum.Eq, value: p.email }] }],
    properties: ["email", "phone", "mobilephone", WHATSAPP_HUBSPOT],
    sorts: [],
    after: "",
    limit: 1,
  });
  const disparo = {
    [PROPIEDADES_WHATSAPP_KYC.enlace]: p.enlace,
    [PROPIEDADES_WHATSAPP_KYC.token]: p.token,
    [PROPIEDADES_WHATSAPP_KYC.invitacion]: new Date().toISOString(),
  };
  const existente = encontrados.results[0];
  if (!existente) {
    const { nombre, apellidos } = partirNombre(p.nombre);
    const creado = await contactos.basicApi.create({
      properties: { email: p.email, firstname: nombre, lastname: apellidos, phone: p.telefono, [WHATSAPP_HUBSPOT]: p.telefono },
      associations: [],
    });
    // El disparo va después, con el número de WhatsApp ya guardado: el workflow puede correr en cuanto cambia.
    await contactos.basicApi.update(String(creado.id), { properties: disparo });
    return { contactoId: String(creado.id), telefonoDistinto: null as string | null };
  }
  const props = existente.properties;
  const whatsapp = props[WHATSAPP_HUBSPOT] || "";
  const ultimos10 = (t: string) => t.replace(/\D/g, "").slice(-10);
  const telefonoDistinto = whatsapp && ultimos10(whatsapp) !== ultimos10(p.telefono) ? whatsapp : null;
  await contactos.basicApi.update(String(existente.id), {
    properties: {
      ...(props.phone || props.mobilephone ? {} : { phone: p.telefono }),
      ...(whatsapp ? {} : { [WHATSAPP_HUBSPOT]: p.telefono }),
      ...disparo,
    },
  });
  return { contactoId: String(existente.id), telefonoDistinto };
}

/**
 * Manda un aviso por WhatsApp al contacto del expediente. Nunca falla: lo que pase
 * queda en la bitácora y se devuelve para que el panel lo diga. El correo sale aparte.
 */
export async function avisarPorWhatsapp(
  expedienteId: string,
  exp: Expediente,
  aviso: AvisoWhatsappKyc,
  enlace: string,
): Promise<ResultadoWhatsapp> {
  const registrar = (nivel: "info" | "aviso" | "error", mensaje: string, sufijo = "") =>
    logActivity({ expedienteId, tipo: `whatsapp_${aviso}${sufijo}`, nivel, mensaje, actor: SISTEMA });
  try {
    const cfg = await leerConfig();
    const hilo = await conversacionDeExpediente(expedienteId, exp).catch(() => null);
    if (hilo && ventanaAbierta(hilo.ultimoEntranteMs) && !faltantes(cfg).length) {
      await enviarTexto(hilo, cfg, textoAviso(aviso, primerNombre(exp), enlace));
      await registrar("info", `Se mandó por WhatsApp el aviso «${aviso}» en la conversación de la bandeja`);
      return { enviado: true, enEspera: false, aviso: null };
    }
    if (aviso === "invitacion") {
      const telefono = normalizarTelefono(exp.contacto.telefono);
      if (!telefono) {
        const motivo = "El expediente no tiene un teléfono válido: no se mandó WhatsApp.";
        await registrar("aviso", motivo, "_fallo");
        return { enviado: false, enEspera: false, aviso: motivo };
      }
      const r = await pedirPlantillaInvitacion({ nombre: exp.contacto.nombre, email: exp.contacto.email, telefono, enlace, token: exp.formToken });
      if (exp.hubspotContactoId !== r.contactoId)
        await expedientes().doc(expedienteId).update({ hubspotContactoId: r.contactoId });
      const nota = r.telefonoDistinto
        ? `El contacto ya existía en HubSpot con el WhatsApp ${r.telefonoDistinto}: la plantilla va a ese número. Si es otro, corrígelo en «WhatsApp Phone Number» del contacto en HubSpot y reenvía la invitación.`
        : null;
      await registrar(nota ? "aviso" : "info", `Se pidió a HubSpot la plantilla de invitación por WhatsApp (contacto ${r.contactoId})${nota ? `. ${nota}` : ""}`);
      return { enviado: true, enEspera: false, aviso: nota };
    }
    await expedientes()
      .doc(expedienteId)
      .update({ [`avisosPendientes.${aviso}`]: { enlace, el: Date.now() } });
    await registrar("info", `El aviso «${aviso}» por WhatsApp espera a que la tienda escriba (pasaron más de 24 h desde su último mensaje)`, "_en_espera");
    return {
      enviado: false,
      enEspera: true,
      aviso: "La tienda no ha escrito en las últimas 24 horas: el WhatsApp sale en cuanto escriba.",
    };
  } catch (err) {
    logger.error(`kyc: no se pudo mandar el WhatsApp ${aviso} del expediente ${expedienteId}`, err);
    const detalle = err instanceof Error ? err.message.slice(0, 300) : String(err);
    await registrar("error", `No se pudo mandar el WhatsApp «${aviso}»: ${detalle}`, "_fallo");
    return { enviado: false, enEspera: false, aviso: "No se pudo mandar el WhatsApp. Revisa la bitácora del expediente." };
  }
}

/** El expediente al que apunta la liga de la conversación (aunque esté cancelado), o null. */
async function expedienteLigado(hilo: HiloBandeja): Promise<{ id: string; exp: Expediente } | null> {
  if (!hilo.tienda) return null;
  if (hilo.tienda.tipo === "expediente") {
    const s = await expedientes().doc(hilo.tienda.id).get();
    return s.exists ? { id: s.id, exp: s.data() as Expediente } : null;
  }
  const q = await expedientes().where("concesionarioId", "==", hilo.tienda.id).limit(5).get();
  const d = q.docs.find((x) => (x.data() as Expediente).estado !== "cancelado");
  return d ? { id: d.id, exp: d.data() as Expediente } : null;
}

const ultimos10 = (t: string | null | undefined) => (t ?? "").replace(/\D/g, "").slice(-10);

/**
 * El expediente vigente más reciente del contacto de la conversación: por su contacto
 * de HubSpot, su correo o su teléfono. Para cuando la liga quedó vieja.
 */
export async function expedienteVigenteDelContacto(
  hilo: Pick<HiloBandeja, "contactoId" | "email" | "telefono">,
): Promise<{ id: string; exp: Expediente } | null> {
  const correo = hilo.email?.trim().toLowerCase() || null;
  const tel = ultimos10(hilo.telefono);
  if (!hilo.contactoId && !correo && tel.length < 10) return null;
  const snap = await expedientes().get();
  const candidatos = snap.docs
    .map((d) => ({ id: d.id, exp: d.data() as Expediente }))
    .filter(({ exp }) => {
      if (exp.estado === "cancelado") return false;
      return (
        (!!hilo.contactoId && exp.hubspotContactoId === hilo.contactoId) ||
        (!!correo && exp.contacto?.email?.trim().toLowerCase() === correo) ||
        (tel.length === 10 && ultimos10(exp.contacto?.telefono) === tel)
      );
    });
  candidatos.sort((a, b) => (b.exp.creadoEl?.toMillis?.() ?? 0) - (a.exp.creadoEl?.toMillis?.() ?? 0));
  return candidatos[0] ?? null;
}

/**
 * El expediente de una conversación: el ligado, o el de la tienda ya dada de alta.
 * Si el ligado ya no existe (se borró) o se canceló y el contacto tiene otro vigente
 * (se le creó uno nuevo), la conversación se liga al nuevo: si no, el asistente se
 * quedaría callado hasta que alguien la ligue a mano.
 */
export async function expedienteDeConversacion(hilo: HiloBandeja): Promise<{ id: string; exp: Expediente } | null> {
  const ligado = await expedienteLigado(hilo);
  if (ligado && ligado.exp.estado !== "cancelado") return ligado;
  // A store already in Paydesk keeps its link: it talks about more than its expediente.
  if (hilo.tienda?.tipo === "tienda") return ligado;
  const vigente = await expedienteVigenteDelContacto(hilo);
  if (!vigente) return ligado;
  await religar(hilo, vigente).catch((err) => logger.warn(`kyc: no se pudo religar la conversación ${hilo.id}`, err));
  return vigente;
}

async function religar(hilo: HiloBandeja, nuevo: { id: string; exp: Expediente }) {
  const db = getFirestore();
  const tienda: TiendaLigada = { tipo: "expediente", id: nuevo.id, nombre: nombreTienda(nuevo.exp), manual: false };
  const hilos = hilo.contactoId
    ? (await db.collection(COL.hilos).where("contactoId", "==", hilo.contactoId).get()).docs.map((d) => d.ref)
    : [db.collection(COL.hilos).doc(hilo.id)];
  const b = db.batch();
  hilos.forEach((ref) => b.update(ref, { tienda }));
  // A manual link to the old expediente would bring it back on the next sync.
  if (hilo.contactoId) {
    const manual = db.collection(COL.contactos).doc(hilo.contactoId);
    const m = (await manual.get()).data();
    if (m?.tienda) b.set(manual, { tienda: { ...tienda, manual: true }, por: "religado automático", el: FieldValue.serverTimestamp() });
  }
  await b.commit();
  await logActivity({
    expedienteId: nuevo.id,
    tipo: "whatsapp_religado",
    nivel: "info",
    mensaje: `La conversación de WhatsApp estaba ligada a ${hilo.tienda?.tipo === "expediente" ? `otro expediente (${hilo.tienda.id}), que ya no existe o se canceló` : "una liga vieja"}: se ligó a este.`,
    actor: SISTEMA,
  });
  hilo.tienda = tienda;
}

/**
 * La tienda escribió (la ventana está abierta): se le mandan los avisos que estaban
 * en espera y que siguen vigentes, del más viejo al más nuevo.
 */
export async function entregarAvisosPendientes(hilo: HiloBandeja, cfg: ConfigBandeja): Promise<number> {
  if (!ventanaAbierta(hilo.ultimoEntranteMs) || faltantes(cfg).length) return 0;
  const ligado = await expedienteDeConversacion(hilo);
  const pendientes = ligado?.exp.avisosPendientes;
  if (!ligado || !pendientes || !Object.keys(pendientes).length) return 0;
  const { id, exp } = ligado;
  // Se quitan primero: si dos corridas coinciden, ninguna los manda dos veces.
  await expedientes().doc(id).update({ avisosPendientes: FieldValue.delete() });
  const lista = (Object.entries(pendientes) as Array<[AvisoWhatsappKyc, { enlace: string; el: number }]>)
    .filter(([aviso, p]) => avisoVigente(aviso, exp, p.el))
    .sort((a, b) => a[1].el - b[1].el);
  for (const [aviso, p] of lista) {
    await enviarTexto(hilo, cfg, textoAviso(aviso, primerNombre(exp), p.enlace));
    await logActivity({
      expedienteId: id,
      tipo: `whatsapp_${aviso}`,
      mensaje: `La tienda escribió y se le mandó por WhatsApp el aviso «${aviso}» que estaba en espera`,
      actor: SISTEMA,
    });
  }
  return lista.length;
}

/** Cuánto hacia atrás se revisan las conversaciones con mensajes nuevos de la tienda (la tarea corre cada minuto). */
const REVISAR_ENTRANTES_MS = 10 * 60 * 1000;

/**
 * Las conversaciones donde la tienda escribió hace poco: a cada una se le entregan
 * los avisos en espera de su expediente. Corre cada minuto (bandejaBot), con o sin
 * el asistente prendido.
 */
export async function entregarAvisosRecientes(cfg: ConfigBandeja): Promise<number> {
  if (faltantes(cfg).length) return 0;
  const snap = await getFirestore()
    .collection(COL.hilos)
    .where("ultimoEntranteMs", ">", Date.now() - REVISAR_ENTRANTES_MS)
    .limit(200)
    .get();
  let entregados = 0;
  for (const d of snap.docs) {
    const hilo = d.data() as HiloBandeja;
    if (!hilo.tienda) continue;
    try {
      entregados += await entregarAvisosPendientes(hilo, cfg);
    } catch (err) {
      logger.error(`kyc: no se pudieron entregar los avisos en espera de la conversación ${hilo.id}`, err);
    }
  }
  return entregados;
}
