import { mexicoDateIso } from "../lib/mexicoTime";

/**
 * Calendar dates for document validation, in Mexico City time. Adapted from
 * aviva-recruiting (functions/src/ocr/documentDates.ts).
 */
export function restarMeses(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export function sumarDias(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" if the value is a real calendar date, else null. */
export function fechaIso(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? m[0] : null;
}

/**
 * How old a document may be: issued on or after the cutoff (today − N months, in Mexico).
 * `estado` is 'sin_fecha' when the date cannot be read.
 */
export function antiguedad(
  fechaDocumento: unknown,
  meses: number,
  hoy: string = mexicoDateIso(),
): { estado: "vigente" | "vencido" | "sin_fecha" | "futura"; corte: string; fecha: string | null } {
  const corte = restarMeses(hoy, meses);
  const fecha = fechaIso(fechaDocumento);
  if (!fecha) return { estado: "sin_fecha", corte, fecha };
  if (fecha > sumarDias(hoy, 1)) return { estado: "futura", corte, fecha };
  return { estado: fecha >= corte ? "vigente" : "vencido", corte, fecha };
}

/**
 * Last valid day of an ID: an INE says "VIGENCIA 2030" (valid through Dec 31, 2030);
 * a passport carries a full date.
 */
export function finDeVigencia(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  const full = fechaIso(s);
  if (full) return full;
  const years = s.match(/\b(19|20)\d{2}\b/g);
  return years ? `${years[years.length - 1]}-12-31` : null;
}

/**
 * A dated document this close to its expiry is flagged while the expediente is still
 * open: review and signing take about two weeks.
 */
export const DIAS_POR_VENCER = 15;

/** The date when a document with this issue date stops being accepted (issue date + N months). */
export function venceEl(fechaEmision: string, meses: number): string {
  return restarMeses(fechaEmision, -meses);
}
