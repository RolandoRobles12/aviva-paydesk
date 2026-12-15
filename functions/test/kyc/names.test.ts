import { describe, expect, it } from "vitest";
import { nombresCoinciden } from "../../src/kyc/reglas/names";

describe("nombresCoinciden", () => {
  it("ignores accents, order, filler words and one typo", () => {
    expect(nombresCoinciden("María Isabel Godínez Pineda", "GODINEZ PINEDA MARIA ISABEL")).toBe(true);
    expect(nombresCoinciden("Juan Negrete López", "JUAN NEGRETTE LOPEZ")).toBe(true);
    expect(nombresCoinciden("Mónica Heath Garza", "Gerardo Arizpe Cárdenas")).toBe(false);
  });
  it("drops the legal form of companies", () => {
    expect(
      nombresCoinciden("CORRUGADOS DEL CENTRO, S.A. DE C.V.", "Corrugados del Centro SA de CV", true),
    ).toBe(true);
    expect(
      nombresCoinciden(
        "Corporativo Comercial de Cementos y Derivados Teotihuacan, S. de R.L. de C.V.",
        "CORPORATIVO COMERCIAL DE CEMENTOS Y DERIVADOS TEOTIHUACAN",
        true,
      ),
    ).toBe(true);
    expect(nombresCoinciden("Corrugados del Centro SA de CV", "Materiales del Norte SA de CV", true)).toBe(
      false,
    );
  });
});
