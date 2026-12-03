import { describe, expect, it } from "vitest";
import { actividadDePrueba, esDePrueba } from "../src/concesionario/prueba";

describe("tiendas de prueba", () => {
  const prueba = new Set(["test"]);
  it("una solicitud o un vale de la tienda de prueba no cuenta", () => {
    expect(esDePrueba(prueba, "test")).toBe(true);
    expect(esDePrueba(prueba, "real")).toBe(false);
    expect(esDePrueba(prueba, null)).toBe(false);
  });
  it("el uso de alguien que también está en una tienda real sí cuenta", () => {
    expect(actividadDePrueba(prueba, ["test"])).toBe(true);
    expect(actividadDePrueba(prueba, ["test", "real"])).toBe(false);
    expect(actividadDePrueba(prueba, [])).toBe(false);
  });
});
