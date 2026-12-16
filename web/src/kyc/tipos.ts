/**
 * Tipos de los expedientes KYC tal como llegan al navegador (las fechas en
 * milisegundos). El catálogo y los requisitos se importan de functions/: un
 * solo lugar para cada concepto.
 */
export type {
  Catalogo,
  Pregunta,
  DocumentoDef,
  Seccion,
  TipoPersona,
  Aplicabilidad,
  PorTipo,
  CampoPersona,
  TipoPregunta,
} from "../../../functions/src/kyc/catalogo/types";
import type { Catalogo, TipoPersona } from "../../../functions/src/kyc/catalogo/types";

export const NOMBRE_TIPO_PERSONA: Record<TipoPersona, string> = {
  PF: "Persona física",
  PFAE: "Persona física con actividad empresarial",
  PM: "Persona moral",
};

export type NivelCheck = "error" | "aviso" | "ok" | "info";
export interface Check {
  id?: string;
  nivel: NivelCheck;
  mensaje: string;
  paraConcesionario?: boolean;
}
export type Semaforo = "verde" | "amarillo" | "rojo";

export type EstadoExpediente =
  | "invitado"
  | "en_captura"
  | "en_revision"
  | "observado"
  | "aprobado"
  | "contrato_enviado"
  | "firmado"
  | "contrato_rechazado"
  | "cancelado";
export type EstadoDocumento = "procesando" | "leido" | "lectura_manual" | "aprobado" | "rechazado";

export const NOMBRE_ESTADO: Record<EstadoExpediente, string> = {
  invitado: "Invitado",
  en_captura: "En captura",
  en_revision: "Por revisar",
  observado: "Con observaciones",
  aprobado: "Aprobado",
  contrato_enviado: "Convenio enviado",
  firmado: "Firmado",
  contrato_rechazado: "Firma no completada",
  cancelado: "Cancelado",
};

export const NOMBRE_ESTADO_DOC: Record<EstadoDocumento, string> = {
  procesando: "Leyendo…",
  leido: "Leído",
  lectura_manual: "Revisión manual",
  aprobado: "Aprobado",
  rechazado: "Rechazado",
};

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

export interface FirmanteZapSign {
  nombre: string;
  email: string;
  cargo?: string;
  rol: "concesionario" | "aviva";
  token: string;
  signUrl: string;
  estado: string;
}

export type ModeloConvenio = "estandar" | "tablet";

export interface ExpedienteFila {
  id: string;
  concesionarioId: string | null;
  /** Folio de la tienda; null mientras AOS no la da de alta. */
  numeroTienda: string | null;
  nombreTienda: string;
  ciudad: string;
  modelo: ModeloConvenio;
  tipoPersona: TipoPersona | null;
  estado: EstadoExpediente;
  contacto: { nombre: string; email: string; telefono?: string };
  nombre: string;
  resumen: Resumen;
  actualizadoEl: number | null;
}

export interface Expediente extends Omit<ExpedienteFila, "nombre"> {
  linkFormulario: string;
  respuestas: Record<string, unknown>;
  /** Lo que se llenó solo con un documento (functions/src/kyc/catalogo/autollenado.ts). */
  autollenado?: Record<string, { valor: unknown; documento: string; slotId: string; prioridad: number }>;
  checks: Check[];
  comentarioConcesionario?: string;
  comentarioLegal?: string;
  contrato?: {
    variables?: Record<string, string>;
    zapsign?: { docToken: string; ambiente: string; firmantes: FirmanteZapSign[]; estado: string };
    archivoFirmado?: string;
  };
  drive?: { carpetaUrl: string };
  vencimientos?: { slotId: string; documento: string; venceEl: string }[];
  actualizacion?: { slots: string[] } | null;
  creadoPor: string;
  creadoEl: number | null;
}

export interface DocumentoSubido {
  id: string;
  slotId: string;
  documentoId: string;
  personaNombre?: string | null;
  estado: EstadoDocumento;
  archivo: { path: string; nombre: string; mimeType: string; tamano: number; subidoEl: number };
  archivosAnteriores?: { path: string; nombre: string; reemplazadoEl: number }[];
  ocr?: { modelo?: string; extraido?: Record<string, unknown> | null; error?: string | null } | null;
  checks: Check[];
  revision?: { decision: "aprobado" | "rechazado"; motivo?: string; por: string; el: number } | null;
}

export interface EntradaBitacora {
  id: string;
  tipo: string;
  mensaje: string;
  nivel: "info" | "exito" | "aviso" | "error";
  actor: { tipo: "usuario"; email: string } | { tipo: "concesionario" } | { tipo: "sistema" };
  el: number | null;
}

/** Lo que devuelve kycObtenerFormulario (functions/src/http/kyc/publico.ts). */
export interface VistaFormulario {
  expedienteId: string;
  tienda: string;
  contactoNombre: string;
  tipoPersona: TipoPersona | null;
  estado: EstadoExpediente;
  editable: boolean;
  respuestasEditables: boolean;
  actualizacionSlots: string[];
  slotsObservados: string[];
  respuestas: Record<string, unknown>;
  /** Las respuestas que se llenaron solas: lo leído y de qué documento (o «contacto»). */
  autollenado: Record<string, { valor: unknown; documento: string }>;
  declaraciones: { veracidad: boolean; privacidad: boolean } | null;
  comentarioLegal: string;
  tokenVenceEl: number;
  catalogo: Catalogo;
  documentos: DocumentoVista[];
  checks: { nivel: NivelCheck; mensaje: string }[];
}

export interface DocumentoVista {
  slotId: string;
  documentoId: string;
  estado: EstadoDocumento;
  archivo: { nombre: string; subidoEl: number };
  checks: { nivel: NivelCheck; mensaje: string }[];
  motivoRechazo: string | null;
}

export interface ContratoConfig {
  ambiente: "simulado" | "sandbox" | "produccion";
  plantillas: { estandar: string; tablet: string };
  authMode: "assinaturaTela" | "tokenEmail" | "assinaturaTela-tokenEmail" | "tokenSms" | "assinaturaTela-tokenSms";
  correosZapSign: boolean;
  ordenFirmas: boolean;
  carpetaZapSign: string;
  lugarFirmaDefault: string;
  firmantesAviva: { nombre: string; email: string; telefono?: string; cargo?: string }[];
}

export interface ConfigKyc {
  catalogo: Catalogo;
  catalogoDeFabrica: Catalogo;
  contrato: ContratoConfig;
  reglas: Record<string, "error" | "aviso" | "apagada">;
  correos: {
    overrides: Record<string, { subject?: string; bodyText?: string }>;
    defaults: Record<string, { subject: string; intro: string }>;
  };
  general: { diasVigenciaLink: number; diasRecordatorio: number; diasAvisoVencimiento: number };
}
