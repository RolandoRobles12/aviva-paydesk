import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { cargarCatalogo } from "../kyc/catalogo/catalog";
import { preguntasFaltantes, slotsAplicables } from "../kyc/catalogo/requirements";
import { NOMBRE_TIPO_PERSONA } from "../kyc/catalogo/types";
import { urlFormulario } from "../kyc/correos/notify";
import { cargarDocumentos } from "../kyc/expedientes/evaluate";
import { nombreTienda } from "../kyc/expedientes/folio";
import { editable, expedientes } from "../kyc/expedientes/repository";
import { EDITABLE_POR_CONCESIONARIO, type DocumentoSubido, type Expediente } from "../kyc/expedientes/types";
import { fechaLarga, mexicoDateIso } from "../kyc/lib/mexicoTime";
import { CONCESIONARIO, logActivity } from "../kyc/lib/activityLog";
import { procesarSubida, SlotInvalidoError } from "../kyc/subida";
import { ArchivosInvalidosError, unirArchivos } from "../http/unirArchivos";
import { COL, type ConfigBandeja } from "./config";
import { urlArchivo } from "./hubspot";
import { BOT, enviarTexto } from "./enviar";
import { expedienteDeConversacion } from "../kyc/whatsapp";
import { hiloRef, type HiloBandeja } from "./sync";
import type { MensajeBandeja } from "./tipos";
import { preguntarAClaude } from "./botIA";
import {
  archivosVigentes,
  revisarSalida,
  TEXTO_FALLO,
  type ArchivoRecibido,
  type ContextoBot,
  type DocumentoAGuardar,
  type DocumentoPendiente,
  type MensajeHistorial,
} from "./botReglas";

/**
 * El asistente de expedientes en la bandeja de WhatsApp (ver botReglas.ts para las
 * reglas). Lo corre la tarea de cada minuto (programadas/bandejaBot.ts), después de
 * traer lo nuevo de HubSpot: atiende los mensajes de las tiendas que llegaron desde
 * la última vez, solo en conversaciones ligadas a un expediente en curso.
 *
 * Se calla en una conversación:
 * - 12 horas después de que alguien de Aviva escribió desde Paydesk;
 * - 24 horas cuando la tienda pidió hablar con una persona;
 * - mientras alguien lo pausó desde la bandeja.
 *
 * Lo que decide cada vez (contestó, o por qué no) queda en `ultimaRevision`, y la
 * bandeja lo muestra en la conversación.
 */

const PAUSA_HUMANO_MS = 12 * 3600 * 1000;
const PAUSA_PERSONA_MS = 24 * 3600 * 1000;
/** Mensajes más viejos que esto no se contestan (la tarea estuvo detenida, o el bot recién se prendió). */
const MAXIMA_ANTIGUEDAD_MS = 2 * 3600 * 1000;
/** Candado por conversación: una subida con lectura de Claude puede tardar. */
const CANDADO_MS = 5 * 60 * 1000;
/** Cuánta conversación ve Claude. */
const HISTORIAL_MS = 3 * 24 * 3600 * 1000;
const HISTORIAL_MAX = 30;
/** Fallas seguidas de Claude antes de avisarle a la tienda y pasarla con una persona. */
const MAX_FALLOS = 3;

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

export type MotivoBot = "contesto" | "sin_expediente" | "expediente_inactivo" | "humano" | "pausado" | "fallo_claude";

export interface EstadoBot {
  /** Fotos y PDF que mandó la tienda y todavía no se guardan en el expediente. */
  archivos: ArchivoRecibido[];
  /** El último mensaje de la tienda que ya se atendió (ms). */
  procesadoHastaMs: number;
  /** Callado hasta (ms): pidió una persona, o alguien lo pausó desde la bandeja. */
  pausadoHastaMs: number;
  /** Quién lo pausó desde la bandeja (null: lo pausó la tienda al pedir una persona). */
  pausadoPor: string | null;
  ocupadoHasta: number;
  /** Ya se presentó en esta conversación. */
  presentado: boolean;
  /** Fallas seguidas de Claude. */
  fallos: number;
  /** Lo último que decidió y por qué. */
  ultimaRevision: { ms: number; motivo: MotivoBot } | null;
}

export const botRef = (threadId: string) => getFirestore().collection(COL.bot).doc(threadId);

export async function leerEstadoBot(threadId: string): Promise<Partial<EstadoBot> | null> {
  const d = (await botRef(threadId).get()).data();
  return d ? (d as Partial<EstadoBot>) : null;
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

/** El expediente que atiende el bot en esta conversación, o por qué no atiende. */
export async function expedienteAtendido(
  hilo: HiloBandeja,
): Promise<{ id: string; exp: Expediente } | { motivo: "sin_expediente" | "expediente_inactivo"; estado: Expediente["estado"] | null }> {
  const ligado = await expedienteDeConversacion(hilo);
  if (!ligado) return { motivo: "sin_expediente", estado: null };
  // Con el convenio firmado la tienda ya opera y habla de otras cosas: el asistente solo atiende si hay documentos por actualizar.
  const firmadoSinPendientes = ligado.exp.estado === "firmado" && !ligado.exp.actualizacion?.slots?.length;
  if (!ESTADOS_ATENDIDOS.has(ligado.exp.estado) || firmadoSinPendientes)
    return { motivo: "expediente_inactivo", estado: ligado.exp.estado };
  return ligado;
}

/** Las conversaciones con mensajes de tiendas recientes que podrían necesitar al bot. */
export async function atenderPendientes(cfg: ConfigBandeja): Promise<{ atendidas: number }> {
  if (!cfg.botActivo) return { atendidas: 0 };
  const desde = Math.max(Date.now() - MAXIMA_ANTIGUEDAD_MS, cfg.botActivoDesdeMs);
  const snap = await getFirestore().collection(COL.hilos).where("ultimoEntranteMs", ">", desde).limit(200).get();
  let atendidas = 0;
  for (const d of snap.docs) {
    const hilo = d.data() as HiloBandeja;
    try {
      if (await atenderHilo(hilo, cfg, desde)) atendidas++;
    } catch (err) {
      logger.error(`bot: falló la conversación ${hilo.id}`, err);
      await botRef(hilo.id).set({ ocupadoHasta: 0 }, { merge: true }).catch(() => undefined);
    }
  }
  return { atendidas };
}

const PALABRA_ADJUNTO: Record<ArchivoRecibido["tipo"], string> = {
  imagen: "una foto",
  archivo: "un archivo",
  audio: "una nota de voz",
  video: "un video",
  ubicacion: "una ubicación",
};

/** El texto de un mensaje para Claude, con lo que trae adjunto. */
function textoParaHistorial(m: MensajeBandeja): string {
  const adjuntos = m.adjuntos.map((a) => `[mandó ${PALABRA_ADJUNTO[a.tipo]}${a.nombre ? ` «${a.nombre}»` : ""}]`);
  return [m.texto.trim(), ...adjuntos].filter(Boolean).join(" ").slice(0, 2000);
}

async function atenderHilo(hilo: HiloBandeja, cfg: ConfigBandeja, desde: number): Promise<boolean> {
  const ref = botRef(hilo.id);
  const ahora = Date.now();
  const tomado = await getFirestore().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as Partial<EstadoBot> & { paso?: unknown } | undefined;
    if ((d?.ocupadoHasta ?? 0) > ahora) return null;
    if ((d?.procesadoHastaMs ?? 0) >= (hilo.ultimoEntranteMs ?? 0)) return null;
    tx.set(ref, { ocupadoHasta: ahora + CANDADO_MS }, { merge: true });
    return { d: d ?? null };
  });
  if (!tomado) return false;
  const d = tomado.d;
  const previo = {
    archivos: d?.archivos ?? [],
    procesadoHastaMs: d?.procesadoHastaMs ?? 0,
    pausadoHastaMs: d?.pausadoHastaMs ?? 0,
    // `paso` es del menú de números de antes: si lo tiene, ya se había presentado.
    presentado: d?.presentado === true || !!d?.paso,
    fallos: d?.fallos ?? 0,
  };
  const guardar = (cambios: Partial<EstadoBot>, motivo?: MotivoBot) =>
    ref.set({ ...cambios, ...(motivo ? { ultimaRevision: { ms: Date.now(), motivo } } : {}), ocupadoHasta: 0 }, { merge: true });

  const corte = Math.max(previo.procesadoHastaMs, desde);
  const snap = await hiloRef(hilo.id).collection("mensajes").orderBy("elMs", "desc").limit(HISTORIAL_MAX + 10).get();
  const mensajes = snap.docs.map((x) => x.data() as MensajeBandeja).reverse();
  const nuevos = mensajes.filter((m) => m.direccion === "entrante" && m.elMs > corte);
  if (!nuevos.length) {
    await guardar({});
    return false;
  }
  const hasta = nuevos[nuevos.length - 1].elMs;

  // Alguien de Aviva contestó desde Paydesk hace poco: la conversación es suya.
  const humano = mensajes.some(
    (m) => m.direccion === "saliente" && m.enviadoPor && m.enviadoPor.email !== BOT.email && ahora - m.elMs < PAUSA_HUMANO_MS,
  );
  if (humano) {
    await guardar({ procesadoHastaMs: hasta }, "humano");
    return false;
  }
  if (previo.pausadoHastaMs > ahora) {
    await guardar({ procesadoHastaMs: hasta }, "pausado");
    return false;
  }
  const atendido = await expedienteAtendido(hilo);
  if ("motivo" in atendido) {
    await guardar({ procesadoHastaMs: hasta }, atendido.motivo);
    return false;
  }
  const { id: expedienteId, exp } = atendido;
  const ctx = await contexto(expedienteId, exp);

  const recibidos: ArchivoRecibido[] = nuevos.flatMap((m) =>
    m.adjuntos
      .filter((a) => a.fileId)
      .map((a) => ({ fileId: a.fileId as string, nombre: a.nombre || "", tipo: a.tipo, recibidoMs: m.elMs })),
  );
  let archivos = archivosVigentes(previo.archivos, recibidos, ahora);
  const historial: MensajeHistorial[] = mensajes
    .filter((m) => ahora - m.elMs < HISTORIAL_MS)
    .slice(-HISTORIAL_MAX)
    .map((m) => ({
      elMs: m.elMs,
      de: m.direccion === "entrante" ? "concesionario" : m.enviadoPor?.email === BOT.email ? "asistente" : "aviva",
      texto: textoParaHistorial(m),
      nuevo: m.direccion === "entrante" && m.elMs > corte,
    }));

  const salida = await preguntarAClaude(ctx, historial, archivos, !previo.presentado);
  if (!salida) {
    const fallos = previo.fallos + 1;
    // No se avanza procesadoHastaMs: se reintenta en la siguiente vuelta.
    if (fallos < MAX_FALLOS) {
      await guardar({ fallos, archivos }, "fallo_claude");
      return false;
    }
    await enviarTexto(hilo, cfg, TEXTO_FALLO);
    await guardar(
      { fallos: 0, archivos, procesadoHastaMs: hasta, pausadoHastaMs: ahora + PAUSA_PERSONA_MS, pausadoPor: null },
      "fallo_claude",
    );
    return true; // Queda como no leída para que el equipo la vea.
  }

  const decision = revisarSalida(salida, ctx, archivos);
  if (decision.texto) await enviarTexto(hilo, cfg, decision.texto);
  const resultados: string[] = [];
  for (const g of decision.guardar) {
    resultados.push(await subir(expedienteId, g, ctx));
    archivos = archivos.filter((a) => !g.archivos.some((x) => x.fileId === a.fileId));
  }
  if (resultados.length) await enviarTexto(hilo, cfg, resultados.join("\n\n"));
  // Si pasó con una persona, se queda como no leída para que el equipo la vea.
  if (!decision.pasarAPersona) await hiloRef(hilo.id).update({ leidoMs: Math.max(Date.now(), hilo.ultimoMs), noLeidos: 0 });
  await guardar(
    {
      archivos,
      procesadoHastaMs: hasta,
      pausadoHastaMs: decision.pasarAPersona ? ahora + PAUSA_PERSONA_MS : 0,
      pausadoPor: null,
      presentado: true,
      fallos: 0,
    },
    "contesto",
  );
  return true;
}

const nombreSlot = (s: { documento: { nombre: string }; personaNombre?: string | null }) =>
  s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre;

/** Lo que el bot sabe del expediente: cómo va y qué se puede mandar. */
export async function contexto(expedienteId: string, exp: Expediente): Promise<ContextoBot> {
  const base = {
    nombre: exp.contacto.nombre.trim().split(/\s+/)[0] ?? "",
    tienda: nombreTienda(exp),
    enlace: urlFormulario(exp.formToken),
  };
  if (!exp.tipoPersona) {
    return {
      ...base,
      tipoPersona: null,
      pendientes: [],
      estado:
        "Estado: el expediente está empezando; todavía no captura sus datos. Primero tiene que entrar a su enlace para elegir su tipo de persona y llenar los datos de su tienda. Hasta entonces no se sabe qué documentos le tocan y no se pueden recibir por el chat.",
    };
  }
  const [catalogo, docs] = await Promise.all([cargarCatalogo(), cargarDocumentos(expedienteId)]);
  const slots = slotsAplicables(catalogo, exp.tipoPersona, exp.respuestas ?? {});
  return {
    ...base,
    tipoPersona: NOMBRE_TIPO_PERSONA[exp.tipoPersona],
    pendientes: documentosPendientes(exp, slots, docs),
    estado: [textoEstado(exp, slots, docs, preguntasFaltantes(catalogo, exp.tipoPersona, exp.respuestas ?? {})), textoPlazos(exp)]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/**
 * Las fechas que la tienda pregunta: hasta cuándo sirve su enlace (lo que el correo de
 * invitación llama «fecha límite») y los documentos que vencen antes de la firma.
 */
export function textoPlazos(exp: Pick<Expediente, "estado" | "tokenVenceEl" | "vencimientos">): string {
  const partes: string[] = [];
  if (EDITABLE_POR_CONCESIONARIO.includes(exp.estado) && exp.tokenVenceEl) {
    partes.push(
      `Fecha límite para capturar y enviar el expediente (su enlace vence ese día): ${fechaLarga(mexicoDateIso(exp.tokenVenceEl.toDate()))}. Si no le alcanza, una persona del equipo de Aviva puede darle un enlace nuevo.`,
    );
  }
  if (exp.estado !== "firmado" && exp.vencimientos?.length) {
    partes.push(
      `Documentos que vencen antes de firmar el convenio (debe mandar una versión reciente):\n${exp.vencimientos
        .map((v) => `• ${v.documento}: vence el ${fechaLarga(v.venceEl)}`)
        .join("\n")}`,
    );
  }
  return partes.join("\n\n");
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
  return elegidos.slice(0, 20).map((s) => ({
    slotId: s.slotId,
    nombre: nombreSlot(s),
    ...(s.documento.descripcion ? { descripcion: s.documento.descripcion } : {}),
    obligatorio: s.aplicabilidad === "obligatorio",
  }));
}

/** El estado del expediente en palabras, para el asistente: solo hechos del expediente. */
export function textoEstado(
  exp: Pick<Expediente, "estado" | "slotsObservados" | "comentarioLegal" | "actualizacion">,
  slots: Slot[],
  docs: Map<string, DocumentoSubido>,
  preguntas: string[],
): string {
  const lista = (xs: string[], max = 15) =>
    xs.slice(0, max).map((x) => `• ${x}`).join("\n") + (xs.length > max ? `\n• y ${xs.length - max} más` : "");
  switch (exp.estado) {
    case "invitado":
    case "en_captura": {
      const faltan = slots
        .filter((s) => s.aplicabilidad === "obligatorio" && !docs.has(s.slotId))
        .map(nombreSlot);
      const errores = (s: Slot) => (docs.get(s.slotId)?.checks ?? []).filter((c) => c.nivel === "error" && c.paraConcesionario);
      const conError = slots.filter((s) => errores(s).length).map((s) => `${nombreSlot(s)}: ${errores(s).map((c) => c.mensaje).join(" ")}`);
      const subidos = slots.filter((s) => docs.has(s.slotId) && !errores(s).length).map(nombreSlot);
      const partes = ["Estado: en captura. El concesionario está llenando sus datos y subiendo documentos; todavía no lo envía a revisión."];
      partes.push(faltan.length ? `Documentos obligatorios que faltan:\n${lista(faltan)}` : "Ya subió todos los documentos obligatorios.");
      if (conError.length) partes.push(`Documentos con observaciones (debe volver a mandarlos):\n${lista(conError)}`);
      if (subidos.length) partes.push(`Documentos que ya subió sin observaciones:\n${lista(subidos)}`);
      if (preguntas.length) partes.push(`Datos por capturar en su enlace (no se pueden dar por el chat):\n${lista(preguntas, 8)}`);
      if (!faltan.length && !conError.length && !preguntas.length)
        partes.push("Ya tiene todo: solo falta que entre a su enlace, acepte las declaraciones y lo envíe a revisión.");
      else partes.push("Cuando tenga todo, debe entrar a su enlace, aceptar las declaraciones y enviarlo a revisión.");
      return partes.join("\n\n");
    }
    case "en_revision":
      return "Estado: en revisión. Legal está revisando el expediente; se le avisará por WhatsApp y por correo cuando termine. No hay nada que deba hacer por ahora.";
    case "observado": {
      const observados = new Set(exp.slotsObservados ?? []);
      const corregir = slots.filter((s) => observados.has(s.slotId) || docs.get(s.slotId)?.estado === "rechazado").map(nombreSlot);
      const partes = ["Estado: devuelto por Legal con correcciones."];
      partes.push(corregir.length ? `Documentos que debe corregir:\n${lista(corregir)}` : "Las correcciones están en los comentarios de su enlace.");
      if (exp.comentarioLegal) partes.push(`Comentario de Legal (textual): «${exp.comentarioLegal.slice(0, 800)}»`);
      partes.push("Después de corregir, debe volver a enviarlo a revisión desde su enlace.");
      return partes.join("\n\n");
    }
    case "aprobado":
      return "Estado: aprobado por Legal. El siguiente paso es el convenio: le llegará para firmar.";
    case "contrato_enviado":
      return "Estado: convenio enviado para firma. Cada firmante recibió por correo su enlace de ZapSign para firmar.";
    case "contrato_rechazado":
      return "Estado: la firma del convenio no se completó. Una persona del equipo de Aviva lo contactará para retomarla.";
    case "firmado": {
      const abiertos = new Set(exp.actualizacion?.slots ?? []);
      const actualizar = slots.filter((s) => abiertos.has(s.slotId)).map(nombreSlot);
      return actualizar.length
        ? `Estado: convenio firmado. Hay documentos por actualizar:\n${lista(actualizar)}`
        : "Estado: convenio firmado y expediente completo.";
    }
    default:
      return "Estado: el expediente no está activo.";
  }
}

const MIME_GUARDABLE = /^(image\/(jpeg|png)|application\/pdf)$/i;

/** Baja los archivos de HubSpot, los une y los sube al expediente como el formulario. El resultado, con textos fijos. */
async function subir(expedienteId: string, g: DocumentoAGuardar, ctx: ContextoBot): Promise<string> {
  const exp = (await expedientes().doc(expedienteId).get()).data() as Expediente;
  const doc = g.documento;
  if (!editable(exp, doc.slotId) || !ctx.pendientes.some((p) => p.slotId === doc.slotId))
    return `Ya no puedo recibir *${doc.nombre}* por aquí: el expediente cambió. Revisa tu enlace:\n${ctx.enlace}`;
  try {
    const archivos = [];
    for (const a of g.archivos) {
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
      mensaje: `${doc.nombre} llegó por WhatsApp (${g.archivos.length} archivo(s)) y lo guardó el asistente`,
      actor: CONCESIONARIO,
    });
    const errores = (final.checks ?? []).filter((c) => c.nivel === "error" && c.paraConcesionario).map((c) => `• ${c.mensaje}`);
    const avisos = (final.checks ?? []).filter((c) => c.nivel === "aviso" && c.paraConcesionario).map((c) => `• ${c.mensaje}`);
    if (final.estado === "lectura_manual")
      return `📥 Guardé *${doc.nombre}*. No pude leerlo en automático; Legal lo revisará.`;
    if (errores.length)
      return [`⚠️ Guardé *${doc.nombre}*, pero encontramos esto:`, errores.join("\n"), "Si puedes, mándalo de nuevo por aquí."].join("\n\n");
    const llenados = final.datosLlenados.length ? [`Con él llené en tu formulario: ${final.datosLlenados.join(", ")}. Si algo quedó mal, lo puedes corregir desde tu enlace.`] : [];
    return [`✅ Guardé *${doc.nombre}* en tu expediente.`, ...(avisos.length ? [avisos.join("\n")] : []), ...llenados].join("\n\n");
  } catch (err) {
    if (err instanceof ArchivosInvalidosError || err instanceof SlotInvalidoError)
      return `No pude guardar *${doc.nombre}*: ${err.message}`;
    logger.error(`bot: falló la subida de ${doc.slotId} del expediente ${expedienteId}`, err);
    return `No pude guardar *${doc.nombre}* por un problema de nuestro lado. Intenta de nuevo en unos minutos o súbelo desde tu enlace:\n${ctx.enlace}`;
  }
}
