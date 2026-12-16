import { describe, expect, it } from "vitest";
import { avisoVigente, textoAviso } from "../../src/kyc/whatsapp";

describe("avisos de expedientes por WhatsApp", () => {
  it("cada aviso lleva el nombre y la liga", () => {
    const t = textoAviso("observaciones", "Ana", "https://x.test/f/abc");
    expect(t).toMatch(/^Hola Ana,/);
    expect(t).toContain("https://x.test/f/abc");
    expect(textoAviso("recordatorio", "", "https://x.test/f/abc")).toMatch(/^Hola,/);
    expect(textoAviso("firmado", "Ana", "")).not.toContain("http");
  });

  it("un aviso en espera solo sale si sigue aplicando al expediente y no es viejo", () => {
    const ahora = Date.UTC(2026, 11, 15);
    const dia = 864e5;
    expect(avisoVigente("observaciones", { estado: "observado" }, ahora - dia, ahora)).toBe(true);
    // La tienda ya corrigió y Legal está revisando: el aviso de observaciones ya no aplica.
    expect(avisoVigente("observaciones", { estado: "en_revision" }, ahora - dia, ahora)).toBe(false);
    expect(avisoVigente("recordatorio", { estado: "en_captura" }, ahora - 16 * dia, ahora)).toBe(false);
    expect(avisoVigente("por_vencer", { estado: "firmado" }, ahora - dia, ahora)).toBe(false);
    // A document that lapses before signing: only while the store can still upload.
    expect(avisoVigente("vence_antes_de_firmar", { estado: "observado" }, ahora - dia, ahora)).toBe(true);
    expect(avisoVigente("vence_antes_de_firmar", { estado: "en_revision" }, ahora - dia, ahora)).toBe(false);
    expect(textoAviso("vence_antes_de_firmar", "Ana", "https://x.test/f/abc")).toContain("https://x.test/f/abc");
  });
});
