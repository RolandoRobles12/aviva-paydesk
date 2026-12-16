import { describe, expect, it, vi } from "vitest";
vi.mock("../src/kyc/lib/db", () => ({ db: {}, configRef: () => ({ get: async () => ({ exists: false }) }) }));
import { Timestamp } from "firebase-admin/firestore";
import { textoPlazos } from "../src/bandeja/bot";

describe("plazos que conoce el asistente", () => {
  const tokenVenceEl = Timestamp.fromDate(new Date("2027-01-15T18:00:00Z"));
  it("la fecha límite del enlace mientras la tienda captura, y lo que vence antes de firmar", () => {
    const t = textoPlazos({
      estado: "en_captura",
      tokenVenceEl,
      vencimientos: [{ slotId: "opinion_cumplimiento", documento: "Opinión de cumplimiento del SAT", venceEl: "2027-01-10" }],
    });
    expect(t).toContain("15 de enero de 2027");
    expect(t).toContain("Opinión de cumplimiento del SAT: vence el 10 de enero de 2027");
  });
  it("en revisión ya no hay fecha límite para la tienda", () => {
    expect(textoPlazos({ estado: "en_revision", tokenVenceEl, vencimientos: [] })).toBe("");
  });
});
