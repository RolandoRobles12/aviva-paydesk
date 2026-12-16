import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/kyc/lib/db", () => ({
  db: {},
  configRef: () => ({ get: async () => ({ exists: false }) }),
}));
process.env.PAYDESK_BASE_URL = "https://kyc.example.com";
import { armarMime } from "../../src/correo/plantillas";
import { renderEmail } from "../../src/kyc/correos/layout";
import { invitacion, venceAntesDeFirmar } from "../../src/kyc/correos/templates";
import { urlFormulario } from "../../src/kyc/correos/notify";

describe("correos KYC", () => {
  it("escapa los valores y rechaza enlaces inseguros", () => {
    const { html, text } = renderEmail({
      subject: "S",
      preheader: "p",
      title: "<b>x</b>",
      intro: "Hola & bienvenidos",
      cta: { label: "Abrir", url: "https://kyc.example.com/expediente/abc", action: "abrir" },
    });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(text).toContain("https://kyc.example.com/expediente/abc");
    expect(() =>
      renderEmail({
        subject: "S",
        preheader: "p",
        title: "t",
        intro: "i",
        cta: { label: "x", url: "javascript:alert(1)", action: "x" },
      }),
    ).toThrow();
  });

  it("la invitación lleva el enlace del formulario y el nombre de la tienda", async () => {
    const correo = await invitacion({
      nombre: "Mónica",
      tienda: "0487 Piedras Negras",
      url: urlFormulario("a".repeat(64)),
      venceEl: "14 de enero de 2027",
    });
    expect(correo.asunto).toBe("Aviva | Arma el expediente de 0487 Piedras Negras");
    expect(correo.texto).toContain(`https://kyc.example.com/expediente/${"a".repeat(64)}`);
  });

  it("documentos que vencen antes de la firma: la lista y, si son del SAT, dónde están los pasos", async () => {
    const v = { nombre: "Ana", tienda: "0487 Piedras Negras", url: urlFormulario("b".repeat(64)), documentos: ["Opinión de cumplimiento del SAT: vence el 20 dic 2026"] };
    const sat = await venceAntesDeFirmar({ ...v, delSat: true });
    expect(sat.asunto).toBe("Aviva | Un documento de 0487 Piedras Negras está por vencer");
    expect(sat.texto).toContain("vence el 20 dic 2026");
    expect(sat.texto).toContain("En el formulario están los pasos");
    expect((await venceAntesDeFirmar({ ...v, delSat: false })).texto).not.toContain("En el formulario están los pasos");
  });

  it("un correo con adjunto va como multipart/mixed y sin adjunto sigue igual que antes", () => {
    const base = { asunto: "Convenio firmado", texto: "x", html: "<p>x</p>" };
    expect(armarMime("a@b.com", "c@d.com", base)).toContain("multipart/alternative");
    expect(armarMime("a@b.com", "c@d.com", base)).not.toContain("multipart/mixed");
    const mime = armarMime("a@b.com", "c@d.com", {
      ...base,
      adjuntos: [
        { nombre: "Convenio Aviva - 0487.pdf", tipo: "application/pdf", contenido: Buffer.from("%PDF-1.4") },
      ],
    });
    expect(mime).toContain("multipart/mixed");
    expect(mime).toContain('filename="Convenio Aviva - 0487.pdf"');
    expect(mime).toContain(Buffer.from("%PDF-1.4").toString("base64"));
  });
});
