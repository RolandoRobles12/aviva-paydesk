import { z } from "zod";
import { configRef } from "../lib/db";
import { CONFIG } from "../config";

/**
 * Contract settings (config/contrato), edited in Configuración → Convenio y firmantes:
 * the ZapSign templates of both agreement models, how signers authenticate, and the
 * people who sign for Aviva (the legal representative).
 * `simulado` runs the whole flow without calling ZapSign, until the account is ready.
 */
export const ContratoConfigSchema = z.object({
  ambiente: z.enum(["simulado", "sandbox", "produccion"]),
  plantillas: z.object({ estandar: z.string(), tablet: z.string() }),
  authMode: z.enum([
    "assinaturaTela",
    "tokenEmail",
    "assinaturaTela-tokenEmail",
    "tokenSms",
    "assinaturaTela-tokenSms",
  ]),
  /** true: ZapSign emails the signing links; false: Aviva sends them from its own mailbox. */
  correosZapSign: z.boolean(),
  ordenFirmas: z.boolean(),
  carpetaZapSign: z.string(),
  lugarFirmaDefault: z.string(),
  firmantesAviva: z.array(
    z.object({
      nombre: z.string().min(1),
      email: z.string().email(),
      telefono: z.string().optional(),
      cargo: z.string().optional(),
    }),
  ),
});
export type ContratoConfig = z.infer<typeof ContratoConfigSchema>;

export const CONTRATO_DEFAULT: ContratoConfig = {
  ambiente: "simulado",
  plantillas: { estandar: "", tablet: "" },
  authMode: "assinaturaTela-tokenEmail",
  correosZapSign: false,
  ordenFirmas: true,
  carpetaZapSign: "/Construrama",
  lugarFirmaDefault: "Ciudad de México",
  firmantesAviva: [
    { nombre: "Salvador Hernández Díaz de León", email: "", cargo: "Representante legal" },
  ].filter((f) => f.email) as ContratoConfig["firmantesAviva"],
};

export async function cargarContratoConfig(): Promise<ContratoConfig> {
  const snap = await configRef(CONFIG.convenio).get();
  const parsed = ContratoConfigSchema.safeParse({ ...CONTRATO_DEFAULT, ...(snap.exists ? snap.data() : {}) });
  return parsed.success ? parsed.data : CONTRATO_DEFAULT;
}
