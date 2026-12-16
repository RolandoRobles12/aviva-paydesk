import { fold } from "../lib/text";

/**
 * El giro sale de la Constancia de Situación Fiscal: es lo que el SAT tiene
 * registrado, con sus palabras (catálogo de actividades del Anexo 6 de la RMF),
 * así que no hace falta que el concesionario lo escriba ni que Legal lo
 * interprete. Puro: lo usan el autollenado y las reglas.
 */

export interface Actividad {
  actividad: string;
  porcentaje: number | null;
}

const PORCENTAJE_AL_FINAL = /\s*\(?(\d{1,3}(?:\.\d+)?)\s*%\)?\s*$/;

/**
 * Las actividades que leyó el OCR, de la de más porcentaje a la de menos.
 * Acepta también el formato anterior (texto con el porcentaje al final).
 */
export function actividadesDe(x: Record<string, unknown> | null | undefined): Actividad[] {
  const lista = Array.isArray(x?.actividadesEconomicas) ? (x.actividadesEconomicas as unknown[]) : [];
  const out: Actividad[] = [];
  for (const a of lista) {
    let actividad = "";
    let porcentaje: number | null = null;
    if (typeof a === "string") {
      const m = a.match(PORCENTAJE_AL_FINAL);
      actividad = a.replace(PORCENTAJE_AL_FINAL, "");
      porcentaje = m ? Number(m[1]) : null;
    } else if (a && typeof a === "object") {
      const o = a as { actividad?: unknown; porcentaje?: unknown };
      actividad = typeof o.actividad === "string" ? o.actividad : "";
      porcentaje = typeof o.porcentaje === "number" && Number.isFinite(o.porcentaje) ? o.porcentaje : null;
    }
    actividad = actividad.trim().replace(/\s+/g, " ").replace(/[.;,]+$/, "");
    if (!actividad) continue;
    out.push({ actividad, porcentaje: porcentaje === null ? null : Math.max(0, Math.min(100, porcentaje)) });
  }
  return out.sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}

/** «Comercio al por menor en ferreterías y tlapalerías (60 %); Comercio al por mayor de cemento… (40 %)». */
export function textoGiro(actividades: Actividad[]): string | null {
  if (!actividades.length) return null;
  const texto = actividades
    .map((a) => (a.porcentaje === null ? a.actividad : `${a.actividad} (${a.porcentaje} %)`))
    .join("; ");
  return texto.slice(0, 600);
}

/**
 * Las actividades del SAT que corresponden a una tienda de materiales para la
 * construcción (Anexo 6 RMF: claves 540–548 y 647–651). Se buscan por
 * palabras, porque el texto puede venir con acentos o cortes distintos.
 */
const DE_CONSTRUCCION = [
  "ferreteria",
  "tlapaleria",
  "materiales para la construccion",
  "materiales para la autoconstruccion",
  "cemento",
  "tabique",
  "grava",
  "materiales metalicos",
  "madera",
  "pintura",
  "vidrio",
  "recubrimientos",
  "materiales de construccion",
];

/** Solo el comercio cuenta: «fabricación de muebles de madera» no es una tienda de materiales. */
export function esDeConstruccion(actividad: string): boolean {
  const f = fold(actividad);
  return f.startsWith("comercio") && DE_CONSTRUCCION.some((k) => f.includes(k));
}
