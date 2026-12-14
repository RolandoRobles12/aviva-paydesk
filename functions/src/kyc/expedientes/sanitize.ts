import type { Catalogo, Pregunta, TipoPersona } from "../catalogo/types";
import { compactUpper, soloDigitos } from "../lib/text";

/**
 * Cleans what the store sends: only questions of the catalog, values of the right type
 * and size. Unknown keys are dropped; a wrong type is dropped rather than stored.
 */
const MAX = 2000;

function limpiarValor(p: Pregunta, v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  switch (p.tipo) {
    case "si_no":
      return typeof v === "boolean" ? v : undefined;
    case "numero": {
      const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
      return Number.isFinite(n) ? n : undefined;
    }
    case "rfc":
    case "curp":
      return typeof v === "string" ? compactUpper(v).slice(0, 18) : undefined;
    case "clabe":
      return typeof v === "string" ? soloDigitos(v).slice(0, 18) : undefined;
    case "opcion":
      return typeof v === "string" && (p.opciones ?? []).includes(v) ? v : undefined;
    case "personas": {
      if (!Array.isArray(v)) return undefined;
      const campos = p.campos ?? [];
      return v.slice(0, p.maxPersonas ?? 10).map((item) => {
        const o: Record<string, string | number> = {};
        for (const c of campos) {
          const raw = (item as Record<string, unknown>)?.[c.id];
          if (raw === undefined || raw === null || raw === "") continue;
          if (c.tipo === "numero" || c.tipo === "porcentaje") {
            const n = Number(String(raw).replace("%", ""));
            if (Number.isFinite(n)) o[c.id] = Math.max(0, Math.min(c.tipo === "porcentaje" ? 100 : 1e9, n));
          } else if (c.tipo === "curp") o[c.id] = compactUpper(raw).slice(0, 18);
          else o[c.id] = String(raw).trim().slice(0, 300);
        }
        return o;
      });
    }
    default:
      return typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, MAX) : undefined;
  }
}

export function limpiarRespuestas(cat: Catalogo, input: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return out;
  const preguntas = new Map(cat.preguntas.map((p) => [p.id, p]));
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const p = preguntas.get(k);
    if (!p) continue;
    const limpio = limpiarValor(p, v);
    if (limpio !== undefined) out[k] = limpio;
  }
  return out;
}

export function tipoPersonaValido(v: unknown): TipoPersona | null {
  return v === "PF" || v === "PFAE" || v === "PM" ? v : null;
}
