import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { z } from "zod";
import { assertSuperAdmin } from "../../auth/adminGuard";
import { conBitacora } from "../../firestore/bitacoraConfig";
import { getOcrConfigFresh, setModoOcr } from "../../firestore/ocrConfigRepository";
import { configRef as configBandejaRef, faltantes, leerConfig as leerConfigBandeja } from "../../bandeja/config";
import { getConfigIAFresh, probarModelo, setConfigIA, type ModeloIA } from "../../ia/config";

/**
 * Configuración → IA: todo lo que usa Claude en un solo lugar. La conexión, y
 * de cada uso si está prendido y con qué modelo:
 * - Verificación de cotizaciones y comprobantes (interruptor en paydesk_config/ocr).
 * - Lectura de documentos de expedientes KYC (siempre prendida).
 * - Asistente de expedientes en WhatsApp (interruptor en paydesk_config/bandeja).
 * Los modelos viven en paydesk_config/ia (ia/config.ts).
 */
const OPCIONES = { region: "us-central1" } as const;

export const adminIaGetConfig = onCall(OPCIONES, async (request) => {
  assertSuperAdmin(request);
  const [modelos, ocr, bandeja] = await Promise.all([getConfigIAFresh(), getOcrConfigFresh(), leerConfigBandeja()]);
  return {
    modelos,
    verificacion: { modo: ocr.modo },
    asistente: { activo: bandeja.botActivo, desdeMs: bandeja.botActivoDesdeMs || null, bandejaFaltante: faltantes(bandeja) },
  };
});

const Modelo = z.enum(["sonnet", "haiku"]);
const ConfigSchema = z.object({
  modelos: z.object({
    verificacion: z.object({ modelo: Modelo }),
    expedientes: z.object({ modelo: Modelo, effort: z.enum(["low", "medium", "high"]) }),
    asistente: z.object({ modelo: Modelo }),
  }),
  verificacion: z.object({ modo: z.enum(["automatico", "apagado"]) }),
  asistente: z.object({ activo: z.boolean() }),
});

export const adminIaSetConfig = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const r = ConfigSchema.safeParse(request.data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  const por = admin.email ?? admin.uid;
  const { modelos, verificacion, asistente } = r.data;

  await setConfigIA(modelos, por);
  if ((await getOcrConfigFresh()).modo !== verificacion.modo) await setModoOcr(verificacion.modo, por);

  const bandeja = await leerConfigBandeja();
  if (asistente.activo && faltantes(bandeja).length)
    throw new HttpsError("failed-precondition", `Antes de prender el asistente configura la Bandeja de WhatsApp: falta ${faltantes(bandeja).join(" y ")}.`);
  if (bandeja.botActivo !== asistente.activo) {
    // Al prenderlo se anota desde cuándo: el asistente no contesta lo que llegó antes.
    await conBitacora(configBandejaRef(), por, (ref) =>
      ref.set({ botActivo: asistente.activo, botActivoDesdeMs: asistente.activo ? Date.now() : 0 }, { merge: true }),
    );
  }
  logger.info(`adminIaSetConfig por ${por}`, r.data);
  return { ok: true };
});

const NOMBRE: Record<ModeloIA, string> = { sonnet: "Sonnet", haiku: "Haiku" };

/**
 * Prueba que las funciones puedan hablar con Claude: que el secreto
 * ANTHROPIC_API_KEY exista en este despliegue, que la llave sea válida y que
 * respondan los modelos elegidos. No gasta tokens.
 */
export const adminIaProbar = onCall({ ...OPCIONES, secrets: ["ANTHROPIC_API_KEY"] }, async (request) => {
  assertSuperAdmin(request);
  const { verificacion, expedientes, asistente } = await getConfigIAFresh();
  const modelos = [...new Set<ModeloIA>([verificacion.modelo, expedientes.modelo, asistente.modelo])];
  try {
    const nombres = await Promise.all(modelos.map(probarModelo));
    return { ok: true as const, mensaje: `Conexión correcta: ${nombres.join(" y ")} ${nombres.length > 1 ? "responden" : "responde"}.` };
  } catch (err) {
    logger.error("adminIaProbar: falló", err);
    const detalle = err instanceof Error ? err.message : "No se pudo conectar con Claude.";
    return { ok: false as const, mensaje: `No se pudo conectar con Claude (${modelos.map((m) => NOMBRE[m]).join(", ")}): ${detalle}` };
  }
});
