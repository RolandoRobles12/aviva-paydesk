import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { cargarCatalogo } from "../kyc/catalogo/catalog";
import { preguntasFaltantes, slotsAplicables } from "../kyc/catalogo/requirements";
import { urlFormulario } from "../kyc/correos/notify";
import { cargarDocumentos } from "../kyc/expedientes/evaluate";
import { editable, expedientes } from "../kyc/expedientes/repository";
import type { DocumentoSubido, Expediente } from "../kyc/expedientes/types";
import { CONCESIONARIO, logActivity } from "../kyc/lib/activityLog";
import { procesarSubida, SlotInvalidoError } from "../kyc/subida";
import { ArchivosInvalidosError, unirArchivos } from "../http/unirArchivos";
import { COL, type ConfigBandeja } from "./config";
import { enviarMensaje, urlArchivo } from "./hubspot";
import { hiloRef, type HiloBandeja } from "./sync";
import { mensajeDe, vistaPrevia, type MensajeBandeja } from "./tipos";
import { interpretar } from "./botIntencion";
import {
  necesitaInterpretar,
  responder,
  textoMenu,
  type AccionBot,
  type ArchivoRecibido,
  type ContextoBot,
  type DocumentoPendiente,
  type PasoBot,
} from "./botMenu";

/**
 * El bot de expedientes en la bandeja de WhatsApp (ver botMenu.ts para las reglas).
 * Lo corre la tarea de cada minuto (programadas/bandejaBot.ts), después de traer lo
 * nuevo de HubSpot: atiende los mensajes de las tiendas que llegaron desde la última
 * vez, solo en conversaciones ligadas a un expediente en curso.
 *
 * Se calla en una conversación:
 * - 12 horas después de que alguien de Aviva escribió desde Paydesk;
 * - 24 horas cuando la tienda pidió hablar con una persona (opción 4), o hasta que
 *   escriba «menú»;
 * - mientras alguien lo pausó desde la bandeja.
 */
export const BOT = { email: "bot", nombre: "Asistente de Aviva" } as const;

const PAUSA_HUMANO_MS = 12 * 3600 * 1000;
const PAUSA_PERSONA_MS = 24 * 3600 * 1000;
/** Mensajes más viejos que esto no se contestan (la tarea estuvo detenida, o el bot recién se prendió). */
const MAXIMA_ANTIGUEDAD_MS = 2 * 3600 * 1000;
/** Candado por conversación: una subida con lectura de Claude puede tardar. */
const CANDADO_MS = 5 * 60 * 1000;

/** Los estados en los que el bot atiende: el expediente está en curso. */
const ESTADOS_ATENDIDOS = new Set<Expediente["estado"]>([
  "invitado",
  "en_captura",
  "en_revision",
  "observado",
  "aprobado",
  "contrato_enviado",
  "contrato_rechazado",
  "firmado",
]);

export interface EstadoBot {
  paso: PasoBot;
  /** El último mensaje de la tienda que ya se atendió (ms). */
  procesadoHastaMs: number;
  /** Callado hasta (ms): pidió una persona, o alguien lo pausó desde la bandeja. */
  pausadoHastaMs: number;
  /** Quién lo pausó desde la bandeja (null: lo pausó la tienda con la opción 4). */
  pausadoPor: string | null;
  ocupadoHasta: number;
}

export const botRef = (threadId: string) => getFirestore().collection(COL.bot).doc(threadId);

export async function leerEstadoBot(threadId: string): Promise<EstadoBot | null> {
  const d = (await botRef(threadId).get()).data();
  return d ? (d as EstadoBot) : null;
}

/** Pausa o reactiva el bot en una conversación (botón de la bandeja). */
export async function pausarBot(threadId: string, pausar: boolean, por: string): Promise<void> {
  await botRef(threadId).set(
    pausar
      ? { pausadoHastaMs: Date.now() + 365 * 864e5, pausadoPor: por }
      : { pausadoHastaMs: 0, pausadoPor: null },
    { merge: true },
  );
}

/** Las conversaciones con mensajes de tiendas recientes que podrían necesitar al bot. */
export async function atenderPendientes(cfg: ConfigBandeja): Promise<{ atendidas: number }> {
  if (!cfg.botActivo) return { atendidas: 0 };
  const desde = Math.max(Date.now() - MAXIMA_ANTIGUEDAD_MS, cfg.botActivoDesdeMs);
  const snap = await getFirestore().collection(COL.hilos).where("ultimoEntranteMs", ">", desde).limit(200).get();
  let atendidas = 0;
  for (const d of snap.docs) {
    const hilo = d.data() as HiloBandeja;
    if (hilo.tienda?.tipo !== "expediente" && hilo.tienda?.tipo !== "tienda") continue;
    try {
      if (await atenderHilo(hilo, cfg, desde)) atendidas++;
    } catch (err) {
      logger.error(`bot: falló la conversación ${hilo.id}`, err);
      await botRef(hilo.id).set({ ocupadoHasta: 0 }, { merge: true }).catch(() => undefined);
    }
  }
  return { atendidas };
}

/** El expediente de la conversación: el ligado, o el de la tienda ya dada de alta. */
async function expedienteDe(hilo: HiloBandeja): Promise<{ id: string; exp: Expediente } | null> {
  if (!hilo.tienda) return null;
  if (hilo.tienda.tipo === "expediente") {
    const s = await expedientes().doc(hilo.tienda.id).get();
    return s.exists ? { id: s.id, exp: s.data() as Expediente } : null;
  }
  const q = await expedientes().where("concesionarioId", "==", hilo.tienda.id).limit(5).get();
  const d = q.docs.find((x) => (x.data() as Expediente).estado !== "cancelado");
  return d ? { id: d.id, exp: d.data() as Expediente } : null;
}

async function atenderHilo(hilo: HiloBandeja, cfg: ConfigBandeja, desde: number): Promise<boolean> {
  const ref = botRef(hilo.id);
  const ahora = Date.now();
  const tomado = await getFirestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as Partial<EstadoBot> | undefined;
    if ((d?.ocupadoHasta ?? 0) > ahora) return null;
    if ((d?.procesadoHastaMs ?? 0) >= (hilo.ultimoEntranteMs ?? 0)) return null;
    tx.set(ref, { ocupadoHasta: ahora + CANDADO_MS }, { merge: true });
    return { d: d ?? null };
  });
  if (!tomado) return false;
  // Sin paso guardado es la primera vez que el bot atiende esta conversación (pausarBot puede haber dejado solo la pausa).
  const estado = tomado.d?.paso ? tomado.d : null;
  const previo: EstadoBot = {
    paso: tomado.d?.paso ?? { paso: "menu" },
    procesadoHastaMs: tomado.d?.procesadoHastaMs ?? 0,
    pausadoHastaMs: tomado.d?.pausadoHastaMs ?? 0,
    pausadoPor: tomado.d?.pausadoPor ?? null,
    ocupadoHasta: 0,
  };
  const corte = Math.max(previo.procesadoHastaMs, desde);
  const snap = await hiloRef(hilo.id).collection("mensajes").where("elMs", ">", corte - PAUSA_HUMANO_MS).orderBy("elMs").get();
  const mensajes = snap.docs.map((d) => d.data() as MensajeBandeja);
  const nuevos = mensajes.filter((m) => m.direccion === "entrante" && m.elMs > corte);
  const guardar = (cambios: Partial<EstadoBot>) =>
    ref.set({ ...cambios, ocupadoHasta: 0 }, { merge: true });
  if (!nuevos.length) {
    await guardar({});
    return false;
  }
  const hasta = nuevos[nuevos.length - 1].elMs;

  // Alguien de Aviva contestó desde Paydesk hace poco: la conversación es suya.
  const humano = mensajes.some(
    (m) => m.direccion === "saliente" && m.enviadoPor && m.enviadoPor.email !== BOT.email && ahora - m.elMs < PAUSA_HUMANO_MS,
  );
  const pidioMenu = nuevos.some((m) => /^\s*men[uú]\s*$/i.test(m.texto));
  const pausado = previo.pausadoHastaMs > ahora && !(pidioMenu && !previo.pausadoPor);
  if (humano || pausado) {
    await guardar({ procesadoHastaMs: hasta });
    return false;
  }

  const ligado = await expedienteDe(hilo);
  // Con el convenio firmado la tienda ya opera y habla de otras cosas: el asistente solo atiende si hay documentos por actualizar.
  const firmadoSinPendientes = ligado?.exp.estado === "firmado" && !ligado.exp.actualizacion?.slots?.length;
  if (!ligado || !ESTADOS_ATENDIDOS.has(ligado.exp.estado) || firmadoSinPendientes) {
    await guardar({ procesadoHastaMs: hasta });
    return false;
  }
  const { id: expedienteId } = ligado;
  let ctx = await contexto(expedienteId, ligado.exp);

  let paso: PasoBot = pidioMenu ? { paso: "menu" } : previo.paso;
  let primero = !estado || previo.pausadoHastaMs > 0;
  let pausadoHastaMs = pidioMenu ? 0 : previo.pausadoHastaMs;
  let textos: string[] = [];
  let leido = true;
  for (const m of nuevos) {
    const archivos: ArchivoRecibido[] = m.adjuntos
      .filter((a) => a.fileId)
      .map((a) => ({ fileId: a.fileId as string, nombre: a.nombre, tipo: a.tipo }));
    // Solo si escribió con palabras: Claude elige una opción del menú; las respuestas siguen siendo los textos fijos.
    const intencion = necesitaInterpretar(paso, m.texto) ? await interpretar(m.texto, ctx.pendientes) : null;
    const r = responder(paso, { texto: m.texto, archivos, intencion }, ctx, primero);
    primero = false;
    textos.push(...r.textos);
    paso = r.siguiente;
    if (r.accion?.tipo === "pausar") {
      pausadoHastaMs = ahora + PAUSA_PERSONA_MS;
      leido = false; // Que el equipo lo vea como no leído.
      break;
    }
    if (r.accion?.tipo === "subir") {
      await responderEnHilo(hilo, cfg, textos.join("\n\n"));
      textos = [];
      textos.push(await subir(expedienteId, r.accion, ctx));
      ctx = await contexto(expedienteId, (await expedientes().doc(expedienteId).get()).data() as Expediente);
      textos.push(textoMenu(ctx.nombre, false));
    }
  }
  if (textos.length) await responderEnHilo(hilo, cfg, textos.join("\n\n"));
  if (leido) await hiloRef(hilo.id).update({ leidoMs: Math.max(Date.now(), hilo.ultimoMs), noLeidos: 0 });
  await guardar({ paso, procesadoHastaMs: hasta, pausadoHastaMs, pausadoPor: pausadoHastaMs ? null : previo.pausadoPor });
  return true;
}

const nombreSlot = (s: { documento: { nombre: string }; personaNombre?: string | null }) =>
  s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre;

/** Lo que el bot sabe del expediente: qué se puede mandar y cómo va. */
export async function contexto(expedienteId: string, exp: Expediente): Promise<ContextoBot> {
  const nombre = exp.contacto.nombre.trim().split(/\s+/)[0] ?? "";
  const enlace = urlFormulario(exp.formToken);
  if (!exp.tipoPersona) {
    return {
      nombre,
      enlace,
      tienePersona: false,
      pendientes: [],
      estado: `Tu expediente está empezando: todavía no capturas tus datos. Entra a tu enlace para elegir tu tipo de persona y llenar los datos de tu tienda:\n${enlace}`,
    };
  }
  const [catalogo, docs] = await Promise.all([cargarCatalogo(), cargarDocumentos(expedienteId)]);
  const slots = slotsAplicables(catalogo, exp.tipoPersona, exp.respuestas ?? {});
  const pendientes = documentosPendientes(exp, slots, docs);
  return { nombre, enlace, tienePersona: true, pendientes, estado: textoEstado(exp, slots, docs, preguntasFaltantes(catalogo, exp.tipoPersona, exp.respuestas ?? {})) };
}

type Slot = ReturnType<typeof slotsAplicables>[number];

/** Lo que se puede mandar por el chat ahora, con lo obligatorio que falta primero. */
export function documentosPendientes(exp: Pick<Expediente, "estado" | "slotsObservados" | "actualizacion">, slots: Slot[], docs: Map<string, DocumentoSubido>): DocumentoPendiente[] {
  const conProblema = (s: Slot) => {
    const d = docs.get(s.slotId);
    return !d || d.estado === "rechazado" || (d.checks ?? []).some((c) => c.nivel === "error" && c.paraConcesionario);
  };
  let elegidos: Slot[];
  if (exp.estado === "invitado" || exp.estado === "en_captura") {
    const falta = slots.filter(conProblema);
    elegidos = [
      ...falta.filter((s) => s.aplicabilidad === "obligatorio"),
      ...falta.filter((s) => s.aplicabilidad !== "obligatorio"),
    ];
  } else if (exp.estado === "observado") {
    const observados = new Set(exp.slotsObservados ?? []);
    elegidos = slots.filter((s) => observados.has(s.slotId) || docs.get(s.slotId)?.estado === "rechazado");
  } else if (exp.estado === "firmado") {
    const abiertos = new Set(exp.actualizacion?.slots ?? []);
    elegidos = slots.filter((s) => abiertos.has(s.slotId));
  } else {
    elegidos = [];
  }
  return elegidos.slice(0, 15).map((s) => ({ slotId: s.slotId, nombre: nombreSlot(s) }));
}

/** El estado del expediente en palabras (opción 1), con textos fijos. */
export function textoEstado(
  exp: Pick<Expediente, "estado" | "slotsObservados" | "comentarioLegal" | "actualizacion">,
  slots: Slot[],
  docs: Map<string, DocumentoSubido>,
  preguntas: string[],
): string {
  const lista = (xs: string[], max = 10) =>
    xs.slice(0, max).map((x) => `• ${x}`).join("\n") + (xs.length > max ? `\n• y ${xs.length - max} más` : "");
  switch (exp.estado) {
    case "invitado":
    case "en_captura": {
      const faltan = slots
        .filter((s) => s.aplicabilidad === "obligatorio" && !docs.has(s.slotId))
        .map(nombreSlot);
      const conError = slots
        .filter((s) => (docs.get(s.slotId)?.checks ?? []).some((c) => c.nivel === "error" && c.paraConcesionario))
        .map(nombreSlot);
      const partes = ["📋 Tu expediente está *en captura*."];
      if (faltan.length) partes.push(`Documentos que faltan:\n${lista(faltan)}`);
      if (conError.length) partes.push(`Documentos con observaciones (vuelve a enviarlos):\n${lista(conError)}`);
      if (preguntas.length) partes.push(`Datos por capturar en tu enlace:\n${lista(preguntas, 6)}`);
      if (!faltan.length && !conError.length && !preguntas.length)
        partes.push("Ya tienes todo. Entra a tu enlace, acepta las declaraciones y envíalo a revisión.");
      return partes.join("\n\n");
    }
    case "en_revision":
      return "🔎 Recibimos tu expediente y Legal lo está revisando. Te avisamos por aquí y por correo en cuanto termine.";
    case "observado": {
      const observados = new Set(exp.slotsObservados ?? []);
      const corregir = slots.filter((s) => observados.has(s.slotId) || docs.get(s.slotId)?.estado === "rechazado").map(nombreSlot);
      const partes = ["✏️ Legal revisó tu expediente y pidió corregir:"];
      partes.push(corregir.length ? lista(corregir) : "• Revisa los comentarios en tu enlace.");
      if (exp.comentarioLegal) partes.push(`Comentario de Legal: ${exp.comentarioLegal.slice(0, 500)}`);
      partes.push("Puedes mandar los documentos con la opción 2 o desde tu enlace.");
      return partes.join("\n\n");
    }
    case "aprobado":
      return "✅ Legal aprobó tu expediente. En breve te llega el convenio para firmar.";
    case "contrato_enviado":
      return "✍️ Tu convenio está listo para firmar: cada firmante recibió su enlace de ZapSign por correo.";
    case "contrato_rechazado":
      return "La firma del convenio no se completó. Una persona del equipo de Aviva te contactará para retomarla.";
    case "firmado": {
      const abiertos = new Set(exp.actualizacion?.slots ?? []);
      const actualizar = slots.filter((s) => abiertos.has(s.slotId)).map(nombreSlot);
      return actualizar.length
        ? `🎉 Tu convenio está firmado. Hay documentos por actualizar:\n${lista(actualizar)}\n\nPuedes mandarlos con la opción 2.`
        : "🎉 Tu convenio está firmado y tu expediente está completo.";
    }
    default:
      return "Tu expediente no está activo. Escribe 4 para hablar con una persona de Aviva.";
  }
}

const MIME_GUARDABLE = /^(image\/(jpeg|png)|application\/pdf)$/i;

/** Baja los archivos de HubSpot, los une y los sube al expediente como el formulario. */
async function subir(expedienteId: string, accion: Extract<AccionBot, { tipo: "subir" }>, ctx: ContextoBot): Promise<string> {
  const exp = (await expedientes().doc(expedienteId).get()).data() as Expediente;
  const doc = accion.documento;
  if (!editable(exp, doc.slotId) || !ctx.pendientes.some((p) => p.slotId === doc.slotId))
    return `Ya no puedo recibir *${doc.nombre}* por aquí: el expediente cambió. Revisa tu enlace:\n${ctx.enlace}`;
  try {
    const archivos = [];
    for (const a of accion.archivos) {
      const r = await fetch(await urlArchivo(a.fileId));
      if (!r.ok) throw new Error(`HubSpot respondió ${r.status} al bajar el archivo ${a.fileId}`);
      const mime = (r.headers.get("content-type") ?? "").split(";")[0].trim();
      const buffer = Buffer.from(await r.arrayBuffer());
      const nombre = a.nombre || (mime === "application/pdf" ? "documento.pdf" : "foto.jpg");
      if (!MIME_GUARDABLE.test(mime) && !/\.(pdf|jpe?g|png)$/i.test(nombre))
        return `No pude guardar *${doc.nombre}*: solo recibo fotos (JPG o PNG) o PDF.`;
      archivos.push({ fileName: nombre, mimeType: mime || undefined, buffer });
    }
    const archivo = await unirArchivos(archivos);
    if (archivo.buffer.length > 30 * 1024 * 1024) return `No pude guardar *${doc.nombre}*: pesa más de 30 MB.`;
    const final = await procesarSubida({
      expedienteId,
      exp,
      slotId: doc.slotId,
      archivo: { fileName: archivo.fileName, mimeType: archivo.mimeType ?? "application/octet-stream", buffer: archivo.buffer },
      actor: CONCESIONARIO,
    });
    await logActivity({
      expedienteId,
      tipo: "documento_por_whatsapp",
      mensaje: `${doc.nombre} llegó por WhatsApp (${accion.archivos.length} archivo(s)) y lo guardó el asistente`,
      actor: CONCESIONARIO,
    });
    const errores = (final.checks ?? []).filter((c) => c.nivel === "error" && c.paraConcesionario).map((c) => `• ${c.mensaje}`);
    const avisos = (final.checks ?? []).filter((c) => c.nivel === "aviso" && c.paraConcesionario).map((c) => `• ${c.mensaje}`);
    if (final.estado === "lectura_manual")
      return `📥 Guardé *${doc.nombre}*. No pude leerlo en automático; Legal lo revisará.`;
    if (errores.length)
      return [`⚠️ Guardé *${doc.nombre}*, pero encontramos esto:`, errores.join("\n"), "Si puedes, mándalo de nuevo con la opción 2."].join("\n\n");
    return [`✅ Guardé *${doc.nombre}*.`, ...(avisos.length ? [avisos.join("\n")] : [])].join("\n\n");
  } catch (err) {
    if (err instanceof ArchivosInvalidosError || err instanceof SlotInvalidoError)
      return `No pude guardar *${doc.nombre}*: ${err.message}`;
    logger.error(`bot: falló la subida de ${doc.slotId} del expediente ${expedienteId}`, err);
    return `No pude guardar *${doc.nombre}* por un problema de nuestro lado. Intenta de nuevo en unos minutos o súbelo desde tu enlace:\n${ctx.enlace}`;
  }
}

/** Manda un mensaje del bot y lo deja en el espejo, a nombre del asistente. */
async function responderEnHilo(hilo: HiloBandeja, cfg: ConfigBandeja, texto: string): Promise<void> {
  if (!texto.trim()) return;
  const enviado = await enviarMensaje(hilo.id, {
    texto: texto.slice(0, 4000),
    remitenteActorId: cfg.remitenteActorId,
    canalId: hilo.canalId || cfg.canalId,
    cuentaCanalId: hilo.cuentaCanalId || cfg.cuentaCanalId,
  });
  const ahora = Date.now();
  const mensaje: MensajeBandeja = {
    ...(mensajeDe(enviado) ?? {
      id: String(enviado.id),
      direccion: "saliente" as const,
      texto,
      elMs: ahora,
      estado: "enviado" as const,
      error: null,
      remitente: null,
      telefono: null,
      adjuntos: [],
    }),
    enviadoPor: { ...BOT },
  };
  const ref = hiloRef(hilo.id);
  await ref.collection("mensajes").doc(mensaje.id).set(mensaje, { merge: true });
  await ref.update({ ultimoMs: Math.max(hilo.ultimoMs, mensaje.elMs), ultimaDireccion: "saliente", vistaPrevia: vistaPrevia(mensaje) });
}
