import type { DocumentoDef } from "../catalogo/types";
import type { ExtraccionCualquiera } from "../ocr/schemas";
import { fechaIso, finDeVigencia, venceEl } from "../reglas/dates";
import type { DocumentoSubido } from "./types";

/**
 * When each uploaded document stops being valid: dated documents (the SAT opinion,
 * the CSF, the proof of address) by their issue date plus the catalog's months, and
 * IDs by the validity printed on them. Used by the daily job, both on open
 * expedientes (so nothing lapses before signing) and on signed ones (to keep them
 * up to date).
 */
export interface Vencimiento {
  slotId: string;
  documentoId: string;
  documento: string;
  venceEl: string;
}

export function fechaDe(ex: ExtraccionCualquiera): string | null {
  const x = ex as Record<string, unknown>;
  return fechaIso(x.fechaEmision) ?? fechaIso(x.fechaDocumento) ?? null;
}

/** The documents that expire on or before `limite` (already expired ones included), soonest first. */
export function vencimientosHasta(
  docs: Iterable<DocumentoSubido>,
  defs: Map<string, DocumentoDef>,
  limite: string,
): Vencimiento[] {
  const out: Vencimiento[] = [];
  for (const doc of docs) {
    const def = defs.get(doc.documentoId);
    const ex = doc.ocr?.extraido;
    // A rejected document is already being asked for again.
    if (!def || !ex || doc.estado === "rechazado") continue;
    let vence: string | null = null;
    if (def.vigenciaMeses) {
      const f = fechaDe(ex);
      if (f) vence = venceEl(f, def.vigenciaMeses);
    } else if (def.ocr === "identificacion") {
      vence = finDeVigencia((ex as { vigenciaHasta?: string | null }).vigenciaHasta);
    }
    if (vence && vence <= limite)
      out.push({
        slotId: doc.slotId,
        documentoId: doc.documentoId,
        documento: `${def.nombre}${doc.personaNombre ? ` (${doc.personaNombre})` : ""}`,
        venceEl: vence,
      });
  }
  return out.sort((a, b) => a.venceEl.localeCompare(b.venceEl));
}

/**
 * One key per document and stage (about to expire, expired), so each store hears
 * once when a document enters the window and once more if it actually lapses.
 */
export function clavesDeAviso(vencimientos: Vencimiento[], hoy: string): string[] {
  return vencimientos.map((v) => `${v.slotId}|${v.venceEl}|${v.venceEl < hoy ? "vencido" : "por_vencer"}`);
}

export function hayAvisoNuevo(claves: string[], anteriores: string[] | undefined): boolean {
  const ya = new Set(anteriores ?? []);
  return claves.some((c) => !ya.has(c));
}

/** The line for each document in the email: "Opinión de cumplimiento del SAT: vence el 3 ene 2027". */
export function lineaVencimiento(v: Vencimiento, hoy: string, fecha: (iso: string) => string): string {
  return `${v.documento}: ${v.venceEl < hoy ? "venció" : "vence"} el ${fecha(v.venceEl)}`;
}
