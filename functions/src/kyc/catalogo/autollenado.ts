import { bancoDeClabe } from "../reglas/banks";
import { actividadesDe, textoGiro } from "../reglas/giro";
import { isValidClabe, isValidCurp, isValidRfc } from "../reglas/idChecks";
import { compactUpper, soloDigitos } from "../lib/text";
import { estaVacio, type Respuestas } from "./requirements";

/**
 * Lo que el concesionario ya no tiene que escribir: al leer un documento, sus
 * datos llenan las preguntas que les corresponden (la CURP de la INE, el RFC y
 * el domicilio de la Constancia, la CLABE del estado de cuenta…). El
 * concesionario solo corrige lo que se haya leído mal.
 *
 * Reglas, para que nunca se pise lo que alguien escribió:
 * - Solo se llena una pregunta vacía, o una que se llenó sola y nadie ha
 *   cambiado desde entonces.
 * - Entre dos documentos gana el de más prioridad (el RFC de la Constancia
 *   sobre el de la Opinión); el mismo documento, vuelto a subir, reemplaza su
 *   propio dato.
 * - Un dato que no pasa su validación (un RFC mal formado, una CLABE con el
 *   dígito verificador mal) no se llena: mejor vacío que inventado.
 *
 * Puro (sin Firestore): el formulario del navegador lo importa para mostrar de
 * dónde sale cada dato.
 */

/** Una pregunta llenada por un documento: el valor que se leyó y de dónde. */
export interface DatoAutollenado {
  valor: unknown;
  /** Id del documento del catálogo ("constancia_fiscal") o "contacto" para lo que capturó Aviva. */
  documento: string;
  slotId: string;
  prioridad: number;
}
export type Autollenado = Record<string, DatoAutollenado>;

type Extraido = Record<string, unknown>;
type Lector = (x: Extraido, tipo: "PF" | "PM") => unknown;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ") : null);
const campo =
  (k: string): Lector =>
  (x) =>
    str(x[k]);

const rfc =
  (k: string): Lector =>
  (x, tipo) => {
    const v = compactUpper(x[k] ?? "");
    return v && isValidRfc(v, tipo) ? v : null;
  };
const curp =
  (k: string): Lector =>
  (x) => {
    const v = compactUpper(x[k] ?? "");
    return v && isValidCurp(v) ? v : null;
  };
const fecha =
  (k: string): Lector =>
  (x) => {
    const v = str(x[k]);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
  };
const codigoPostal =
  (k: string): Lector =>
  (x) => {
    const v = soloDigitos(x[k] ?? "");
    return v.length === 5 ? v : null;
  };
const clabe: Lector = (x) => {
  const v = soloDigitos(x.clabe ?? "");
  return v.length === 18 && isValidClabe(v) ? v : null;
};
/** El banco sale de la CLABE (es exacto); el nombre impreso, si la CLABE no se leyó. */
const banco: Lector = (x) => {
  const c = clabe(x, "PF");
  return (typeof c === "string" ? bancoDeClabe(c).nombre : null) ?? str(x.banco);
};
/** La fecha de la escritura constitutiva; si se subió una asamblea, la que cita en sus antecedentes. */
const fechaConstitucion: Lector = (x, tipo) => {
  if (x.tipoDetectado !== "acta_asamblea") return fecha("fechaEscritura")(x, tipo);
  const c = x.constitucion && typeof x.constitucion === "object" ? (x.constitucion as Extraido) : {};
  return fecha("fechaEscritura")(c, tipo);
};
/** Todas las actividades económicas de la Constancia, con su porcentaje, en palabras del SAT. */
const giro: Lector = (x) => textoGiro(actividadesDe(x));
/**
 * La INE solo se expide a mexicanos; el pasaporte y el acta dicen la
 * nacionalidad. Si no hay nada claro, no se llena.
 */
const nacionalidad: Lector = (x) => {
  const n = str(x.nacionalidad)?.toLowerCase();
  if (!n) return null;
  if (/^(mexican[ao]s?|mex|méxico|mexico)$/.test(n)) return "Mexicana";
  return /mexic/.test(n) ? null : "Extranjera";
};
/** La identificación del titular solo habla de una persona física, nunca de una empresa. */
const nacionalidadTitular: Lector = (x, tipo) => {
  if (tipo === "PM") return null;
  return x.tipoDetectado === "ine" ? "Mexicana" : nacionalidad(x, tipo);
};
const socios =
  (k: string): Lector =>
  (x) => {
    const lista = Array.isArray(x[k]) ? (x[k] as { nombre?: unknown; porcentaje?: unknown }[]) : [];
    const personas = lista
      .map((s) => {
        const nombre = str(s?.nombre);
        if (!nombre) return null;
        const p = typeof s.porcentaje === "number" && Number.isFinite(s.porcentaje) ? s.porcentaje : null;
        return p === null ? { nombre } : { nombre, porcentaje: Math.max(0, Math.min(100, p)) };
      })
      .filter((s): s is { nombre: string; porcentaje?: number } => !!s);
    return personas.length ? personas.slice(0, 10) : null;
  };

/** El contacto se guarda como +52XXXXXXXXXX; el formulario pide los 10 dígitos. */
const telefonoLocal: Lector = (x) => {
  const d = soloDigitos(x.telefono ?? "");
  if (d.length === 12 && d.startsWith("52")) return d.slice(2);
  return d.length >= 10 ? d : null;
};

/** La «fuente» de los datos de contacto que capturó Aviva al crear el expediente. */
export const CONTACTO = "contacto";

/** De qué documento sale cada pregunta; un número más alto gana. */
export const FUENTES: Record<string, { documento: string; prioridad: number; leer: Lector }[]> = {
  nombre_titular: [
    { documento: "ine_titular", prioridad: 3, leer: campo("nombreCompleto") },
    { documento: "constancia_fiscal", prioridad: 2, leer: campo("nombreORazonSocial") },
    { documento: "opinion_cumplimiento", prioridad: 1, leer: campo("nombreORazonSocial") },
  ],
  curp: [
    { documento: "ine_titular", prioridad: 3, leer: curp("curp") },
    { documento: "constancia_fiscal", prioridad: 2, leer: curp("curp") },
  ],
  rfc: [
    { documento: "constancia_fiscal", prioridad: 3, leer: rfc("rfc") },
    { documento: "opinion_cumplimiento", prioridad: 2, leer: rfc("rfc") },
  ],
  razon_social: [
    { documento: "constancia_fiscal", prioridad: 3, leer: campo("nombreORazonSocial") },
    { documento: "acta_constitutiva", prioridad: 2, leer: campo("razonSocial") },
    { documento: "opinion_cumplimiento", prioridad: 1, leer: campo("nombreORazonSocial") },
  ],
  fecha_constitucion: [{ documento: "acta_constitutiva", prioridad: 3, leer: fechaConstitucion }],
  giro: [{ documento: "constancia_fiscal", prioridad: 3, leer: giro }],
  nacionalidad: [
    { documento: "ine_titular", prioridad: 3, leer: nacionalidadTitular },
    { documento: "acta_constitutiva", prioridad: 3, leer: (x, tipo) => (tipo === "PM" ? nacionalidad(x, tipo) : null) },
  ],
  domicilio_fiscal: [
    { documento: "constancia_fiscal", prioridad: 3, leer: campo("domicilio") },
    { documento: "comprobante_domicilio", prioridad: 1, leer: campo("domicilio") },
  ],
  codigo_postal: [
    { documento: "constancia_fiscal", prioridad: 3, leer: codigoPostal("codigoPostal") },
    { documento: "comprobante_domicilio", prioridad: 1, leer: codigoPostal("codigoPostal") },
  ],
  municipio: [
    { documento: "constancia_fiscal", prioridad: 3, leer: campo("municipio") },
    { documento: "comprobante_domicilio", prioridad: 1, leer: campo("municipio") },
  ],
  estado: [
    { documento: "constancia_fiscal", prioridad: 3, leer: campo("entidadFederativa") },
    { documento: "comprobante_domicilio", prioridad: 1, leer: campo("entidadFederativa") },
  ],
  propietarios_reales: [
    { documento: "estructura_accionaria", prioridad: 3, leer: socios("socios") },
    { documento: "acta_constitutiva", prioridad: 2, leer: socios("socios") },
  ],
  // Lo que Aviva capturó al crear el expediente: el concesionario lo confirma o lo cambia.
  email: [{ documento: CONTACTO, prioridad: 1, leer: campo("email") }],
  telefono: [{ documento: CONTACTO, prioridad: 1, leer: telefonoLocal }],
  clabe: [{ documento: "comprobante_bancario", prioridad: 3, leer: clabe }],
  banco: [{ documento: "comprobante_bancario", prioridad: 3, leer: banco }],
};

/** Cómo se nombra cada fuente en una frase («Lo tomamos de tu INE»). */
export const NOMBRE_FUENTE: Record<string, string> = {
  [CONTACTO]: "los datos que registró Aviva",
  ine_titular: "tu INE o pasaporte",
  constancia_fiscal: "tu Constancia de Situación Fiscal",
  opinion_cumplimiento: "tu Opinión de cumplimiento",
  comprobante_domicilio: "tu comprobante de domicilio",
  comprobante_bancario: "tu comprobante bancario",
  acta_constitutiva: "el acta constitutiva",
  estructura_accionaria: "la estructura accionaria",
};

/** Los documentos que llenan alguna pregunta (el formulario los pide primero). */
export const DOCUMENTOS_QUE_LLENAN: ReadonlySet<string> = new Set(
  Object.values(FUENTES).flatMap((fs) => fs.map((f) => f.documento)),
);

/** Las preguntas que puede llenar un documento. */
export function preguntasQueLlena(documentoId: string): string[] {
  return Object.entries(FUENTES)
    .filter(([, fs]) => fs.some((f) => f.documento === documentoId))
    .map(([p]) => p);
}

/** Los documentos que pueden llenar una pregunta, del que más manda al que menos. */
export function documentosDePregunta(preguntaId: string): string[] {
  return [...(FUENTES[preguntaId] ?? [])].sort((a, b) => b.prioridad - a.prioridad).map((f) => f.documento);
}

export function mismoValor(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Cómo quedó una pregunta respecto a lo leído: tal cual, corregida a mano, o sin dato leído. */
export function estadoDato(r: Respuestas, auto: Autollenado | undefined, preguntaId: string): "leido" | "corregido" | null {
  const a = auto?.[preguntaId];
  if (!a) return null;
  return mismoValor(r[preguntaId], a.valor) ? "leido" : "corregido";
}

/**
 * Aplica lo que se leyó de un documento. `limpiar` deja cada valor con el
 * formato con que se guardan las respuestas (el mismo que al guardar el
 * formulario), para que «sin cambios» se pueda comparar después.
 */
export function aplicarDocumento(p: {
  respuestas: Respuestas;
  autollenado: Autollenado;
  documentoId: string;
  slotId: string;
  extraido: Extraido | null | undefined;
  tipoPersona: "PF" | "PFAE" | "PM";
  /** Las preguntas que aplican a este expediente: las demás no se tocan. */
  aplicables: ReadonlySet<string>;
  limpiar: (preguntaId: string, valor: unknown) => unknown;
}): { respuestas: Respuestas; autollenado: Autollenado; llenadas: string[] } {
  const respuestas = { ...p.respuestas };
  const autollenado = { ...p.autollenado };
  const llenadas: string[] = [];
  if (!p.extraido) return { respuestas, autollenado, llenadas };
  const tipo = p.tipoPersona === "PM" ? "PM" : "PF";
  for (const [pregunta, fuentes] of Object.entries(FUENTES)) {
    if (!p.aplicables.has(pregunta)) continue;
    const fuente = fuentes.find((f) => f.documento === p.documentoId);
    if (!fuente) continue;
    const leido = fuente.leer(p.extraido, tipo);
    if (leido === null || leido === undefined) continue;
    const valor = p.limpiar(pregunta, leido);
    if (valor === undefined || estaVacio(valor)) continue;
    const actual = respuestas[pregunta];
    const previo = autollenado[pregunta];
    const intacto = previo && mismoValor(actual, previo.valor);
    const puede =
      estaVacio(actual) || (intacto && (previo.slotId === p.slotId || fuente.prioridad >= previo.prioridad));
    if (!puede) continue;
    respuestas[pregunta] = valor;
    autollenado[pregunta] = { valor, documento: p.documentoId, slotId: p.slotId, prioridad: fuente.prioridad };
    if (!mismoValor(actual, valor)) llenadas.push(pregunta);
  }
  return { respuestas, autollenado, llenadas };
}

/** Al quitar un documento, se borra lo que llenó y nadie cambió. */
export function quitarDocumento(
  respuestas: Respuestas,
  autollenado: Autollenado,
  slotId: string,
): { respuestas: Respuestas; autollenado: Autollenado } {
  const r = { ...respuestas };
  const a = { ...autollenado };
  for (const [pregunta, dato] of Object.entries(autollenado)) {
    if (dato.slotId !== slotId) continue;
    if (mismoValor(r[pregunta], dato.valor)) delete r[pregunta];
    delete a[pregunta];
  }
  return { respuestas: r, autollenado: a };
}

/**
 * Al guardar el formulario: una pregunta que llegó vacía pero que se llenó
 * sola mientras el navegador tenía la versión anterior conserva el dato leído.
 */
export function protegerAutollenado(
  entrantes: Respuestas,
  guardadas: Respuestas,
  autollenado: Autollenado,
): Respuestas {
  const out = { ...entrantes };
  for (const [pregunta, dato] of Object.entries(autollenado)) {
    if (pregunta in out && estaVacio(out[pregunta]) && mismoValor(guardadas[pregunta], dato.valor)) delete out[pregunta];
  }
  return out;
}
