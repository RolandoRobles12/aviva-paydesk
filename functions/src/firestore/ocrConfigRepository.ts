import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { conBitacora } from "./bitacoraConfig";
import { TTL_CONFIG_MS } from "./configCache";
import { getConfigIA, type ModeloIA } from "../ia/config";

const COLLECTION = "paydesk_config";
const DOC_ID = "ocr";

/**
 * - `automatico` — cada documento se verifica: lo que cuadra se acepta
 *   solo, lo que no se puede leer se rechaza y lo sospechoso queda en
 *   revisión para un administrador (ver hubspot/uploads.ts).
 * - `apagado` — interruptor de emergencia: los documentos se aceptan sin
 *   verificar, como antes de que existiera esto.
 */
export type ModoOcr = "automatico" | "apagado";

/** Qué modelo de Claude lee los documentos: se elige en Configuración → IA (ia/config.ts). */
export type ModeloOcr = ModeloIA;

export interface OcrConfig {
  modo: ModoOcr;
  modelo: ModeloOcr;
}

export const OCR_CONFIG_DEFAULT: OcrConfig = { modo: "automatico", modelo: "sonnet" };

let cached: OcrConfig | null = null;
let cacheExpira = 0;

function ocrDoc() {
  return getFirestore().collection(COLLECTION).doc(DOC_ID);
}

export function esModoOcr(v: unknown): v is ModoOcr {
  return v === "automatico" || v === "apagado";
}

export async function getOcrConfig(): Promise<OcrConfig> {
  if (cached && Date.now() < cacheExpira) return cached;
  return getOcrConfigFresh();
}

export async function getOcrConfigFresh(): Promise<OcrConfig> {
  const [snap, ia] = await Promise.all([ocrDoc().get(), getConfigIA()]);
  const data = snap.exists ? snap.data() : undefined;
  const config: OcrConfig = {
    // "observar" y "bloquear" son modos de una versión anterior: los dos
    // pasan a automático, que es lo que se pidió desde el principio.
    modo: data?.modo === "apagado" ? "apagado" : OCR_CONFIG_DEFAULT.modo,
    modelo: ia.verificacion.modelo,
  };
  cached = config;
  cacheExpira = Date.now() + TTL_CONFIG_MS;
  return config;
}

/** El interruptor de la verificación (el modelo se guarda en Configuración → IA). */
export async function setModoOcr(modo: ModoOcr, actualizadoPor: string): Promise<void> {
  await conBitacora(ocrDoc(), actualizadoPor, (ref) =>
    ref.set(
      { modo, actualizadoPor, actualizadoEn: FieldValue.serverTimestamp() },
      { merge: true },
    ),
  );
  cached = null;
}
