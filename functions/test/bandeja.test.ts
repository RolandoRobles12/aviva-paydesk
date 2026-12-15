import { describe, expect, it } from "vitest";
import {
  adjuntoDe,
  cerrarDesde,
  cierreVentana,
  conFirma,
  estadoDe,
  mensajeDe,
  nombreContacto,
  revisarArchivo,
  textoDe,
  ventanaAbierta,
  vistaPrevia,
  VENTANA_MS,
} from "../src/bandeja/tipos";

const H = 3600 * 1000;

describe("ventana de 24 horas de WhatsApp", () => {
  const ahora = Date.UTC(2026, 11, 15, 12);
  it("abierta durante las 24 h después del último mensaje de la tienda, con 5 min de margen", () => {
    expect(ventanaAbierta(ahora - 1 * H, ahora)).toBe(true);
    expect(ventanaAbierta(ahora - 23.95 * H, ahora)).toBe(false);
    expect(ventanaAbierta(ahora - 23.5 * H, ahora)).toBe(true);
    expect(ventanaAbierta(ahora - 25 * H, ahora)).toBe(false);
  });
  it("cerrada si la tienda nunca escribió", () => {
    expect(ventanaAbierta(null, ahora)).toBe(false);
    expect(cierreVentana(null, ahora)).toBeNull();
  });
  it("dice cuándo se cierra", () => {
    expect(cierreVentana(ahora - H, ahora)).toBe(ahora - H + VENTANA_MS - 5 * 60 * 1000);
  });
});

describe("mensajes de HubSpot", () => {
  it("un mensaje entrante de WhatsApp", () => {
    const m = mensajeDe({
      id: "abc",
      type: "MESSAGE",
      direction: "INCOMING",
      createdAt: "2026-12-15T18:00:00.000Z",
      text: "Hola, ¿ya quedó el crédito?",
      senders: [{ actorId: "V-1", name: "Juan Pérez", deliveryIdentifier: { type: "HS_PHONE_NUMBER", value: "+5213312345678" } }],
      status: { statusType: "RECEIVED" },
    });
    expect(m).toMatchObject({
      id: "abc",
      direccion: "entrante",
      texto: "Hola, ¿ya quedó el crédito?",
      elMs: Date.parse("2026-12-15T18:00:00.000Z"),
      estado: "recibido",
      remitente: "Juan Pérez",
      telefono: "+5213312345678",
      adjuntos: [],
    });
  });
  it("ignora notas internas y cambios de estado", () => {
    expect(mensajeDe({ id: "1", type: "COMMENT", text: "nota" })).toBeNull();
    expect(mensajeDe({ id: "2", type: "THREAD_STATUS_CHANGE" })).toBeNull();
  });
  it("las palomitas de los mensajes que salen", () => {
    expect(estadoDe("SENT", "saliente")).toBe("enviado");
    expect(estadoDe("DELIVERED", "saliente")).toBe("entregado");
    expect(estadoDe("READ", "saliente")).toBe("leido");
    expect(estadoDe("FAILED", "saliente")).toBe("fallido");
    expect(estadoDe(undefined, "saliente")).toBeNull();
  });
  it("texto enriquecido sin HTML", () => {
    expect(textoDe({ richText: "<p>Hola &amp; adiós<br>segunda</p>" })).toBe("Hola & adiós\nsegunda");
    expect(textoDe({ text: "plano", richText: "<b>otro</b>" })).toBe("plano");
  });
  it("adjuntos: foto, nota de voz, archivo y ubicación", () => {
    expect(adjuntoDe({ type: "FILE", fileId: "9", fileUsageType: "IMAGE" })).toMatchObject({ tipo: "imagen", fileId: "9" });
    expect(adjuntoDe({ type: "FILE", fileId: "8", fileUsageType: "VOICE_RECORDING" })).toMatchObject({ tipo: "audio", nombre: "Nota de voz" });
    expect(adjuntoDe({ type: "FILE", fileId: "7", name: "cotizacion.pdf" })).toMatchObject({ tipo: "archivo", nombre: "cotizacion.pdf" });
    expect(adjuntoDe({ type: "LOCATION", latitude: 20.88, longitude: -103.83 })?.url).toBe("https://www.google.com/maps?q=20.88,-103.83");
    expect(adjuntoDe({ type: "QUICK_REPLIES" })).toBeNull();
  });
  it("la vista previa de la lista", () => {
    expect(vistaPrevia({ texto: "  hola\n\nmundo ", adjuntos: [] })).toBe("hola mundo");
    expect(vistaPrevia({ texto: "", adjuntos: [{ tipo: "audio", nombre: "Nota de voz", fileId: "1", url: null }] })).toBe("🎤 Nota de voz");
  });
});

describe("contacto y firma", () => {
  it("nombre del contacto", () => {
    expect(nombreContacto({ firstname: "Ana", lastname: " López " })).toBe("Ana López");
    expect(nombreContacto({ firstname: null, lastname: null })).toBe("");
  });
  it("firma en negritas de WhatsApp, solo si hay nombre", () => {
    expect(conFirma("Hola", "Ana")).toBe("*Ana:*\nHola");
    expect(conFirma("Hola", null)).toBe("Hola");
  });
  it("una foto sin pie lleva solo el nombre", () => {
    expect(conFirma("", "Ana")).toBe("*Ana:*");
    expect(conFirma("", null)).toBe("");
  });
});

describe("archivos que se mandan desde la bandeja", () => {
  const MB = 1024 * 1024;
  it("acepta fotos, videos y documentos con su tipo", () => {
    expect(revisarArchivo("foto.jpg", "image/jpeg", 2 * MB)).toEqual({ ok: true, mime: "image/jpeg", tipo: "imagen" });
    expect(revisarArchivo("video.mp4", "video/mp4", 10 * MB)).toEqual({ ok: true, mime: "video/mp4", tipo: "video" });
    expect(revisarArchivo("convenio.pdf", "application/pdf", 20 * MB)).toEqual({ ok: true, mime: "application/pdf", tipo: "archivo" });
  });
  it("si el navegador no dice el tipo, lo saca de la extensión", () => {
    expect(revisarArchivo("Lista.XLSX", "", MB)).toMatchObject({ ok: true, tipo: "archivo" });
    expect(revisarArchivo("captura.png", "application/octet-stream", MB)).toMatchObject({ ok: true, mime: "image/png", tipo: "imagen" });
  });
  it("respeta los límites de peso de WhatsApp", () => {
    expect(revisarArchivo("foto.jpg", "image/jpeg", 6 * MB)).toMatchObject({ ok: false });
    expect(revisarArchivo("video.mp4", "video/mp4", 17 * MB)).toMatchObject({ ok: false });
    expect(revisarArchivo("acta.pdf", "application/pdf", 26 * MB)).toMatchObject({ ok: false });
    expect(revisarArchivo("vacio.pdf", "application/pdf", 0)).toMatchObject({ ok: false });
  });
  it("no manda audios (van desde HubSpot) ni tipos que WhatsApp no acepta", () => {
    const audio = revisarArchivo("nota.ogg", "audio/ogg", MB);
    expect(audio.ok).toBe(false);
    expect(!audio.ok && audio.error).toMatch(/HubSpot/);
    expect(revisarArchivo("programa.exe", "application/x-msdownload", MB)).toMatchObject({ ok: false });
    expect(revisarArchivo("animacion.gif", "image/gif", MB)).toMatchObject({ ok: false });
  });
});

describe("cerrar conversaciones", () => {
  const ahora = Date.UTC(2026, 11, 15, 18);
  const hora = 3600 * 1000;
  it("no se cierra si la tienda escribió en los últimos 2 días", () => {
    expect(cerrarDesde(ahora - hora, ahora)).toBe(ahora + 47 * hora);
    expect(cerrarDesde(ahora - 47 * hora, ahora)).toBe(ahora + hora);
  });
  it("se cierra pasados 2 días sin mensajes de la tienda, o si nunca escribió", () => {
    expect(cerrarDesde(ahora - 48 * hora, ahora)).toBeNull();
    expect(cerrarDesde(ahora - 5 * 24 * hora, ahora)).toBeNull();
    expect(cerrarDesde(null, ahora)).toBeNull();
  });
});
