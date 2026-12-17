import { stripAccents } from "../lib/text";

/**
 * Fuzzy comparison of Mexican names and company names. Adapted from aviva-recruiting
 * (functions/src/ocr/nameMatch.ts): token sets, accents and filler words ignored, one
 * typo per long token tolerated. For companies, the legal form (S.A. de C.V., …) is
 * dropped so "CORRUGADOS DEL CENTRO, S.A. DE C.V." = "Corrugados del Centro SA de CV".
 */
const RELLENO = new Set(["de", "del", "la", "las", "los", "y", "e"]);
const FORMAS_SOCIEDAD =
  /\b(s\s*a\s*p\s*i|s\s*a\s*b|s\s*a|s\s*de\s*r\s*l|s\s*r\s*l|s\s*c|a\s*c|s\s*a\s*s|de\s*c\s*v|c\s*v|sofom|e\s*n\s*r|sapi|sab|srl)\b/g;

function tokens(name: string, empresa: boolean): string[] {
  let s = stripAccents(name.toLowerCase()).replace(/[.,]/g, " ");
  if (empresa) s = s.replace(FORMAS_SOCIEDAD, " ");
  return s
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !RELLENO.has(w));
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] =
        a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
  return dp[m][n];
}

function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  return Math.max(a.length, b.length) >= 4 && levenshtein(a, b) <= 1;
}

/** Both names have something to compare. */
export function comparables(
  a: string | null | undefined,
  b: string | null | undefined,
  empresa = false,
): boolean {
  return !!a && !!b && tokens(a, empresa).length > 0 && tokens(b, empresa).length > 0;
}

/**
 * Whether two names are the same person or company: every token of the shorter one is
 * in the longer one (2 tokens or fewer), or at least 75 % of them.
 */
export function nombresCoinciden(a: string, b: string, empresa = false): boolean {
  const ta = tokens(a, empresa);
  const tb = tokens(b, empresa);
  if (!ta.length || !tb.length) return true;
  const [corto, largo] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const iguales = corto.filter((t) => largo.some((u) => tokensMatch(t, u))).length;
  if (corto.length <= 2 ? iguales === corto.length : iguales >= Math.ceil(corto.length * 0.75)) return true;
  return empresa && (abreviadoCoincide(a, b) || abreviadoCoincide(b, a));
}

/** Common abbreviations in bank statements that are not just the start of the word. */
const ABREVIATURAS: Record<string, string[]> = {
  compania: ["cia"],
  hermanos: ["hnos", "hno"],
  nacional: ["nal"],
  internacional: ["intl"],
  grupo: ["gpo"],
  materiales: ["mats"],
  servicios: ["servs"],
};
/** Legal forms written together, as a bank prints them ("SDERLDECV"), possibly cut short. */
const FORMAS_COMPACTAS = ["sderldecv", "sadecv", "sapidecv", "sabdecv", "sasdecv", "srldecv", "scderl", "sapi", "sab", "sas", "sc", "ac", "decv"];
const compacto = (s: string) => stripAccents(s.toLowerCase()).replace(/[^a-z0-9ñ]/g, "");

/**
 * Banks print the account holder without spaces, abbreviated and cut to a few dozen
 * characters: "CORPCOMERCIALDECEMENTOSYDERIVADOSTEOTIHUACANSDERLD" is "Corporativo
 * Comercial de Cementos y Derivados Teotihuacan, S. de R.L. de C.V.". `impreso` matches
 * `nombre` when it reads as its words in order, each whole or abbreviated (its first 3+
 * letters, or a usual abbreviation), filler words optional, followed by nothing but the
 * legal form (or cut short). At least 60 % of the name's letters must be there.
 */
export function abreviadoCoincide(impreso: string, nombre: string): boolean {
  const texto = compacto(impreso);
  const palabras = stripAccents(nombre.toLowerCase())
    .replace(FORMAS_SOCIEDAD, " ")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (texto.length < 6 || palabras.length < 2) return false;
  const total = palabras.filter((w) => !RELLENO.has(w)).reduce((n, w) => n + w.length, 0);
  const memo = new Map<string, number>();
  /** Best number of the name's letters matched from word i at position j, or -1. */
  const mejor = (i: number, j: number): number => {
    const clave = `${i}:${j}`;
    const visto = memo.get(clave);
    if (visto !== undefined) return visto;
    let res = -1;
    if (j === texto.length) {
      // Cut short: fine once most of the name is in.
      res = 0;
    } else if (i === palabras.length) {
      const resto = texto.slice(j);
      res = FORMAS_COMPACTAS.some((f) => f.startsWith(resto)) ? 0 : -1;
    } else {
      const w = palabras[i];
      const opciones: Array<[string, number]> = [[w, RELLENO.has(w) ? 0 : w.length]];
      if (!RELLENO.has(w) && w.length >= 5) for (let k = w.length - 1; k >= 3; k--) opciones.push([w.slice(0, k), k]);
      for (const a of ABREVIATURAS[w] ?? []) opciones.push([a, Math.ceil(w.length / 2)]);
      for (const [o, puntos] of opciones) {
        if (texto.startsWith(o, j)) {
          const r = mejor(i + 1, j + o.length);
          if (r >= 0) res = Math.max(res, r + puntos);
        }
      }
      if (RELLENO.has(w)) res = Math.max(res, mejor(i + 1, j));
    }
    memo.set(clave, res);
    return res;
  };
  const r = mejor(0, 0);
  return r >= 0 && r >= total * 0.6;
}
