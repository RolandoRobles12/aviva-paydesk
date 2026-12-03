import { describe, expect, it } from "vitest";
import { randomBytes } from "crypto";
import { armarMime, correoContrasena } from "../src/correo/plantillas";
import { cifrar, descifrar } from "../src/firestore/correoRepository";
import { explicarErrorGoogle, GoogleError } from "../src/correo/google";

const url = "https://aviva-paydesk.web.app/restablecer?liga=abc";

describe("correo de contraseña", () => {
  it("a quien no tiene contraseña le llega como invitación, con la tienda", () => {
    const c = correoContrasena({ email: "caja@t.mx", url, horas: 24, tieneContrasena: false, tienda: "Construrama <TEQ>" });
    expect(c.asunto).toContain("crea tu contraseña");
    expect(c.texto).toContain("para Construrama <TEQ>");
    expect(c.html).toContain("Construrama &lt;TEQ&gt;");
    expect(c.texto).toContain("vence en 24 horas");
    expect(c.html).toContain(url);
  });

  it("a quien ya tenía contraseña le llega como restablecer", () => {
    const c = correoContrasena({ email: "caja@t.mx", url, horas: 24, tieneContrasena: true });
    expect(c.asunto).toContain("Restablece");
    expect(c.texto).toContain("Si no lo pediste tú");
  });

  it("el MIME lleva el asunto con acentos codificado y no acepta saltos de línea en las direcciones", () => {
    const c = correoContrasena({ email: "a@b.mx", url, horas: 24, tieneContrasena: false });
    const mime = armarMime("paydesk@aviva.mx", "a@b.mx", c);
    expect(mime).toContain("From: Aviva Paydesk <paydesk@aviva.mx>");
    expect(mime).toMatch(/Subject: =\?UTF-8\?B\?/);
    const asunto = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(mime)![1];
    expect(Buffer.from(asunto, "base64").toString("utf8")).toBe(c.asunto);
    expect(() => armarMime("x@y.mx", "a@b.mx\r\nBcc: z@z.mx", c)).toThrow();
  });
});

describe("permiso de Google guardado", () => {
  it("se cifra y solo se lee con la misma llave", () => {
    const key = randomBytes(32);
    const guardado = cifrar("1//refresh-token", key);
    expect(guardado).not.toContain("refresh");
    expect(descifrar(guardado, key)).toBe("1//refresh-token");
    expect(() => descifrar(guardado, randomBytes(32))).toThrow();
  });

  it("explica los errores de Google", () => {
    expect(explicarErrorGoogle(new GoogleError("invalid_grant"))).toContain("Vuelve a conectarla");
    expect(explicarErrorGoogle(new GoogleError("accessNotConfigured"))).toContain("API de Gmail");
  });
});
