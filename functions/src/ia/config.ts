import Anthropic from "@anthropic-ai/sdk";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { conBitacora } from "../firestore/bitacoraConfig";
import { TTL_CONFIG_MS } from "../firestore/configCache";

/**
 * Todo lo de IA en un solo lugar (Configuración → IA): la conexión con Claude
 * y qué modelo usa cada parte de Paydesk que le pregunta algo.
 *
 * - `verificacion`: cotizaciones y comprobantes que suben las tiendas (ocr/analizar.ts).
 * - `expedientes`: los documentos de los expedientes KYC (kyc/ocr/extract.ts).
 * - `asistente`: el asistente de expedientes en la bandeja de WhatsApp (bandeja/botIA.ts).
 *
 * Solo Sonnet y Haiku: Sonnet es el de uso normal y Haiku la alternativa más
 * barata y rápida. Se guarda en paydesk_config/ia, con bitácora.
 */
export type ModeloIA = "sonnet" | "haiku";
export type EsfuerzoIA = "low" | "medium" | "high";

export const ID_MODELO: Record<ModeloIA, string> = {
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
};

export const esModeloIA = (v: unknown): v is ModeloIA => v === "sonnet" || v === "haiku";
const esEsfuerzo = (v: unknown): v is EsfuerzoIA => v === "low" || v === "medium" || v === "high";

export interface ConfigIA {
  verificacion: { modelo: ModeloIA };
  expedientes: { modelo: ModeloIA; effort: EsfuerzoIA };
  asistente: { modelo: ModeloIA };
}

export const CONFIG_IA_DEFAULT: ConfigIA = {
  verificacion: { modelo: "sonnet" },
  expedientes: { modelo: "sonnet", effort: "medium" },
  asistente: { modelo: "sonnet" },
};

const col = () => getFirestore().collection("paydesk_config");
export const configIaRef = () => col().doc("ia");

/** Un id de modelo de las pantallas de antes («claude-haiku-5-5», «claude-opus-5-5») como Sonnet o Haiku. */
const deIdViejo = (v: unknown): ModeloIA | null =>
  typeof v !== "string" ? null : v.includes("haiku") ? "haiku" : v.startsWith("claude-") ? "sonnet" : esModeloIA(v) ? v : null;

let cache: ConfigIA | null = null;
let expira = 0;

export async function getConfigIA(): Promise<ConfigIA> {
  if (cache && Date.now() < expira) return cache;
  return getConfigIAFresh();
}

/**
 * Lo que no se ha guardado aquí todavía se toma de donde vivía antes (el modelo
 * de la verificación en paydesk_config/ocr, el de expedientes en kyc_ocr), para
 * que nada cambie solo al pasar a esta pantalla. Opus pasa a Sonnet.
 */
export async function getConfigIAFresh(): Promise<ConfigIA> {
  const [ia, ocr, kyc] = await Promise.all([configIaRef().get(), col().doc("ocr").get(), col().doc("kyc_ocr").get()]);
  const d = ia.data() ?? {};
  const viejoOcr = ocr.data() ?? {};
  const viejoKyc = kyc.data() ?? {};
  const config: ConfigIA = {
    verificacion: {
      modelo: esModeloIA(d.verificacion?.modelo) ? d.verificacion.modelo : (deIdViejo(viejoOcr.modelo) ?? CONFIG_IA_DEFAULT.verificacion.modelo),
    },
    expedientes: {
      modelo: esModeloIA(d.expedientes?.modelo) ? d.expedientes.modelo : (deIdViejo(viejoKyc.modelo) ?? CONFIG_IA_DEFAULT.expedientes.modelo),
      effort: esEsfuerzo(d.expedientes?.effort)
        ? d.expedientes.effort
        : esEsfuerzo(viejoKyc.effort)
          ? viejoKyc.effort
          : CONFIG_IA_DEFAULT.expedientes.effort,
    },
    asistente: { modelo: esModeloIA(d.asistente?.modelo) ? d.asistente.modelo : CONFIG_IA_DEFAULT.asistente.modelo },
  };
  cache = config;
  expira = Date.now() + TTL_CONFIG_MS;
  return config;
}

export async function setConfigIA(config: ConfigIA, por: string): Promise<void> {
  await conBitacora(configIaRef(), por, (ref) =>
    ref.set({ ...config, actualizadoPor: por, actualizadoEn: FieldValue.serverTimestamp() }),
  );
  cache = null;
}

/**
 * Si los filtros de seguridad de la API rechazan una petición, la API la repite
 * con otro modelo dentro de la misma llamada. Haiku no tiene ese respaldo.
 */
export const respaldo = (modelo: ModeloIA) =>
  modelo === "sonnet" ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {};

let cliente: Anthropic | null = null;

/**
 * La conexión con Claude, compartida por todo Paydesk (llave ANTHROPIC_API_KEY).
 * Cada uso pone su propio tiempo límite en la petición.
 */
export function claude(): Anthropic {
  if (!cliente) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("Falta la llave de Claude (secreto ANTHROPIC_API_KEY) en este despliegue.");
    cliente = new Anthropic({ apiKey, maxRetries: 1 });
  }
  return cliente;
}

/** Confirma que la llave existe y el modelo responde, sin gastar tokens (consulta el modelo, no le manda un mensaje). */
export async function probarModelo(modelo: ModeloIA): Promise<string> {
  const info = await claude().models.retrieve(ID_MODELO[modelo]);
  return info.display_name ?? info.id;
}
