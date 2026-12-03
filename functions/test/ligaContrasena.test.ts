import { describe, expect, it } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { accesosDeCorreo } from "../src/concesionario/userSync";
import { estadoLiga, tokenConFormato } from "../src/firestore/ligasContrasenaRepository";

describe("liga de contraseña de Paydesk", () => {
  const ahora = Date.parse("2026-12-02T12:00:00Z");
  const liga = (cambios = {}) => ({
    expira: Timestamp.fromMillis(ahora + 3_600_000),
    usadaEn: null,
    reemplazadaEn: null,
    ...cambios,
  });

  it("vale hasta que vence, se usa o la reemplaza una más nueva", () => {
    expect(estadoLiga(liga(), ahora)).toBe("valida");
    expect(estadoLiga(liga({ expira: Timestamp.fromMillis(ahora) }), ahora)).toBe("vencida");
    expect(estadoLiga(liga({ usadaEn: Timestamp.fromMillis(ahora) }), ahora)).toBe("usada");
    expect(estadoLiga(liga({ reemplazadaEn: Timestamp.fromMillis(ahora) }), ahora)).toBe("reemplazada");
  });

  it("solo acepta tokens con el formato que genera Paydesk", () => {
    expect(tokenConFormato("a".repeat(43))).toBe(true);
    expect(tokenConFormato("a".repeat(42))).toBe(false);
    expect(tokenConFormato("a".repeat(42) + "/")).toBe(false);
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
