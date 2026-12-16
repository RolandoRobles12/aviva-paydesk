import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { logger } from "firebase-functions/v2";
import { KYC } from "../kyc/config";
import { urlArchivo } from "./hubspot";
import {
  SalidaBot,
  SISTEMA,
  textoTurno,
  type ArchivoRecibido,
  type ContextoBot,
  type MensajeHistorial,
} from "./botReglas";

/**
 * La llamada a Claude del asistente de expedientes (las reglas están en
 * botReglas.ts). Salida estructurada: el texto para el concesionario, qué
 * archivos guardar como qué documento y si pasa con una persona. Las fotos y
 * PDF sin guardar van adjuntos para que Claude reconozca qué documento es.
 */
const MODELO = "claude-opus-5-5";

/** Límites para adjuntar un archivo a la petición (si no, Claude solo ve su nombre). */
const MAX_IMAGEN = 3.5 * 1024 * 1024;
const MAX_PDF = 15 * 1024 * 1024;
const IMAGEN = /^image\/(jpeg|png|gif|webp)$/i;

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: KYC.anthropicApiKey, timeout: 120_000, maxRetries: 2 });
  return client;
}

type Bloque = Anthropic.Beta.BetaContentBlockParam;

/** Baja un archivo de HubSpot como bloque para Claude, o null si no se puede (se avisa en el texto). */
async function bloqueArchivo(a: ArchivoRecibido): Promise<Bloque | null> {
  try {
    const r = await fetch(await urlArchivo(a.fileId));
    if (!r.ok) throw new Error(`HubSpot respondió ${r.status}`);
    let mime = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!mime || mime === "application/octet-stream") {
      if (/\.pdf$/i.test(a.nombre)) mime = "application/pdf";
      else if (/\.jpe?g$/i.test(a.nombre)) mime = "image/jpeg";
      else if (/\.png$/i.test(a.nombre)) mime = "image/png";
    }
    const buffer = Buffer.from(await r.arrayBuffer());
    if (IMAGEN.test(mime) && buffer.length <= MAX_IMAGEN) {
      const media_type = mime.replace("image/jpg", "image/jpeg") as "image/jpeg" | "image/png" | "image/gif" | "image/webp";
      return { type: "image", source: { type: "base64", media_type, data: buffer.toString("base64") } };
    }
    if (mime === "application/pdf" && buffer.length <= MAX_PDF) {
      return { type: "document", source: { type: "base64", media_type: "application/pdf", data: buffer.toString("base64") } };
    }
    return null;
  } catch (err) {
    logger.warn(`bot: no se pudo bajar el archivo ${a.fileId} para mostrárselo a Claude`, err);
    return null;
  }
}

/** Lo que contesta Claude, o null si falló o se negó (el bot lo reintenta en la siguiente vuelta). */
export async function preguntarAClaude(
  ctx: ContextoBot,
  historial: MensajeHistorial[],
  archivos: ArchivoRecibido[],
  primero: boolean,
): Promise<SalidaBot | null> {
  const bloques = await Promise.all(archivos.map(bloqueArchivo));
  const contenido: Bloque[] = [];
  bloques.forEach((b, i) => {
    if (!b) return;
    contenido.push({ type: "text", text: `Archivo ${i + 1}:` }, b);
  });
  contenido.push({ type: "text", text: textoTurno(ctx, historial, archivos, bloques.map(Boolean), primero) });
  const peticion = {
    model: MODELO,
    max_tokens: 16000,
    output_config: { effort: "medium" as const, format: betaZodOutputFormat(SalidaBot) },
    system: SISTEMA,
    messages: [{ role: "user" as const, content: contenido }],
  };
  try {
    let r;
    try {
      // Si los filtros de seguridad rechazan la petición, la API la reintenta con otro modelo.
      r = await anthropic().beta.messages.parse({ ...peticion, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    } catch (err) {
      if (!(err instanceof Anthropic.BadRequestError)) throw err;
      logger.warn("bot: la API rechazó la petición con respaldo de modelo; se repite sin él", err);
      r = await anthropic().beta.messages.parse(peticion);
    }
    if (r.stop_reason === "refusal") {
      logger.warn(`bot: Claude no quiso contestar (${r.stop_details?.category ?? "sin categoría"})`);
      return null;
    }
    if (!r.parsed_output) logger.warn(`bot: Claude no devolvió una respuesta válida (stop_reason ${r.stop_reason})`);
    return r.parsed_output ?? null;
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) logger.warn("bot: Claude está saturado (429); se reintenta en la siguiente vuelta");
    else if (err instanceof Anthropic.APIError) logger.error(`bot: Claude respondió ${err.status}`, err);
    else logger.error("bot: falló la llamada a Claude", err);
    return null;
  }
}
