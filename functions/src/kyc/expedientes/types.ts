import type { Timestamp } from "firebase-admin/firestore";
import type { TipoPersona } from "../catalogo/types";
import type { Check, Semaforo } from "../reglas/types";
import type { ExtraccionCualquiera } from "../ocr/schemas";
import type { Autollenado } from "../catalogo/autollenado";

/**
 * Un expediente por tienda Construrama (paydesk_kyc_expedientes/{id}), con un
 * documento por archivo requerido en .../documentos/{slotId}. Nadie lee ni
 * escribe esto desde el navegador: el concesionario pasa por las funciones
 * públicas con su token y los admins por las funciones admin.
 */
export const ESTADOS = [
  "invitado", // created, link sent
  "en_captura", // the store started filling it
  "en_revision", // sent to Legal
  "observado", // Legal sent documents back to fix
  "aprobado", // Legal approved the KYC
  "contrato_enviado", // sent to ZapSign
  "firmado", // everyone signed
  "contrato_rechazado", // a signer refused, or the document expired
  "cancelado",
] as const;
export type EstadoExpediente = (typeof ESTADOS)[number];

/** States in which the store can still change its answers and uploads. */
export const EDITABLE_POR_CONCESIONARIO: EstadoExpediente[] = ["invitado", "en_captura", "observado"];

export type ModeloConvenio = "estandar" | "tablet";

export interface Firmante {
  nombre: string;
  email: string;
  telefono?: string;
  cargo?: string;
  rol: "concesionario" | "aviva";
}

export interface FirmanteZapSign extends Firmante {
  token: string;
  signUrl: string;
  estado: string;
  firmadoEl?: string | null;
}

export interface Expediente {
  /** La tienda de Paydesk (paydesk_concesionarios) si ya existe; null para una tienda nueva. */
  concesionarioId?: string | null;
  /**
   * Folio de la tienda («0046»). Lo asigna AOS al dar de alta la tienda (y llega a
   * HubSpot), así que el expediente nace sin él (null) y se asigna después desde el
   * panel. Ver expedientes/folio.ts.
   */
  numeroTienda: string | null;
  nombreTienda: string;
  ciudad: string;
  modelo: ModeloConvenio;
  tipoPersona: TipoPersona | null;
  contacto: { nombre: string; email: string; telefono?: string };
  /** El contacto de HubSpot del concesionario (lo deja el primer aviso por WhatsApp). */
  hubspotContactoId?: string | null;
  /**
   * Avisos por WhatsApp que esperan a que la tienda escriba (fuera de la ventana de 24 h
   * solo sale la plantilla de invitación). Clave: el aviso; valor: la liga y cuándo se pidió.
   */
  avisosPendientes?: Partial<Record<string, { enlace: string; el: number }>>;
  estado: EstadoExpediente;
  formToken: string;
  tokenVenceEl: Timestamp;
  respuestas: Record<string, unknown>;
  /** Las respuestas que se llenaron solas con un documento (catalogo/autollenado.ts). */
  autollenado?: Autollenado;
  declaraciones?: { veracidad: boolean; privacidad: boolean; aceptadoEl: Timestamp } | null;
  checks: Check[];
  resumen: Resumen;
  /**
   * Valid or not, in one field (see validacion() in evaluate.ts): everything uploaded
   * and captured, no errors, nothing rejected, being read or waiting for Legal.
   */
  valido?: boolean;
  /** Why it is not valid, in words (empty when it is). */
  motivosInvalido?: string[];
  comentarioConcesionario?: string;
  comentarioLegal?: string;
  /** Documents Legal sent back the last time: the store can replace them while observado. */
  slotsObservados?: string[];
  contrato?: {
    variables?: Record<string, string>;
    zapsign?: {
      docToken: string;
      ambiente: string;
      firmantes: FirmanteZapSign[];
      estado: string;
      creadoEl: string;
    };
    enviadoEl?: Timestamp;
    firmadoEl?: Timestamp;
    archivoFirmado?: string;
    driveArchivoId?: string;
  };
  /** Documents to renew after signing (expired SAT opinion, ID…), set by the daily check. */
  actualizacion?: { slots: string[]; abiertaEl: Timestamp } | null;
  vencimientos?: Array<{ slotId: string; documentoId?: string; documento: string; venceEl: string }>;
  /** Expiry notices already sent while the expediente was open (see expedientes/vigencias.ts). */
  avisosVigencia?: string[];
  drive?: { carpetaId: string; carpetaUrl: string; kycId?: string; convenioId?: string };
  creadoPor: string;
  creadoEl: Timestamp;
  actualizadoEl: Timestamp;
  enviadoEl?: Timestamp;
  aprobadoEl?: Timestamp;
  aprobadoPor?: string;
}

export interface Resumen {
  semaforo: Semaforo;
  obligatoriosTotal: number;
  obligatoriosListos: number;
  preguntasFaltantes: number;
  documentosFaltantes: number;
  errores: number;
  avisos: number;
  enProceso: number;
}

export const ESTADOS_DOCUMENTO = [
  "procesando", // uploaded, OCR running
  "leido", // OCR + rules done (see checks)
  "lectura_manual", // could not be read automatically: Legal reviews it by hand
  "aprobado", // Legal approved it
  "rechazado", // Legal rejected it (motivo)
] as const;
export type EstadoDocumento = (typeof ESTADOS_DOCUMENTO)[number];

export interface DocumentoSubido {
  slotId: string;
  documentoId: string;
  personaIndex?: number | null;
  personaNombre?: string | null;
  estado: EstadoDocumento;
  archivo: { path: string; nombre: string; mimeType: string; tamano: number; subidoEl: Timestamp };
  archivosAnteriores?: Array<{ path: string; nombre: string; reemplazadoEl: Timestamp }>;
  ocr?: {
    modelo?: string;
    extraido?: ExtraccionCualquiera | null;
    error?: string | null;
    leidoEl?: Timestamp;
  } | null;
  checks: Check[];
  /** Approved by Legal, or read with no error (see motivosDocumento() in evaluate.ts). */
  valido?: boolean;
  /** Why it is not valid, in words (empty when it is). */
  motivosInvalido?: string[];
  revision?: { decision: "aprobado" | "rechazado"; motivo?: string; por: string; el: Timestamp } | null;
  driveArchivoId?: string;
}
