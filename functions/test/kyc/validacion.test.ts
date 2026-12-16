import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/kyc/lib/db", () => ({ db: {}, configRef: () => ({ get: async () => ({ exists: false }) }) }));
import { validacion } from "../../src/kyc/expedientes/evaluate";
import { aviso, error, ok } from "../../src/kyc/reglas/types";

describe("valido", () => {
  const limpio = { expChecks: [ok("rfc_valido", "RFC válido.")], docs: [], faltanPreguntas: [], faltanDocumentos: [] };

  it("es válido sin faltantes ni errores, aunque haya avisos para Legal", () => {
    const r = validacion({
      ...limpio,
      docs: [{ nombre: "Acta constitutiva", doc: { estado: "leido", checks: [aviso("objeto_social", "Revisar objeto social")] } }],
    });
    expect(r).toEqual({ valido: true, motivos: [] });
  });

  it("dice por qué no es válido", () => {
    const r = validacion({
      expChecks: [error("clabe", "La CLABE no es válida.")],
      docs: [
        { nombre: "Opinión de cumplimiento del SAT", doc: { estado: "leido", checks: [error("opinion_positiva", "La opinión salió negativa.")] } },
        { nombre: "Acta constitutiva", doc: { estado: "lectura_manual", checks: [] } },
        // Legal approved it: its errors no longer count.
        { nombre: "Poder", doc: { estado: "aprobado", checks: [error("x", "No cuenta")] } },
      ],
      faltanPreguntas: ["Giro"],
      faltanDocumentos: ["Organigrama", "INE (Ana)"],
    });
    expect(r.valido).toBe(false);
    expect(r.motivos).toEqual([
      "Faltan 2 documento(s) obligatorio(s): Organigrama, INE (Ana).",
      "Faltan 1 dato(s) por capturar: Giro.",
      "La CLABE no es válida.",
      "Opinión de cumplimiento del SAT: La opinión salió negativa.",
      "Acta constitutiva: no se pudo leer en automático; Legal debe revisarlo.",
    ]);
  });
});
