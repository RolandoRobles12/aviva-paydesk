import { describe, expect, it } from "vitest";
import { normalizarTelefono, partirNombre } from "../../src/kyc/expedientes/contacto";
import { nombreTienda, tiendaParaConcesionario } from "../../src/kyc/expedientes/folio";

describe("teléfono del contacto (WhatsApp)", () => {
  it("guarda los números de México en formato internacional", () => {
    expect(normalizarTelefono("55 1234 5678")).toBe("+525512345678");
    expect(normalizarTelefono("(55) 1234-5678")).toBe("+525512345678");
    expect(normalizarTelefono("+52 55 1234 5678")).toBe("+525512345678");
    expect(normalizarTelefono("52 1 55 1234 5678")).toBe("+525512345678");
  });
  it("acepta otro país solo con + y su lada", () => {
    expect(normalizarTelefono("+1 415 555 0100")).toBe("+14155550100");
    expect(normalizarTelefono("1 415 555 0100")).toBeNull();
  });
  it("rechaza lo que no es un teléfono", () => {
    expect(normalizarTelefono("")).toBeNull();
    expect(normalizarTelefono("12345")).toBeNull();
    expect(normalizarTelefono(undefined)).toBeNull();
  });
  it("parte el nombre para el contacto de HubSpot", () => {
    expect(partirNombre("Juan Pérez López")).toEqual({ nombre: "Juan", apellidos: "Pérez López" });
    expect(partirNombre("  Ana ")).toEqual({ nombre: "Ana", apellidos: "" });
  });
});

describe("tienda sin nombre todavía", () => {
  const nuevo = { numeroTienda: null, nombreTienda: "", contacto: { nombre: "Juan Pérez" } };
  it("en el panel se nombra por su contacto hasta que el concesionario escribe el nombre", () => {
    expect(nombreTienda(nuevo)).toBe("Tienda de Juan Pérez");
    expect(nombreTienda({ ...nuevo, contacto: null })).toBe("Tienda sin nombre");
    expect(nombreTienda({ ...nuevo, nombreTienda: "Tequila" })).toBe("Tequila");
  });
  it("en los correos al concesionario es «tu tienda»", () => {
    expect(tiendaParaConcesionario(nuevo)).toBe("tu tienda");
    expect(tiendaParaConcesionario({ ...nuevo, numeroTienda: "0046", nombreTienda: "Tequila" })).toBe("0046 Tequila");
  });
});
