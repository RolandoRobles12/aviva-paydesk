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

describe("nombres impresos por el banco", () => {
  it("acepta la razón social pegada, abreviada y cortada como la imprime el banco", () => {
    const razon = "CORPORATIVO COMERCIAL DE CEMENTOS Y DERIVADOS TEOTIHUACAN";
    expect(nombresCoinciden("CORPCOMERCIALDECEMENTOSYDERIVADOSTEOTIHUACANSDERLD", razon, true)).toBe(true);
    expect(nombresCoinciden("CORP COMERCIAL DE CEMENTOS Y DERIV TEOTIHUACAN SA", "Corporativo Comercial de Cementos y Derivados Teotihuacan, S.A. de C.V.", true)).toBe(true);
    expect(nombresCoinciden("MATS Y FERRET HNOS GARCIA RIVERA SADECV", "Materiales y Ferretería Hermanos García Rivera, S.A. de C.V.", true)).toBe(true);
    // Cut short by the bank after most of the name.
    expect(nombresCoinciden("CORPCOMERCIALDECEMENTOSYDERIVADOSTEOT", razon, true)).toBe(true);
  });
  it("no confunde empresas distintas", () => {
    const razon = "CORPORATIVO COMERCIAL DE CEMENTOS Y DERIVADOS TEOTIHUACAN";
    expect(nombresCoinciden("CORPCOMERCIALDECEMENTOSYDERIVADOSTOLUCASADECV", razon, true)).toBe(false);
    expect(nombresCoinciden("COMERCIAL", "Comercializadora del Norte, S.A. de C.V.", true)).toBe(false);
    expect(nombresCoinciden("CORP", razon, true)).toBe(false);
    expect(nombresCoinciden("CORPCOMERCIALDECEMENTOSYDERIVADOSTEOTIHUACANXYZ", razon, true)).toBe(false);
    // People are not abbreviated.
    expect(nombresCoinciden("MARIAGODINEZ", "María Isabel Godínez Pineda")).toBe(false);
  });
});
