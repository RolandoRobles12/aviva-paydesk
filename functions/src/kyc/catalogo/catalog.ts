import { configRef } from "../lib/db";
import { CONFIG } from "../config";
import { DEFAULT_CATALOGO } from "./defaultCatalog";
import { CatalogoSchema, type Catalogo } from "./types";

export const catalogoRef = () => configRef(CONFIG.catalogo);

/**
 * The saved catalog, or the default one. A saved catalog that no longer validates (a
 * schema change) falls back to the default rather than breaking every form; the error
 * is logged so it gets fixed.
 */
export async function cargarCatalogo(): Promise<Catalogo> {
  const snap = await catalogoRef().get();
  if (!snap.exists) return DEFAULT_CATALOGO;
  const parsed = CatalogoSchema.safeParse(snap.data()?.catalogo);
  if (!parsed.success) {
    console.error("[catalogo] el catálogo guardado no es válido; se usa el de fábrica", parsed.error.message);
    return DEFAULT_CATALOGO;
  }
  return conAyudaDeFabrica(parsed.data);
}

/**
 * A catalog saved before a built-in document had "how to get it" steps gets the
 * factory ones, so Legal does not have to restore the whole catalog. Steps Legal
 * cleared stay cleared (they are saved as an empty list, not left out).
 */
export function conAyudaDeFabrica(cat: Catalogo): Catalogo {
  const fabrica = new Map(DEFAULT_CATALOGO.documentos.map((d) => [d.id, d]));
  return {
    ...cat,
    documentos: cat.documentos.map((d) => {
      const f = fabrica.get(d.id);
      return d.sistema && d.comoObtener === undefined && f?.comoObtener ? { ...d, comoObtener: f.comoObtener } : d;
    }),
  };
}

/**
 * Checks a catalog an admin wants to save: valid shape, unique ids, sections that
 * exist, conditions and per-person documents that point to real questions, and no
 * built-in item deleted (the rules and the contract read them).
 */
export function validarCatalogo(
  input: unknown,
): { ok: true; catalogo: Catalogo } | { ok: false; errores: string[] } {
  const parsed = CatalogoSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, errores: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const cat = parsed.data;
  const errores: string[] = [];
  const secciones = new Set(cat.secciones.map((s) => s.id));
  const preguntas = new Map(cat.preguntas.map((p) => [p.id, p]));
  const dup = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);
  for (const id of dup(cat.secciones.map((s) => s.id))) errores.push(`Sección repetida: ${id}`);
  for (const id of dup(cat.preguntas.map((p) => p.id))) errores.push(`Pregunta repetida: ${id}`);
  for (const id of dup(cat.documentos.map((d) => d.id))) errores.push(`Documento repetido: ${id}`);
  for (const p of cat.preguntas) {
    if (!secciones.has(p.seccion))
      errores.push(`La pregunta "${p.etiqueta}" está en una sección que no existe.`);
    if (p.visibleSi && !preguntas.has(p.visibleSi.pregunta))
      errores.push(`La condición de "${p.etiqueta}" usa una pregunta que no existe.`);
    if (p.tipo === "opcion" && !p.opciones?.length) errores.push(`"${p.etiqueta}" necesita opciones.`);
    if (p.tipo === "personas" && !p.campos?.length)
      errores.push(`"${p.etiqueta}" necesita campos por persona.`);
  }
  for (const d of cat.documentos) {
    if (!secciones.has(d.seccion))
      errores.push(`El documento "${d.nombre}" está en una sección que no existe.`);
    if (d.porPersona && preguntas.get(d.porPersona)?.tipo !== "personas")
      errores.push(`"${d.nombre}" se pide por persona de una pregunta que no es una lista de personas.`);
    if (d.visibleSi && !preguntas.has(d.visibleSi.pregunta))
      errores.push(`La condición de "${d.nombre}" usa una pregunta que no existe.`);
  }
  for (const p of DEFAULT_CATALOGO.preguntas.filter((x) => x.sistema)) {
    if (!preguntas.has(p.id))
      errores.push(
        `No se puede borrar "${p.etiqueta}": la usan las reglas o el convenio. Puedes hacerla opcional.`,
      );
  }
  for (const d of DEFAULT_CATALOGO.documentos.filter((x) => x.sistema)) {
    if (!cat.documentos.some((x) => x.id === d.id))
      errores.push(`No se puede borrar "${d.nombre}": lo usan las reglas. Puedes hacerlo opcional.`);
  }
  return errores.length ? { ok: false, errores } : { ok: true, catalogo: cat };
}
