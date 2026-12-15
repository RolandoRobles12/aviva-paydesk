/**
 * El folio (número) de la tienda. El expediente KYC se integra ANTES de que la
 * tienda exista: el folio lo asigna AOS al dar de alta la tienda y lo comunica a
 * HubSpot, así que un expediente nace sin folio y se le asigna después, desde el
 * panel. Mientras no lo tiene, la tienda se identifica solo por su nombre
 * («Tequila»); con folio, como las tiendas actuales («0046 Tequila»).
 *
 * Sin dependencias de Firebase, para usarlo en las pruebas.
 */

/** «46» → «0046». Vacío o nulo → null (todavía sin folio). */
export function normalizarFolio(valor: string | null | undefined): string | null {
  const v = (valor ?? "").trim();
  return v ? v.padStart(4, "0") : null;
}

/** El folio son solo dígitos (de 1 a 6). */
export const FOLIO_VALIDO = /^\d{1,6}$/;

type ConFolio = { numeroTienda?: string | null; nombreTienda: string };

/** Cómo se nombra la tienda en el panel, los correos y Slack: «0046 Tequila» o, sin folio, «Tequila». */
export const nombreTienda = (exp: ConFolio) =>
  `${exp.numeroTienda ?? ""} ${exp.nombreTienda}`.trim();

/** La carpeta de la tienda en Drive: igual que nombreTienda, sin caracteres que Drive no acepta. */
export const nombreCarpetaTienda = (exp: ConFolio) => nombreTienda(exp).replace(/[\\/]/g, "-");

/** Con qué empiezan los nombres de archivo: el folio («0046 - INE.pdf») o, sin folio, el nombre («Tequila - INE.pdf»). */
export const prefijoArchivo = (exp: ConFolio) => (exp.numeroTienda || exp.nombreTienda).trim();

/** Para comparar nombres de tienda sin folio: sin acentos, mayúsculas, espacios ni «Construrama». */
export const claveNombre = (nombre: string) =>
  nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^construrama\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
