import { describe, expect, it } from "vitest";
import {
  claveNombre,
  FOLIO_VALIDO,
  nombreCarpetaTienda,
  nombreTienda,
  normalizarFolio,
  prefijoArchivo,
} from "../../src/kyc/expedientes/folio";

describe("folio de la tienda", () => {
  it("se rellena a 4 dígitos, y vacío queda sin folio", () => {
    expect(normalizarFolio("46")).toBe("0046");
    expect(normalizarFolio(" 1203 ")).toBe("1203");
    expect(normalizarFolio("")).toBeNull();
    expect(normalizarFolio("  ")).toBeNull();
    expect(normalizarFolio(null)).toBeNull();
    expect(normalizarFolio(undefined)).toBeNull();
  });

  it("solo acepta dígitos", () => {
    expect(FOLIO_VALIDO.test("0046")).toBe(true);
    expect(FOLIO_VALIDO.test("46a")).toBe(false);
    expect(FOLIO_VALIDO.test("#0046")).toBe(false);
  });

  it("sin folio, la tienda, su carpeta y sus archivos llevan solo el nombre", () => {
    const sinFolio = { numeroTienda: null, nombreTienda: "Tequila" };
    expect(nombreTienda(sinFolio)).toBe("Tequila");
    expect(nombreCarpetaTienda(sinFolio)).toBe("Tequila");
    expect(prefijoArchivo(sinFolio)).toBe("Tequila");
  });

  it("con folio, como las tiendas actuales", () => {
    const conFolio = { numeroTienda: "0046", nombreTienda: "Tequila" };
    expect(nombreTienda(conFolio)).toBe("0046 Tequila");
    expect(nombreCarpetaTienda(conFolio)).toBe("0046 Tequila");
    expect(prefijoArchivo(conFolio)).toBe("0046");
  });

  it("la carpeta de Drive no lleva diagonales", () => {
    expect(nombreCarpetaTienda({ numeroTienda: null, nombreTienda: "Centro/Norte" })).toBe("Centro-Norte");
  });

  it("los nombres se comparan sin acentos, mayúsculas ni «Construrama»", () => {
    expect(claveNombre("Construrama  Tequila")).toBe(claveNombre("tequila"));
    expect(claveNombre("Atotonilco el Alto")).toBe(claveNombre("ATOTONILCO EL ALTO"));
    expect(claveNombre("San José")).toBe(claveNombre("San Jose"));
    expect(claveNombre("Tequila Centro")).not.toBe(claveNombre("Tequila"));
  });
});
