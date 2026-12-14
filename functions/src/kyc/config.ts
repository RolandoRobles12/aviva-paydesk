/**
 * Configuración de los expedientes KYC. Lo que no es secreto va en
 * functions/.env; los secretos en Secret Manager (ver functions/.env.example).
 * Igual que config/env.ts: se lee de process.env al usarse, no al cargar.
 */
export const KYC = {
  /** Carpeta de Drive (unidad compartida) con una carpeta por tienda. Vacía: no se archiva en Drive. */
  get driveCarpetaRaiz(): string {
    return process.env.KYC_DRIVE_CARPETA_RAIZ?.trim() ?? "";
  },
  get zapsignApiToken(): string {
    return process.env.ZAPSIGN_API_TOKEN?.trim() ?? "";
  },
  get zapsignWebhookSecret(): string {
    return process.env.ZAPSIGN_WEBHOOK_SECRET?.trim() ?? "";
  },
  get anthropicApiKey(): string {
    const v = process.env.ANTHROPIC_API_KEY;
    if (!v) throw new Error("Missing required environment variable: ANTHROPIC_API_KEY");
    return v;
  },
};

/**
 * Secretos que declaran las funciones de KYC. Firebase exige que existan
 * antes de desplegar: los de ZapSign pueden ser un valor provisional
 * mientras se usa el modo simulado.
 */
export const SECRETOS_KYC = [
  "ANTHROPIC_API_KEY",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "SLACK_BOT_TOKEN",
  "ZAPSIGN_API_TOKEN",
  "ZAPSIGN_WEBHOOK_SECRET",
];

export const COL = {
  expedientes: "paydesk_kyc_expedientes",
  bitacora: "paydesk_kyc_bitacora",
  zapsignSimulado: "paydesk_kyc_zapsign_simulado",
} as const;

/** Documentos de configuración: todos en paydesk_config, con bitácora (firestore/bitacoraConfig.ts). */
export const CONFIG = {
  catalogo: "kyc_catalogo",
  reglas: "kyc_reglas",
  convenio: "kyc_convenio",
  ocr: "kyc_ocr",
  correos: "kyc_correos",
  general: "kyc_general",
} as const;
