import { describe, expect, it } from "vitest";
import { antiguedad, finDeVigencia, restarMeses, venceEl } from "../../src/kyc/reglas/dates";

describe("dates", () => {
  it("subtracts calendar months, clamping the day", () => {
    expect(restarMeses("2026-11-24", 3)).toBe("2026-08-24");
    expect(restarMeses("2026-05-31", 3)).toBe("2026-02-28");
    expect(venceEl("2026-08-31", 3)).toBe("2026-11-30");
  });
  it("accepts documents issued on or after the cutoff", () => {
    expect(antiguedad("2026-08-24", 3, "2026-11-24").estado).toBe("vigente");
    expect(antiguedad("2026-08-23", 3, "2026-11-24").estado).toBe("vencido");
    expect(antiguedad(null, 3, "2026-11-24").estado).toBe("sin_fecha");
    expect(antiguedad("2027-01-01", 3, "2026-11-24").estado).toBe("futura");
  });
  it("reads INE validity years and passport dates", () => {
    expect(finDeVigencia("2030")).toBe("2030-12-31");
    expect(finDeVigencia("2020 - 2030")).toBe("2030-12-31");
    expect(finDeVigencia("2031-04-15")).toBe("2031-04-15");
    expect(finDeVigencia("sin dato")).toBeNull();
  });
});
