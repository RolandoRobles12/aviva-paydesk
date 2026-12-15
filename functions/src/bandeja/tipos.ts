/**
 * Bandeja de WhatsApp: la conversación del equipo de Aviva con las tiendas, leída
 * de una bandeja de Conversaciones de HubSpot y mostrada en Paydesk como un chat
 * de WhatsApp. HubSpot sigue siendo la fuente de verdad: Paydesk guarda un espejo
 * (paydesk_bandeja_hilos/{threadId}/mensajes/{id}) para mostrarlo rápido, y todo
 * lo que se manda sale por la API de HubSpot. Ver docs/ARCHITECTURE.md, «Bandeja
 * de WhatsApp».
 *
 * Este archivo no depende de Firebase ni de HubSpot: son las reglas puras, para
 * las pruebas.
 */

/** El canal de WhatsApp en la API de Conversaciones de HubSpot. */
export const CANAL_WHATSAPP = "1007";

/**
 * WhatsApp solo deja mandar texto libre durante 24 h después del último mensaje
 * del cliente; después, solo una plantilla aprobada. Se cierra 5 min antes para
 * que un mensaje escrito en el último momento no lo rechace WhatsApp.
 */
export const VENTANA_MS = 24 * 3600 * 1000;
const MARGEN_VENTANA_MS = 5 * 60 * 1000;

export function ventanaAbierta(ultimoEntranteMs: number | null | undefined, ahora = Date.now()): boolean {
  return !!ultimoEntranteMs && ahora - ultimoEntranteMs < VENTANA_MS - MARGEN_VENTANA_MS;
}

/** Cuándo se cierra la ventana (ms), o null si ya está cerrada. */
export function cierreVentana(ultimoEntranteMs: number | null | undefined, ahora = Date.now()): number | null {
  return ventanaAbierta(ultimoEntranteMs, ahora) ? ultimoEntranteMs! + VENTANA_MS - MARGEN_VENTANA_MS : null;
}

/**
 * Una conversación solo se cierra cuando la tienda lleva 2 días sin escribir: antes,
 * cerrarla deja a la tienda hablándole a una conversación que nadie ve. Si la tienda
 * nunca ha escrito (solo salió la plantilla), se puede cerrar.
 */
export const SIN_ACTIVIDAD_PARA_CERRAR_MS = 48 * 3600 * 1000;

/** Desde cuándo se puede cerrar la conversación (ms), o null si ya se puede. */
export function cerrarDesde(ultimoEntranteMs: number | null | undefined, ahora = Date.now()): number | null {
  if (!ultimoEntranteMs) return null;
  const desde = ultimoEntranteMs + SIN_ACTIVIDAD_PARA_CERRAR_MS;
  return desde > ahora ? desde : null;
}

/** WhatsApp no acepta mensajes de más de 4096 caracteres. */
export const MAX_TEXTO = 4096;

/** El pie de una foto o archivo: WhatsApp corta los pies de foto en 1024 caracteres. */
export const MAX_PIE = 1024;

const MB = 1024 * 1024;

/**
 * Lo que se puede mandar desde la bandeja, con los límites de WhatsApp: fotos
 * JPG o PNG de hasta 5 MB, videos MP4 de hasta 16 MB y documentos (PDF, Office,
 * texto) de hasta 25 MB (WhatsApp acepta 100, pero la función los recibe en
 * memoria). Audio no: la API de HubSpot no manda notas de voz, se mandan desde
 * HubSpot.
 */
export const ARCHIVOS_PERMITIDOS: Record<string, { tipo: "imagen" | "video" | "archivo"; maxBytes: number }> = {
  "image/jpeg": { tipo: "imagen", maxBytes: 5 * MB },
  "image/png": { tipo: "imagen", maxBytes: 5 * MB },
  "video/mp4": { tipo: "video", maxBytes: 16 * MB },
  "application/pdf": { tipo: "archivo", maxBytes: 25 * MB },
  "application/msword": { tipo: "archivo", maxBytes: 25 * MB },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { tipo: "archivo", maxBytes: 25 * MB },
  "application/vnd.ms-excel": { tipo: "archivo", maxBytes: 25 * MB },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { tipo: "archivo", maxBytes: 25 * MB },
  "application/vnd.ms-powerpoint": { tipo: "archivo", maxBytes: 25 * MB },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { tipo: "archivo", maxBytes: 25 * MB },
  "text/plain": { tipo: "archivo", maxBytes: 25 * MB },
  "text/csv": { tipo: "archivo", maxBytes: 25 * MB },
};

const POR_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  mp4: "video/mp4",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
};

/** Para el selector de archivos del navegador. */
export const ACEPTA_ARCHIVOS = Object.keys(POR_EXTENSION).map((e) => `.${e}`).join(",");

/**
 * Revisa un archivo antes de mandarlo: devuelve su tipo MIME (por la extensión
 * si el navegador no lo dijo) y si es foto, video o documento, o un error en
 * palabras para quien lo quiere mandar.
 */
export function revisarArchivo(
  nombre: string,
  mime: string | null | undefined,
  bytes: number,
): { ok: true; mime: string; tipo: "imagen" | "video" | "archivo" } | { ok: false; error: string } {
  const ext = /\.([a-z0-9]+)$/i.exec(nombre)?.[1]?.toLowerCase() ?? "";
  const declarado = (mime ?? "").toLowerCase().split(";")[0].trim();
  const tipoMime = ARCHIVOS_PERMITIDOS[declarado] ? declarado : POR_EXTENSION[ext];
  const regla = tipoMime ? ARCHIVOS_PERMITIDOS[tipoMime] : undefined;
  if (!tipoMime || !regla) {
    if (declarado.startsWith("audio/") || /^(ogg|opus|mp3|m4a|aac|amr|wav)$/.test(ext))
      return { ok: false, error: "Las notas de voz y audios se mandan desde HubSpot («Abrir en HubSpot»)." };
    return { ok: false, error: "Ese tipo de archivo no se puede mandar por WhatsApp. Usa una foto (JPG o PNG), un video MP4, un PDF o un documento de Office." };
  }
  if (bytes <= 0) return { ok: false, error: "El archivo está vacío." };
  if (bytes > regla.maxBytes) {
    const que = { imagen: "Las fotos", video: "Los videos", archivo: "Los documentos" }[regla.tipo];
    return { ok: false, error: `${que} pueden pesar hasta ${regla.maxBytes / MB} MB; este pesa ${(bytes / MB).toFixed(1)} MB.` };
  }
  return { ok: true, mime: tipoMime, tipo: regla.tipo };
}

// --- Lo que manda la API de Conversaciones de HubSpot (solo lo que se usa) ---

export interface AdjuntoHs {
  type?: string; // FILE, LOCATION, CONTACT, QUICK_REPLIES…
  fileId?: string;
  name?: string;
  url?: string;
  fileUsageType?: string; // IMAGE, AUDIO, VOICE_RECORDING, STICKER, OTHER
  latitude?: number;
  longitude?: number;
}

export interface MensajeHs {
  id: string;
  type: string; // MESSAGE, COMMENT, WELCOME_MESSAGE, THREAD_STATUS_CHANGE…
  createdAt?: string;
  direction?: "INCOMING" | "OUTGOING" | string;
  text?: string;
  richText?: string;
  senders?: Array<{
    actorId?: string;
    name?: string;
    deliveryIdentifier?: { type?: string; value?: string };
  }>;
  attachments?: AdjuntoHs[];
  status?: { statusType?: string; failureDetails?: { errorMessage?: string } };
  channelId?: string | number;
  channelAccountId?: string | number;
}

export interface HiloHs {
  id: string | number;
  status?: string; // OPEN, CLOSED
  originalChannelId?: string | number;
  originalChannelAccountId?: string | number;
  associatedContactId?: string | number;
  latestMessageTimestamp?: string;
  latestMessageReceivedTimestamp?: string;
  spam?: boolean;
  archived?: boolean;
}

// --- Lo que guarda y muestra Paydesk ---

export type EstadoMensaje = "enviado" | "entregado" | "leido" | "fallido" | "recibido";

export interface Adjunto {
  tipo: "imagen" | "audio" | "video" | "ubicacion" | "archivo";
  nombre: string;
  fileId: string | null;
  /** URL directa si HubSpot la trae (ubicación, o un archivo público). */
  url: string | null;
}

export interface MensajeBandeja {
  id: string;
  direccion: "entrante" | "saliente";
  texto: string;
  elMs: number;
  estado: EstadoMensaje | null;
  error: string | null;
  /** Quién lo mandó, como lo nombra HubSpot (el cliente o el usuario de HubSpot). */
  remitente: string | null;
  /** El teléfono de quien escribe (solo mensajes entrantes). */
  telefono: string | null;
  adjuntos: Adjunto[];
  /** Quién lo escribió en Paydesk (los mensajes salen con un usuario compartido de HubSpot). */
  enviadoPor?: { email: string; nombre: string | null } | null;
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };

/** El texto de un mensaje: `text` y, si no viene, `richText` sin HTML. */
export function textoDe(m: Pick<MensajeHs, "text" | "richText">): string {
  if (m.text?.trim()) return m.text;
  if (!m.richText) return "";
  return m.richText
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTIDADES[e])
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function estadoDe(statusType: string | undefined, direccion: "entrante" | "saliente"): EstadoMensaje | null {
  const s = (statusType ?? "").toUpperCase();
  if (s.includes("FAIL")) return "fallido";
  if (direccion === "entrante") return "recibido";
  if (s.includes("READ")) return "leido";
  if (s.includes("DELIVER")) return "entregado";
  if (s.includes("SENT") || s.includes("RECEIVED")) return "enviado";
  return s ? "enviado" : null;
}

export function adjuntoDe(a: AdjuntoHs): Adjunto | null {
  const tipoHs = (a.type ?? "").toUpperCase();
  if (tipoHs === "LOCATION" && a.latitude !== undefined && a.longitude !== undefined) {
    return {
      tipo: "ubicacion",
      nombre: a.name || "Ubicación",
      fileId: null,
      url: `https://www.google.com/maps?q=${a.latitude},${a.longitude}`,
    };
  }
  if (tipoHs !== "FILE" && !a.fileId) return null;
  const uso = (a.fileUsageType ?? "").toUpperCase();
  const nombre = a.name || "";
  const tipo: Adjunto["tipo"] =
    uso === "IMAGE" || uso === "STICKER" || /\.(jpe?g|png|gif|webp)$/i.test(nombre)
      ? "imagen"
      : uso === "AUDIO" || uso === "VOICE_RECORDING" || /\.(ogg|opus|mp3|m4a|aac|amr)$/i.test(nombre)
        ? "audio"
        : /\.(mp4|3gp|mov)$/i.test(nombre)
          ? "video"
          : "archivo";
  const porDefecto = { imagen: "Imagen", audio: "Nota de voz", video: "Video", archivo: "Archivo", ubicacion: "" };
  return { tipo, nombre: nombre || porDefecto[tipo], fileId: a.fileId ? String(a.fileId) : null, url: a.url || null };
}

/** Un mensaje de HubSpot como lo guarda Paydesk, o null si no es un mensaje (notas internas, cambios de estado…). */
export function mensajeDe(m: MensajeHs): MensajeBandeja | null {
  if (m.type !== "MESSAGE") return null;
  if (m.direction !== "INCOMING" && m.direction !== "OUTGOING") return null;
  const direccion = m.direction === "INCOMING" ? "entrante" : "saliente";
  const remitente = m.senders?.[0];
  const elMs = m.createdAt ? Date.parse(m.createdAt) : NaN;
  return {
    id: String(m.id),
    direccion,
    texto: textoDe(m),
    elMs: Number.isFinite(elMs) ? elMs : 0,
    estado: estadoDe(m.status?.statusType, direccion),
    error: m.status?.failureDetails?.errorMessage ?? null,
    remitente: remitente?.name?.trim() || null,
    telefono:
      direccion === "entrante" && remitente?.deliveryIdentifier?.value
        ? remitente.deliveryIdentifier.value
        : null,
    adjuntos: (m.attachments ?? []).map(adjuntoDe).filter((a): a is Adjunto => !!a),
  };
}

/** Lo que se ve en la lista de conversaciones: el texto, o qué se mandó si es un archivo. */
export function vistaPrevia(m: Pick<MensajeBandeja, "texto" | "adjuntos">): string {
  const texto = m.texto.replace(/\s+/g, " ").trim();
  if (texto) return texto.slice(0, 140);
  const a = m.adjuntos[0];
  if (!a) return "";
  return { imagen: "📷 Foto", audio: "🎤 Nota de voz", video: "🎥 Video", ubicacion: "📍 Ubicación", archivo: `📎 ${a.nombre}` }[a.tipo];
}

/** El nombre del cliente de HubSpot: nombre y apellido, o lo que haya. */
export function nombreContacto(p: Record<string, string | null | undefined>): string {
  return [p.firstname, p.lastname].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
}

/**
 * Firma opcional para que la tienda sepa quién le escribe, ya que todo sale con
 * un mismo usuario de HubSpot: «*Ana:*» en negritas de WhatsApp, en su renglón.
 */
export function conFirma(texto: string, nombre: string | null): string {
  const n = (nombre ?? "").trim();
  if (!n) return texto;
  return texto ? `*${n}:*\n${texto}` : `*${n}:*`;
}
