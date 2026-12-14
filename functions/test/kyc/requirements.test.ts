import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/kyc/lib/db", () => ({ db: {} }));
import { DEFAULT_CATALOGO } from "../../src/kyc/catalogo/defaultCatalog";
import { preguntasFaltantes, slotsAplicables } from "../../src/kyc/catalogo/requirements";
import { validarCatalogo } from "../../src/kyc/catalogo/catalog";

const ids = (xs: { slotId: string }[]) => xs.map((x) => x.slotId).sort();

describe("requirements", () => {
  it("persona moral: one ID per representative and per owner with 25 % or more", () => {
    const r = {
      representantes: [{ nombre: "Mónica Heath Garza" }, { nombre: "Gerardo Arizpe Cárdenas" }],
      propietarios_reales: [
        { nombre: "A", porcentaje: 60 },
        { nombre: "B", porcentaje: 30 },
        { nombre: "C", porcentaje: 10 },
      ],
    };
    const slots = slotsAplicables(DEFAULT_CATALOGO, "PM", r);
    expect(ids(slots)).toContain("ine_representante__0");
    expect(ids(slots)).toContain("ine_representante__1");
    expect(ids(slots)).toContain("ine_propietario__0");
    expect(ids(slots)).toContain("ine_propietario__1");
    expect(ids(slots)).not.toContain("ine_propietario__2");
    expect(ids(slots)).not.toContain("ine_titular");
    expect(slots.find((s) => s.slotId === "poder_representante")?.aplicabilidad).toBe("opcional");
  });

  it("persona física without representative: no representative documents", () => {
    const slots = slotsAplicables(DEFAULT_CATALOGO, "PF", { tiene_representante: false });
    expect(ids(slots)).toContain("ine_titular");
    expect(ids(slots)).not.toContain("poder_representante");
    expect(preguntasFaltantes(DEFAULT_CATALOGO, "PF", { tiene_representante: false })).not.toContain(
      "Representantes legales que firmarán",
    );
  });

  it("persona física with representative: power of attorney is required", () => {
    const slots = slotsAplicables(DEFAULT_CATALOGO, "PF", {
      tiene_representante: true,
      representantes: [{ nombre: "X" }],
    });
    expect(slots.find((s) => s.slotId === "poder_representante")?.aplicabilidad).toBe("obligatorio");
    expect(
      preguntasFaltantes(DEFAULT_CATALOGO, "PF", {
        tiene_representante: true,
        representantes: [{ nombre: "X" }],
      }),
    ).toContain("Representantes legales que firmarán 1: Correo");
  });

  it("the default catalog validates, and built-in items cannot be deleted", () => {
    expect(validarCatalogo(DEFAULT_CATALOGO).ok).toBe(true);
    const sinRfc = {
      ...DEFAULT_CATALOGO,
      preguntas: DEFAULT_CATALOGO.preguntas.filter((p) => p.id !== "rfc"),
    };
    const res = validarCatalogo(sinRfc);
    expect(res.ok).toBe(false);
  });

  it("accepts a new custom document", () => {
    const cat = {
      ...DEFAULT_CATALOGO,
      documentos: [
        ...DEFAULT_CATALOGO.documentos,
        {
          id: "foto_fachada",
          seccion: "tienda",
          nombre: "Foto de la fachada",
          ocr: "generico" as const,
          aplica: { PF: "opcional" as const, PFAE: "opcional" as const, PM: "obligatorio" as const },
          orden: 9,
          activo: true,
        },
      ],
    };
    expect(validarCatalogo(cat).ok).toBe(true);
    expect(ids(slotsAplicables(cat, "PM", {}))).toContain("foto_fachada");
  });
});
