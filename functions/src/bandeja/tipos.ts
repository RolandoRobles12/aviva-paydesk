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

/** WhatsApp no acepta mensajes de más de 4096 caracteres. */
export const MAX_TEXTO = 4096;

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
  return n ? `*${n}:*\n${texto}` : texto;
}
