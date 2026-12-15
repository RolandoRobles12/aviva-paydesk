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
  return corto.length <= 2 ? iguales === corto.length : iguales >= Math.ceil(corto.length * 0.75);
}
