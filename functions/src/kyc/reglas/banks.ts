import { fold } from "../lib/text";

/**
 * Bank of a CLABE: its first 3 digits are the institution's code in the SPEI catalog
 * (Banxico). The list covers the banks a store is likely to use; a code that is not
 * here only produces a warning ("could not identify the bank"), never an error.
 * Names are matched loosely ("BBVA" = "BBVA México" = "BBVA Bancomer").
 */
export const BANCOS_CLABE: Record<string, { nombre: string; alias: string[] }> = {
  "002": { nombre: "Banamex", alias: ["banamex", "citibanamex", "banco nacional de mexico"] },
  "006": { nombre: "Bancomext", alias: ["bancomext"] },
  "009": { nombre: "Banobras", alias: ["banobras"] },
  "012": { nombre: "BBVA México", alias: ["bbva", "bancomer"] },
  "014": { nombre: "Santander", alias: ["santander"] },
  "019": { nombre: "Banjército", alias: ["banjercito"] },
  "021": { nombre: "HSBC", alias: ["hsbc"] },
  "030": { nombre: "BanBajío", alias: ["bajio", "banbajio", "banco del bajio"] },
  "036": { nombre: "Inbursa", alias: ["inbursa"] },
  "042": { nombre: "Mifel", alias: ["mifel"] },
  "044": { nombre: "Scotiabank", alias: ["scotiabank", "scotia"] },
  "058": { nombre: "Banregio", alias: ["banregio"] },
  "059": { nombre: "Invex", alias: ["invex"] },
  "060": { nombre: "Bansi", alias: ["bansi"] },
  "062": { nombre: "Afirme", alias: ["afirme"] },
  "072": { nombre: "Banorte", alias: ["banorte"] },
  "106": { nombre: "Bank of America", alias: ["bank of america"] },
  "113": { nombre: "Ve por Más", alias: ["ve por mas", "bx+"] },
  "127": { nombre: "Banco Azteca", alias: ["azteca"] },
  "128": { nombre: "Autofin", alias: ["autofin"] },
  "130": { nombre: "Compartamos", alias: ["compartamos"] },
  "132": { nombre: "Multiva", alias: ["multiva"] },
  "133": { nombre: "Actinver", alias: ["actinver"] },
  "135": { nombre: "Nafin", alias: ["nafin", "nacional financiera"] },
  "136": { nombre: "Intercam", alias: ["intercam"] },
  "137": { nombre: "BanCoppel", alias: ["bancoppel", "coppel"] },
  "140": { nombre: "Consubanco", alias: ["consubanco"] },
  "143": { nombre: "CIBanco", alias: ["cibanco"] },
  "145": { nombre: "Banco Base", alias: ["base", "bbase"] },
  "147": { nombre: "Bankaool", alias: ["bankaool"] },
  "152": { nombre: "Bancrea", alias: ["bancrea"] },
  "156": { nombre: "Sabadell", alias: ["sabadell"] },
  "166": { nombre: "Banco del Bienestar", alias: ["bienestar", "bansefi"] },
  "638": { nombre: "Nu México", alias: ["nu", "nu mexico", "nubank"] },
  "646": { nombre: "STP", alias: ["stp", "sistema de transferencias y pagos"] },
  "699": { nombre: "Fondeadora", alias: ["fondeadora"] },
  "722": { nombre: "Mercado Pago", alias: ["mercado pago", "mercadopago"] },
  "728": { nombre: "Spin by OXXO", alias: ["spin", "oxxo"] },
};

export function bancoDeClabe(clabe: string): { codigo: string; nombre: string | null } {
  const codigo = clabe.slice(0, 3);
  return { codigo, nombre: BANCOS_CLABE[codigo]?.nombre ?? null };
}

/** Whether a bank name someone wrote (or the OCR read) is the bank of this CLABE code. */
export function bancoCoincide(codigo: string, nombreEscrito: string): boolean {
  const banco = BANCOS_CLABE[codigo];
  if (!banco) return true; // unknown code: cannot compare
  const f = ` ${fold(nombreEscrito).replace(/[^a-z0-9+]+/g, " ")} `;
  return banco.alias.some((a) => f.includes(` ${a} `));
}
