import { describe, expect, it } from "vitest";
import { clabeCheckDigit, isValidClabe, isValidCurp, isValidRfc } from "../../src/kyc/reglas/idChecks";
import { bancoCoincide, bancoDeClabe } from "../../src/kyc/reglas/banks";

describe("CLABE", () => {
  it("validates the check digit", () => {
    // BBVA CLABE from the Piedras Negras agreement.
    expect(isValidClabe("012068001479933313")).toBe(true);
    expect(isValidClabe("012068001479933314")).toBe(false);
    expect(isValidClabe("01206800147993331")).toBe(false);
    expect(clabeCheckDigit("01206800147993331")).toBe(3);
  });
  it("identifies the bank by its code", () => {
    expect(bancoDeClabe("012068001479933313")).toEqual({ codigo: "012", nombre: "BBVA México" });
    expect(bancoDeClabe("999000000000000000").nombre).toBeNull();
    expect(bancoCoincide("012", "BBVA")).toBe(true);
    expect(bancoCoincide("012", "Bancomer")).toBe(true);
    expect(bancoCoincide("012", "BBVA México, S.A.")).toBe(true);
    expect(bancoCoincide("012", "Banorte")).toBe(false);
    expect(bancoCoincide("999", "Lo que sea")).toBe(true);
  });
});

describe("RFC", () => {
  it("distinguishes persona moral and física", () => {
    expect(isValidRfc("CCE810101GX4", "PM")).toBe(true);
    expect(isValidRfc("CCE810101GX4", "PF")).toBe(false);
    expect(isValidRfc("GOPM850101AB1", "PF")).toBe(true);
    expect(isValidRfc("CCE811301GX4")).toBe(false); // month 13
  });
});

describe("CURP", () => {
  it("checks shape, date, state and digit", () => {
    expect(isValidCurp("BADD110313HCMLNS06")).toBe(true);
    expect(isValidCurp("BADD110313HCMLNS07")).toBe(false);
    expect(isValidCurp("BADD111313HCMLNS06")).toBe(false);
  });
});
