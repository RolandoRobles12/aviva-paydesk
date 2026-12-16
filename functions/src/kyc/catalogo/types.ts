import { z } from "zod";

/**
 * The form is data, not code: Legal edits which questions and documents apply to each
 * kind of person, which are required, and adds new ones, from Configuración → Formulario.
 * The schema below validates what is saved (config/catalogo); defaultCatalog.ts holds
 * the initial content, taken from the Google Form the stores used to fill.
 */
export const TIPOS_PERSONA = ["PF", "PFAE", "PM"] as const;
export type TipoPersona = (typeof TIPOS_PERSONA)[number];
export const NOMBRE_TIPO_PERSONA: Record<TipoPersona, string> = {
  PF: "Persona física",
  PFAE: "Persona física con actividad empresarial",
  PM: "Persona moral",
};

export const AplicabilidadSchema = z.enum(["obligatorio", "opcional", "no_aplica"]);
export type Aplicabilidad = z.infer<typeof AplicabilidadSchema>;
export const PorTipoSchema = z.object({
  PF: AplicabilidadSchema,
  PFAE: AplicabilidadSchema,
  PM: AplicabilidadSchema,
});
export type PorTipo = z.infer<typeof PorTipoSchema>;

/** Shown only when another question has a given answer (e.g. "¿Firma un representante?" = Sí). */
export const CondicionSchema = z.object({
  pregunta: z.string(),
  valor: z.union([z.string(), z.boolean(), z.number()]),
});
export type Condicion = z.infer<typeof CondicionSchema>;

export const TIPOS_PREGUNTA = [
  "texto",
  "texto_largo",
  "email",
  "telefono",
  "numero",
  "fecha",
  "si_no",
  "opcion",
  "url",
  "rfc",
  "curp",
  "clabe",
  "personas",
] as const;
export type TipoPregunta = (typeof TIPOS_PREGUNTA)[number];

export const CampoPersonaSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  etiqueta: z.string().min(1),
  tipo: z.enum(["texto", "email", "telefono", "numero", "curp", "porcentaje"]),
  obligatorio: z.boolean(),
});
export type CampoPersona = z.infer<typeof CampoPersonaSchema>;

export const PreguntaSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  seccion: z.string(),
  etiqueta: z.string().min(1),
  ayuda: z.string().optional(),
  tipo: z.enum(TIPOS_PREGUNTA),
  opciones: z.array(z.string()).optional(),
  /** For 'personas': the fields of each person, and how many people at most. */
  campos: z.array(CampoPersonaSchema).optional(),
  maxPersonas: z.number().int().positive().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  aplica: PorTipoSchema,
  visibleSi: CondicionSchema.optional(),
  orden: z.number(),
  activa: z.boolean(),
  /** Built in: the rules or the contract read it, so it can be made optional but not deleted. */
  sistema: z.boolean().optional(),
});
export type Pregunta = z.infer<typeof PreguntaSchema>;

/** Which extraction schema the OCR uses (ocr/schemas.ts). New documents Legal adds use 'generico'. */
export const OCR_TIPOS = [
  "identificacion",
  "constancia_fiscal",
  "opinion_cumplimiento",
  "comprobante_domicilio",
  "comprobante_bancario",
  "acta_constitutiva",
  "poder",
  "estructura_accionaria",
  "declaracion_propietarios",
  "organigrama",
  "licencia_funcionamiento",
  "generico",
] as const;
export type OcrTipo = (typeof OCR_TIPOS)[number];

export const DocumentoDefSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  seccion: z.string(),
  nombre: z.string().min(1),
  descripcion: z.string().optional(),
  ocr: z.enum(OCR_TIPOS),
  aplica: PorTipoSchema,
  visibleSi: CondicionSchema.optional(),
  /** One upload per person of this 'personas' question (e.g. the ID of each legal representative). */
  porPersona: z.string().optional(),
  /** Only the people whose field is at least this value (e.g. owners with 25 % or more). */
  filtroPersona: z.object({ campo: z.string(), minimo: z.number() }).optional(),
  /** The document must be at most this many months old (by its issue date). */
  vigenciaMeses: z.number().int().positive().optional(),
  /**
   * How to get the document, shown to the store as numbered steps with a button to
   * the issuer's page (the SAT, for the opinion and the CSF). Empty steps hide it.
   */
  comoObtener: z
    .object({
      // Blank lines from the admin's textarea are dropped.
      pasos: z
        .array(z.string().max(400))
        .max(12)
        .transform((a) => a.map((p) => p.trim()).filter(Boolean)),
      enlace: z
        .string()
        .url()
        .refine((u) => u.startsWith("https://"), "El enlace debe empezar con https://")
        .optional(),
      textoEnlace: z.string().max(60).optional(),
    })
    .optional(),
  orden: z.number(),
  activo: z.boolean(),
  sistema: z.boolean().optional(),
});
export type DocumentoDef = z.infer<typeof DocumentoDefSchema>;

export const SeccionSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  titulo: z.string().min(1),
  descripcion: z.string().optional(),
  orden: z.number(),
});
export type Seccion = z.infer<typeof SeccionSchema>;

export const CatalogoSchema = z.object({
  version: z.number().int(),
  secciones: z.array(SeccionSchema),
  preguntas: z.array(PreguntaSchema),
  documentos: z.array(DocumentoDefSchema),
  declaraciones: z.object({
    veracidad: z.string().min(1),
    avisoPrivacidadResumen: z.string().min(1),
    avisoPrivacidadTexto: z.string().min(1),
  }),
});
export type Catalogo = z.infer<typeof CatalogoSchema>;
