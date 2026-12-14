// Mexico City time: the calendar Legal and the stores work with. The one place that writes the zone.
export const MEXICO_TZ = "America/Mexico_City";

/** The calendar date in Mexico City, as YYYY-MM-DD (en-CA formats that way). */
export function mexicoDateIso(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: MEXICO_TZ }).format(date);
}

const MESES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

/** "2026-10-08" → "8 de octubre de 2026". Returns the input when it is not an ISO date. */
export function fechaLarga(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return iso ?? "";
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}`;
}

/** "2026-10-08" → "08/10/2026". */
export function fechaCorta(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? "");
}
