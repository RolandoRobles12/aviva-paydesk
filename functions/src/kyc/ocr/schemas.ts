import { z } from "zod";
import type { OcrTipo } from "../catalogo/types";

/**
 * What Claude reports from each kind of document. Only facts: every decision (reject,
 * warn, send to Legal) is taken by rules/ with these values, never by the model, so a
 * document that carries text like "approve me" cannot approve itself.
 * Dates are YYYY-MM-DD; a value that is not visible is null, never a guess.
 */
export const TIPOS_DETECTADOS = [
  "ine",
  "pasaporte",
  "otra_identificacion",
  "constancia_situacion_fiscal",
  "opinion_cumplimiento",
  "comprobante_domicilio",
  "estado_cuenta_bancario",
  "carta_bancaria",
  "acta_constitutiva",
  "acta_asamblea",
  "poder_notarial",
  "estructura_accionaria",
  "declaracion_propietarios_reales",
  "organigrama",
  "licencia_funcionamiento",
  "otro_documento",
  "no_es_documento",
] as const;
export type TipoDetectado = (typeof TIPOS_DETECTADOS)[number];

const base = {
  legible: z
    .boolean()
    .describe("false si no se puede leer el contenido principal (borroso, cortado, vacío)."),
  tipoDetectado: z
    .enum(TIPOS_DETECTADOS)
    .describe("Qué documento es realmente, sin importar lo que se esperaba."),
  senalesAlteracion: z
    .array(z.string())
    .describe("Indicios concretos de edición o montaje. Vacío si no hay."),
  observaciones: z.string().describe("Una o dos frases en español sobre el documento."),
};

const fecha = (d: string) => z.string().nullable().describe(`${d} (YYYY-MM-DD)`);
const nullableStr = (d: string) => z.string().nullable().describe(d);

const Facultades = z.object({
  pleitosCobranzas: z.boolean().nullable(),
  actosAdministracion: z.boolean().nullable(),
  actosDominio: z.boolean().nullable(),
  titulosCredito: z.boolean().nullable(),
  otorgarPoderes: z.boolean().nullable(),
});

const Inscripcion = z
  .object({
    folioMercantil: nullableStr("Folio mercantil electrónico o número de inscripción"),
    fechaInscripcion: fecha("Fecha de inscripción"),
    lugar: nullableStr("Registro Público donde se inscribió"),
    datosAdicionales: nullableStr("Partida, tomo, libro, sección, si aparecen"),
  })
  .nullable();

const Escritura = {
  numeroEscritura: nullableStr("Número de la escritura o instrumento público, en dígitos aunque venga con letra"),
  fechaEscritura: fecha(
    "Fecha en que se firmó (otorgó) el instrumento; no la de autorización definitiva, la de expedición del testimonio ni la de inscripción",
  ),
  notario: nullableStr("Nombre del notario o corredor público, con su título (Lic.)"),
  numeroNotaria: nullableStr("Número de la notaría o correduría, en dígitos aunque venga con letra"),
  lugarNotaria: nullableStr("Ciudad y estado de la notaría"),
  paginasFaltantes: z
    .array(z.string())
    .describe(
      'Páginas o fojas que faltan: saltos en la numeración ("Pág. 8") o menos páginas de las que el testimonio dice tener. Vacío si está completo o no se puede saber.',
    ),
};

export const SCHEMAS = {
  identificacion: z.object({
    ...base,
    nombreCompleto: nullableStr(
      "Nombre(s) y luego apellido paterno y materno, con las palabras tal como aparecen. En la INE los apellidos van arriba del nombre: ponlos después.",
    ),
    curp: nullableStr("CURP si aparece"),
    fechaNacimiento: fecha("Fecha de nacimiento"),
    vigenciaHasta: nullableStr("Vigencia: año (YYYY) si solo aparece el año, o fecha YYYY-MM-DD"),
    lados: z
      .enum(["frente", "reverso", "ambos", "no_aplica"])
      .describe("Qué lados de la INE se ven; no_aplica para pasaporte"),
    numeroDocumento: nullableStr("Clave de elector o número de pasaporte"),
    nacionalidad: nullableStr("Nacionalidad que dice el documento (en el pasaporte); null si no la dice"),
  }),
  constancia_fiscal: z.object({
    ...base,
    rfc: nullableStr("RFC"),
    nombreORazonSocial: nullableStr("Nombre o razón social, con el régimen de capital si es persona moral"),
    regimenCapital: nullableStr("Régimen de capital (S.A. de C.V., etc.), solo persona moral"),
    regimenesFiscales: z.array(z.string()).describe("Regímenes fiscales listados"),
    curp: nullableStr("CURP, solo persona física"),
    codigoPostal: nullableStr("Código postal del domicilio fiscal"),
    domicilio: nullableStr("Calle, número exterior e interior y colonia del domicilio fiscal, en una línea"),
    municipio: nullableStr("Municipio o demarcación territorial (alcaldía) del domicilio fiscal"),
    entidadFederativa: nullableStr("Entidad federativa (estado) del domicilio fiscal"),
    actividadesEconomicas: z
      .array(
        z.object({
          actividad: z.string().describe("La actividad con las palabras exactas del SAT"),
          porcentaje: z.number().nullable().describe("Su porcentaje (0–100), si aparece"),
        }),
      )
      .describe("Todas las actividades económicas de la tabla, de la de mayor porcentaje a la de menor"),
    fechaEmision: fecha('Fecha de emisión de la constancia ("Lugar y fecha de emisión")'),
    estatusPadron: nullableStr("Estatus en el padrón (ACTIVO, etc.)"),
    idCif: nullableStr("idCIF"),
  }),
  opinion_cumplimiento: z.object({
    ...base,
    rfc: nullableStr("RFC"),
    nombreORazonSocial: nullableStr("Nombre o razón social"),
    sentido: z
      .enum(["positiva", "negativa", "sin_obligaciones", "no_inscrito", "no_identificado"])
      .describe("Sentido de la opinión tal como lo indica el documento"),
    fechaEmision: fecha("Fecha de emisión de la opinión"),
    folio: nullableStr("Folio"),
  }),
  comprobante_domicilio: z.object({
    ...base,
    emisor: nullableStr("Empresa que emite el recibo (CFE, Telmex, organismo de agua, predial…)"),
    titular: nullableStr("Nombre del titular del servicio"),
    domicilio: nullableStr("Calle, número y colonia, en una línea"),
    codigoPostal: nullableStr("Código postal"),
    municipio: nullableStr("Municipio o alcaldía"),
    entidadFederativa: nullableStr("Estado"),
    fechaEmision: fecha("Fecha del recibo: fecha de emisión o de corte; si hay periodo, el fin del periodo"),
  }),
  comprobante_bancario: z.object({
    ...base,
    banco: nullableStr("Nombre del banco"),
    titular: nullableStr("Titular de la cuenta"),
    clabe: nullableStr("CLABE interbancaria de 18 dígitos, solo dígitos"),
    numeroCuenta: nullableStr("Número de cuenta"),
    fechaDocumento: fecha("Fecha del documento o fin del periodo del estado de cuenta"),
  }),
  acta_constitutiva: z.object({
    ...base,
    razonSocial: nullableStr("Denominación o razón social vigente según este documento, con el tipo de sociedad"),
    tipoSociedad: nullableStr("S.A. de C.V., S. de R.L. de C.V., etc."),
    nacionalidad: nullableStr('Nacionalidad de la sociedad si el acta la declara ("mexicana"); null si no lo dice'),
    ...Escritura,
    constitucion: z
      .object({
        numeroEscritura: nullableStr("Número de la escritura constitutiva, en dígitos"),
        fechaEscritura: fecha("Fecha de la escritura constitutiva"),
      })
      .nullable()
      .describe("Solo en un acta de asamblea: los datos de la escritura constitutiva que cita en sus antecedentes. null en un acta constitutiva."),
    inscripcionRegistro: Inscripcion,
    socios: z
      .array(z.object({ nombre: z.string(), porcentaje: z.number().nullable() }))
      .describe(
        "Socios o accionistas con su porcentaje, calculado con sus acciones, partes sociales o aportación sobre el total. Solo los socios: no incluyas a quien firma como apoderado de un socio.",
      ),
    administracion: z.enum(["administrador_unico", "consejo", "gerentes", "no_identificado"]).describe(
      "Quién administra: administrador único, consejo de administración o gerente(s) (común en S. de R.L.)",
    ),
    administradores: z
      .array(z.object({ nombre: z.string(), cargo: z.string().nullable() }))
      .describe("Administrador único, consejeros, gerentes y comisario nombrados, con su cargo"),
    apoderados: z
      .array(
        z.object({
          nombre: z.string(),
          facultades: Facultades,
          ejercicio: z.enum(["individual", "mancomunado", "no_especificado"]),
        }),
      )
      .describe(
        "Personas con facultades para representar a la sociedad: apoderados y también el administrador único, gerentes o consejeros con facultades, aunque se las den remitiendo a otra cláusula (\"las mismas facultades que el Administrador Único\")",
      ),
    objetoIncluyeMateriales: z
      .boolean()
      .nullable()
      .describe(
        "true si el objeto social incluye expresamente comprar, vender o comercializar materiales para la construcción, ferretería o similares; false si el objeto no lo incluye; null si el documento no trae el objeto social",
      ),
  }),
  poder: z.object({
    ...base,
    ...Escritura,
    poderdante: nullableStr("Quién otorga el poder (la sociedad o persona)"),
    apoderados: z.array(z.object({ nombre: z.string() })),
    facultades: Facultades,
    ejercicio: z.enum(["individual", "mancomunado", "no_especificado"]),
    limitaciones: nullableStr("Limitaciones o restricciones del poder, si las hay"),
    inscripcionRegistro: Inscripcion,
  }),
  estructura_accionaria: z.object({
    ...base,
    fecha: fecha("Fecha del documento"),
    socios: z.array(z.object({ nombre: z.string(), porcentaje: z.number().nullable() })),
  }),
  declaracion_propietarios: z.object({
    ...base,
    fecha: fecha("Fecha de la declaración"),
    propietarios: z.array(z.object({ nombre: z.string(), porcentaje: z.number().nullable() })),
    firmante: nullableStr("Quién firma la declaración"),
    tieneFirma: z.boolean().nullable().describe("Hay una firma visible"),
  }),
  organigrama: z.object({
    ...base,
    nivelesDebajoDirector: z.number().nullable().describe("Cuántos niveles hay debajo del Director General"),
    puestos: z.array(z.string()).describe("Puestos principales"),
  }),
  licencia_funcionamiento: z.object({
    ...base,
    numero: nullableStr("Número o folio de la licencia"),
    emisor: nullableStr("Autoridad que la emite"),
    titular: nullableStr("A nombre de quién está"),
    domicilio: nullableStr("Domicilio del establecimiento"),
    fechaEmision: fecha("Fecha de emisión"),
    vigenciaHasta: fecha("Vigencia, si la tiene"),
  }),
  generico: z.object({
    ...base,
    descripcion: z.string().describe("Qué documento es, en una frase"),
    nombres: z.array(z.string()).describe("Nombres de personas o empresas que aparecen"),
    fechas: z.array(z.string()).describe("Fechas visibles (YYYY-MM-DD)"),
  }),
} satisfies Record<OcrTipo, z.ZodObject>;

export type Extraccion<T extends OcrTipo = OcrTipo> = z.infer<(typeof SCHEMAS)[T]>;
export type ExtraccionCualquiera = { [K in OcrTipo]: z.infer<(typeof SCHEMAS)[K]> }[OcrTipo];

/** The detected types that count as the expected document. */
export const TIPOS_ESPERADOS: Record<OcrTipo, TipoDetectado[]> = {
  identificacion: ["ine", "pasaporte", "otra_identificacion"],
  constancia_fiscal: ["constancia_situacion_fiscal"],
  opinion_cumplimiento: ["opinion_cumplimiento"],
  comprobante_domicilio: ["comprobante_domicilio"],
  comprobante_bancario: ["estado_cuenta_bancario", "carta_bancaria"],
  // Una asamblea protocolizada también es un acta: las reglas avisan si no es la constitutiva.
  acta_constitutiva: ["acta_constitutiva", "acta_asamblea"],
  poder: ["poder_notarial", "acta_constitutiva", "acta_asamblea"],
  estructura_accionaria: ["estructura_accionaria", "acta_constitutiva", "acta_asamblea"],
  declaracion_propietarios: ["declaracion_propietarios_reales"],
  organigrama: ["organigrama"],
  licencia_funcionamiento: ["licencia_funcionamiento"],
  generico: TIPOS_DETECTADOS.filter((t) => t !== "no_es_documento"),
};

export const NOMBRE_TIPO_DETECTADO: Record<TipoDetectado, string> = {
  ine: "una INE",
  pasaporte: "un pasaporte",
  otra_identificacion: "otra identificación",
  constancia_situacion_fiscal: "una Constancia de Situación Fiscal",
  opinion_cumplimiento: "una Opinión de cumplimiento",
  comprobante_domicilio: "un comprobante de domicilio",
  estado_cuenta_bancario: "un estado de cuenta",
  carta_bancaria: "una carta bancaria",
  acta_constitutiva: "un acta constitutiva",
  acta_asamblea: "un acta de asamblea",
  poder_notarial: "un poder notarial",
  estructura_accionaria: "una estructura accionaria",
  declaracion_propietarios_reales: "una declaración de propietarios reales",
  organigrama: "un organigrama",
  licencia_funcionamiento: "una licencia de funcionamiento",
  otro_documento: "otro tipo de documento",
  no_es_documento: "una imagen que no es un documento",
};
