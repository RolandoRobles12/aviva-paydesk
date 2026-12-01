import { describe, expect, it } from "vitest";
import { accesosDeCorreo, oobCodeDeLiga } from "../src/concesionario/userSync";

describe("oobCodeDeLiga", () => {
  it("saca el código de la liga que genera Firebase", () => {
    const liga =
      "https://paydesk.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=ABC-123_x&apiKey=k&lang=es";
    expect(oobCodeDeLiga(liga)).toBe("ABC-123_x");
  });

  it("null si la liga no trae código o no es una URL", () => {
    expect(oobCodeDeLiga("https://ejemplo.com/__/auth/action?mode=resetPassword")).toBeNull();
    expect(oobCodeDeLiga("no es una liga")).toBeNull();
  });
});

describe("accesosDeCorreo", () => {
  const tiendas = [
    { concesionarioId: "t1", usuarios: ["ana@tienda.com"], vendedores: [] },
    { concesionarioId: "t2", usuarios: ["Ana@Tienda.com ", "beto@tienda.com"] },
    { concesionarioId: "t3", vendedores: ["ana@tienda.com"] },
    { concesionarioId: "t4" },
  ];

  it("reparte las tiendas entre acceso completo y asesor, sin importar mayúsculas", () => {
    expect(accesosDeCorreo("ANA@tienda.com", tiendas)).toEqual({
      concesionarioIds: ["t1", "t2"],
      vendedorIds: ["t3"],
    });
  });

  it("listas vacías para un correo que no está en ninguna tienda", () => {
    expect(accesosDeCorreo("nadie@tienda.com", tiendas)).toEqual({
      concesionarioIds: [],
      vendedorIds: [],
    });
  });
});
