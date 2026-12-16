import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOGO } from "../../src/kyc/catalogo/defaultCatalog";
import { clavesDeAviso, hayAvisoNuevo, lineaVencimiento, vencimientosHasta } from "../../src/kyc/expedientes/vigencias";
import type { DocumentoSubido } from "../../src/kyc/expedientes/types";

const defs = new Map(DEFAULT_CATALOGO.documentos.map((d) => [d.id, d]));
const doc = (documentoId: string, extraido: Record<string, unknown>, extra: Partial<DocumentoSubido> = {}) =>
  ({ slotId: documentoId, documentoId, estado: "leido", checks: [], ocr: { extraido }, ...extra }) as unknown as DocumentoSubido;

describe("vencimientos de documentos", () => {
  const hoy = "2026-12-16";
  const limite = "2026-12-31";

  it("lista lo que vence dentro del aviso, lo ya vencido incluido, del más próximo al más lejano", () => {
    const v = vencimientosHasta(
      [
        doc("opinion_cumplimiento", { fechaEmision: "2026-09-20" }), // vence 2026-12-20
        doc("constancia_fiscal", { fechaEmision: "2026-09-01" }), // venció 2026-12-01
        doc("comprobante_domicilio", { fechaEmision: "2026-11-30" }), // vence 2027-02-28: fuera
        doc("ine_titular", { vigenciaHasta: "2026" }, { personaNombre: "Ana" }), // 2026-12-31
      ],
      defs,
      limite,
    );
    expect(v.map((x) => [x.documentoId, x.venceEl])).toEqual([
      ["constancia_fiscal", "2026-12-01"],
      ["opinion_cumplimiento", "2026-12-20"],
      ["ine_titular", "2026-12-31"],
    ]);
    expect(v[2].documento).toContain("(Ana)");
    expect(lineaVencimiento(v[0], hoy, (f) => f)).toMatch(/: venció el 2026-12-01$/);
    expect(lineaVencimiento(v[1], hoy, (f) => f)).toMatch(/: vence el 2026-12-20$/);
  });

  it("no cuenta un documento rechazado ni uno sin fecha", () => {
    const v = vencimientosHasta(
      [
        doc("opinion_cumplimiento", { fechaEmision: "2026-09-01" }, { estado: "rechazado" }),
        doc("constancia_fiscal", { fechaEmision: null }),
      ],
      defs,
      limite,
    );
    expect(v).toEqual([]);
  });

  it("avisa una vez al entrar al plazo y otra si de verdad vence", () => {
    const v = vencimientosHasta([doc("opinion_cumplimiento", { fechaEmision: "2026-09-20" })], defs, limite);
    const antes = clavesDeAviso(v, hoy);
    expect(hayAvisoNuevo(antes, undefined)).toBe(true);
    expect(hayAvisoNuevo(antes, antes)).toBe(false);
    const despues = clavesDeAviso(v, "2026-12-21");
    expect(hayAvisoNuevo(despues, antes)).toBe(true);
    // The store replaced it with a fresh one: nothing left to say.
    expect(hayAvisoNuevo([], despues)).toBe(false);
  });
});
