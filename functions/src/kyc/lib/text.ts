/** Small text helpers shared by every module (the one home for them). */

export const text = (v: unknown): string => (typeof v === "string" ? v : "");
export const trimmed = (v: unknown, max = 2000): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
export const stripAccents = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Lower case, no accents, single spaces: for comparing names and labels. */
export const fold = (v: unknown): string =>
  stripAccents(String(v ?? ""))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
export const normalizeEmail = (v: unknown): string => (typeof v === "string" ? v.trim().toLowerCase() : "");
export const pareceCorreo = (v: unknown): boolean =>
  typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
/** Upper case, no spaces or dashes: RFC, CURP. */
export const compactUpper = (v: unknown): string =>
  String(v ?? "")
    .toUpperCase()
    .replace(/[\s-]/g, "");
export const soloDigitos = (v: unknown): string => String(v ?? "").replace(/\D/g, "");

/** A string safe to use as a file name in Storage and Drive. */
export function nombreArchivoSeguro(name: string, max = 120): string {
  const clean = stripAccents(name)
    .replace(/[^\w.\- ()]+/g, "_")
    .replace(/_+/g, "_")
    .trim();
  return clean.slice(-max) || "archivo";
}

/** "A", "A y B", "A, B y C". */
export function listaEnEspanol(items: string[]): string {
  const xs = items.map((s) => s.trim()).filter(Boolean);
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`;
}
