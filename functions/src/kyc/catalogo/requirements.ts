import type { Aplicabilidad, Catalogo, DocumentoDef, Pregunta, TipoPersona } from "./types";

/**
 * What a given expediente must answer and upload: the catalog filtered by its kind of
 * person, its answers (conditions) and its people (one ID per representative…). Pure,
 * so the server (completeness, submit) and the form (web/) compute the same thing; the
 * web copy lives in web/src/lib/requisitos.ts.
 */
export type Respuestas = Record<string, unknown>;
export type Persona = Record<string, string | number | undefined>;

export interface SlotDocumento {
  /** documentos/{slotId}: the document id, plus "__<n>" for one per person. */
  slotId: string;
  documento: DocumentoDef;
  aplicabilidad: Exclude<Aplicabilidad, "no_aplica">;
  personaIndex?: number;
  personaNombre?: string;
}

export function aplicabilidad(
  item: { aplica: Record<TipoPersona, Aplicabilidad> },
  tipo: TipoPersona,
): Aplicabilidad {
  return item.aplica[tipo];
}

/**
 * A condition on a question that does not apply to this kind of person counts as met:
 * "¿Firmará un representante?" is only asked to personas físicas, and for a persona
 * moral the representative is always required.
 */
export function condicionCumplida(
  cat: Catalogo,
  item: Pick<Pregunta, "visibleSi">,
  tipo: TipoPersona,
  r: Respuestas,
): boolean {
  const cond = item.visibleSi;
  if (!cond) return true;
  const base = cat.preguntas.find((p) => p.id === cond.pregunta);
  if (!base || !base.activa || base.aplica[tipo] === "no_aplica") return true;
  return r[cond.pregunta] === cond.valor;
}

export function preguntasAplicables(
  cat: Catalogo,
  tipo: TipoPersona,
  r: Respuestas,
): Array<Pregunta & { requerida: boolean }> {
  return cat.preguntas
    .filter((p) => p.activa && p.aplica[tipo] !== "no_aplica" && condicionCumplida(cat, p, tipo, r))
    .map((p) => ({ ...p, requerida: p.aplica[tipo] === "obligatorio" }));
}

export function personasDe(r: Respuestas, preguntaId: string): Persona[] {
  const v = r[preguntaId];
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Persona[]) : [];
}

export function slotsAplicables(cat: Catalogo, tipo: TipoPersona, r: Respuestas): SlotDocumento[] {
  const slots: SlotDocumento[] = [];
  for (const d of cat.documentos) {
    const a = d.activo ? d.aplica[tipo] : "no_aplica";
    if (a === "no_aplica" || !condicionCumplida(cat, d, tipo, r)) continue;
    if (!d.porPersona) {
      slots.push({ slotId: d.id, documento: d, aplicabilidad: a });
      continue;
    }
    personasDe(r, d.porPersona).forEach((p, i) => {
      if (d.filtroPersona && !(Number(p[d.filtroPersona.campo]) >= d.filtroPersona.minimo)) return;
      slots.push({
        slotId: `${d.id}__${i}`,
        documento: d,
        aplicabilidad: a,
        personaIndex: i,
        personaNombre: String(p.nombre ?? "").trim() || undefined,
      });
    });
  }
  return slots;
}

export function estaVacio(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

/** Required questions without an answer, by label (person lists: each required field of each person). */
export function preguntasFaltantes(cat: Catalogo, tipo: TipoPersona, r: Respuestas): string[] {
  const faltan: string[] = [];
  for (const p of preguntasAplicables(cat, tipo, r)) {
    const v = r[p.id];
    if (p.tipo === "personas") {
      const personas = personasDe(r, p.id);
      if (p.requerida && personas.length === 0) faltan.push(p.etiqueta);
      personas.forEach((per, i) => {
        for (const c of p.campos ?? []) {
          if (c.obligatorio && estaVacio(per[c.id])) faltan.push(`${p.etiqueta} ${i + 1}: ${c.etiqueta}`);
        }
      });
      continue;
    }
    if (p.requerida && estaVacio(v)) faltan.push(p.etiqueta);
  }
  return faltan;
}
