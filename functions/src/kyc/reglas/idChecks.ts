/**
 * Checks for the identifiers captured or read from documents (CURP, RFC, CLABE). They do
 * not depend on the model. Adapted from aviva-recruiting (functions/src/ocr/idChecks.ts).
 */
const CURP_SHAPE = /^[A-Z]{4}[0-9]{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9][0-9]$/;
const CURP_STATES = new Set([
  "AS",
  "BC",
  "BS",
  "CC",
  "CL",
  "CM",
  "CS",
  "CH",
  "DF",
  "DG",
  "GT",
  "GR",
  "HG",
  "JC",
  "MC",
  "MN",
  "MS",
  "NT",
  "NL",
  "OC",
  "PL",
  "QT",
  "QR",
  "SP",
  "SL",
  "SR",
  "TC",
  "TS",
  "TL",
  "VZ",
  "YN",
  "ZS",
  "NE",
]);
const CURP_DICTIONARY = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";

function isValidYyMmDd(yymmdd: string): boolean {
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1) return false;
  return [1900, 2000].some((century) => {
    const date = new Date(Date.UTC(century + yy, mm - 1, dd));
    return date.getUTCMonth() === mm - 1 && date.getUTCDate() === dd;
  });
}

export function curpCheckDigit(first17: string): number {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const value = CURP_DICTIONARY.indexOf(first17[i]);
    if (value < 0) return -1;
    sum += value * (18 - i);
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidCurp(curp: string): boolean {
  if (!CURP_SHAPE.test(curp)) return false;
  if (!isValidYyMmDd(curp.slice(4, 10))) return false;
  if (!CURP_STATES.has(curp.slice(11, 13))) return false;
  return curpCheckDigit(curp.slice(0, 17)) === Number(curp[17]);
}

/** RFC with homoclave: 4 letters (persona física, 13 chars) or 3 (persona moral, 12), a real YYMMDD date, 3 characters. */
export function isValidRfc(rfc: string, tipo?: "PF" | "PM"): boolean {
  const match = /^([A-ZÑ&]{3,4})([0-9]{6})([A-Z0-9]{3})$/.exec(rfc);
  if (!match || !isValidYyMmDd(match[2])) return false;
  if (tipo === "PM") return match[1].length === 3;
  if (tipo === "PF") return match[1].length === 4;
  return true;
}

const CLABE_WEIGHTS = [3, 7, 1];

export function clabeCheckDigit(first17: string): number {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (Number(first17[i]) * CLABE_WEIGHTS[i % 3]) % 10;
  return (10 - (sum % 10)) % 10;
}

export function isValidClabe(clabe: string): boolean {
  return /^[0-9]{18}$/.test(clabe) && clabeCheckDigit(clabe.slice(0, 17)) === Number(clabe[17]);
}
