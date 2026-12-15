import { onCall, HttpsError } from "firebase-functions/v2/https";
import { z } from "zod";
import { assertAdmin, assertSuperAdmin } from "../../auth/adminGuard";
import { conBitacora } from "../../firestore/bitacoraConfig";
import { FieldValue } from "../../kyc/lib/db";
import { CONFIG } from "../../kyc/config";
import { configRef } from "../../kyc/lib/db";
import { porAdmin } from "../../kyc/actor";
import { cargarCatalogo, catalogoRef, validarCatalogo } from "../../kyc/catalogo/catalog";
import { DEFAULT_CATALOGO } from "../../kyc/catalogo/defaultCatalog";
import { ContratoConfigSchema, cargarContratoConfig } from "../../kyc/convenio/config";
import { cargarOcrConfig } from "../../kyc/ocr/extract";
import { DEFAULTS, type TipoCorreo } from "../../kyc/correos/templates";

/**
 * Configuración de los expedientes KYC (/admin/expedientes/configuracion).
 * Leerla, cualquier admin; cambiarla, solo super admins. Cada documento vive
 * en paydesk_config y cada cambio queda en la bitácora de configuración con
 * su antes y su después, como el resto de Paydesk.
 */
const OPCIONES = { region: "us-central1" };

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  return r.data;
}

const meta = (por: string) => ({ actualizadoPor: por, actualizadoEn: FieldValue.serverTimestamp() });

export const adminKycGetConfig = onCall(OPCIONES, async (request) => {
  assertAdmin(request);
  const [catalogo, contrato, ocr, reglas, correos, general] = await Promise.all([
    cargarCatalogo(),
    cargarContratoConfig(),
    cargarOcrConfig(),
    configRef(CONFIG.reglas).get(),
    configRef(CONFIG.correos).get(),
    configRef(CONFIG.general).get(),
  ]);
  const textos = { ...(correos.data() ?? {}) };
  delete textos.actualizadoPor;
  delete textos.actualizadoEn;
  return {
    catalogo,
    catalogoDeFabrica: DEFAULT_CATALOGO,
    contrato,
    ocr,
    reglas: reglas.data()?.overrides ?? {},
    correos: { overrides: textos, defaults: DEFAULTS },
    general: {
      diasVigenciaLink: general.data()?.diasVigenciaLink ?? 30,
      diasRecordatorio: general.data()?.diasRecordatorio ?? 5,
      diasAvisoVencimiento: general.data()?.diasAvisoVencimiento ?? 15,
    },
  };
});

export const adminKycSetCatalogo = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const res = validarCatalogo((request.data as { catalogo?: unknown })?.catalogo);
  if (!res.ok)
    throw new HttpsError("invalid-argument", res.errores.slice(0, 5).join(" "), { errores: res.errores });
  const anterior = await cargarCatalogo();
  const catalogo = { ...res.catalogo, version: anterior.version + 1 };
  await conBitacora(catalogoRef(), porAdmin(admin), (ref) => ref.set({ catalogo, ...meta(porAdmin(admin)) }));
  // Cada versión se guarda: un expediente se puede auditar contra el formulario con que se llenó.
  await catalogoRef()
    .collection("versiones")
    .doc(String(catalogo.version))
    .set({ catalogo, por: porAdmin(admin), en: FieldValue.serverTimestamp() });
  return { version: catalogo.version };
});

export const adminKycSetConvenio = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const cfg = parse(ContratoConfigSchema, (request.data as { contrato?: unknown })?.contrato);
  await conBitacora(configRef(CONFIG.convenio), porAdmin(admin), (ref) =>
    ref.set({ ...cfg, ...meta(porAdmin(admin)) }),
  );
  return { ok: true };
});

const MODELOS_OCR = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;

export const adminKycSetOcr = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const cfg = parse(
    z.object({ modelo: z.enum(MODELOS_OCR), effort: z.enum(["low", "medium", "high"]) }),
    (request.data as { ocr?: unknown })?.ocr,
  );
  await conBitacora(configRef(CONFIG.ocr), porAdmin(admin), (ref) =>
    ref.set({ ...cfg, ...meta(porAdmin(admin)) }),
  );
  return { ok: true };
});

export const adminKycSetReglas = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const overrides = parse(
    z.record(z.string().regex(/^[a-z0-9_]+(\.[a-z0-9_]+)?$/), z.enum(["error", "aviso", "apagada"])),
    (request.data as { overrides?: unknown })?.overrides ?? {},
  );
  await conBitacora(configRef(CONFIG.reglas), porAdmin(admin), (ref) =>
    ref.set({ overrides, ...meta(porAdmin(admin)) }),
  );
  return { ok: true };
});

const TIPOS_CORREO = Object.keys(DEFAULTS) as [TipoCorreo, ...TipoCorreo[]];

export const adminKycSetCorreos = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const data = parse(
    z.record(
      z.enum(TIPOS_CORREO),
      z.object({ subject: z.string().max(200).optional(), bodyText: z.string().max(3000).optional() }),
    ),
    (request.data as { correos?: unknown })?.correos ?? {},
  );
  await conBitacora(configRef(CONFIG.correos), porAdmin(admin), (ref) =>
    ref.set({ ...data, ...meta(porAdmin(admin)) }),
  );
  return { ok: true };
});

export const adminKycSetGeneral = onCall(OPCIONES, async (request) => {
  const admin = assertSuperAdmin(request);
  const data = parse(
    z.object({
      diasVigenciaLink: z.number().int().min(1).max(180),
      diasRecordatorio: z.number().int().min(0).max(60),
      diasAvisoVencimiento: z.number().int().min(1).max(60),
    }),
    request.data,
  );
  await conBitacora(configRef(CONFIG.general), porAdmin(admin), (ref) =>
    ref.set({ ...data, ...meta(porAdmin(admin)) }),
  );
  return { ok: true };
});
