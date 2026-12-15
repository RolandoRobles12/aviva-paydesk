import { describe, expect, it } from "vitest";
import { necesitaInterpretar, numeroDe, responder, type ContextoBot, type PasoBot } from "../src/bandeja/botMenu";

const ctx: ContextoBot = {
  nombre: "Paloma",
  enlace: "https://paydesk/expediente/abc",
  tienePersona: true,
  pendientes: [
    { slotId: "ine__0", nombre: "INE (Paloma)" },
    { slotId: "estado_cuenta", nombre: "Estado de cuenta" },
  ],
  estado: "📋 Tu expediente está en captura.",
};
const menu: PasoBot = { paso: "menu" };
const foto = { fileId: "f1", nombre: "foto.jpg", tipo: "imagen" as const };

describe("asistente de expedientes: menú", () => {
  it("entiende números escritos de varias formas", () => {
    expect(numeroDe("1")).toBe(1);
    expect(numeroDe(" 2. ")).toBe(2);
    expect(numeroDe("opción 3")).toBe(3);
    expect(numeroDe("tengo 2 dudas")).toBeNull();
  });
  it("saluda con el menú la primera vez", () => {
    const r = responder(menu, { texto: "Buenas tardes", archivos: [] }, ctx, true);
    expect(r.textos.join("\n")).toMatch(/Hola Paloma/);
    expect(r.siguiente).toEqual(menu);
  });
  it("da el estado y el enlace con textos fijos", () => {
    expect(responder(menu, { texto: "1", archivos: [] }, ctx).textos[0]).toBe(ctx.estado);
    expect(responder(menu, { texto: "3", archivos: [] }, ctx).textos[0]).toContain(ctx.enlace);
  });
  it("pasa con una persona y pide pausar", () => {
    expect(responder(menu, { texto: "4", archivos: [] }, ctx).accion).toEqual({ tipo: "pausar" });
  });
});

describe("asistente de expedientes: documentos", () => {
  it("elige documento, junta las páginas y guarda con 1", () => {
    let r = responder(menu, { texto: "2", archivos: [] }, ctx);
    expect(r.siguiente.paso).toBe("elegir_documento");
    r = responder(r.siguiente, { texto: "2", archivos: [] }, ctx);
    expect(r.siguiente).toMatchObject({ paso: "esperando_archivo", documento: { slotId: "estado_cuenta" } });
    r = responder(r.siguiente, { texto: "", archivos: [foto] }, ctx);
    r = responder(r.siguiente, { texto: "", archivos: [{ ...foto, fileId: "f2" }] }, ctx);
    expect(r.textos[0]).toMatch(/Recibí 2 archivos/);
    r = responder(r.siguiente, { texto: "1", archivos: [] }, ctx);
    expect(r.accion).toEqual({ tipo: "subir", documento: ctx.pendientes[1], archivos: [foto, { ...foto, fileId: "f2" }] });
    expect(r.siguiente).toEqual(menu);
  });
  it("si manda una foto sin decir qué es, pregunta qué documento es y la conserva", () => {
    const r = responder(menu, { texto: "", archivos: [foto] }, ctx);
    expect(r.siguiente).toMatchObject({ paso: "elegir_documento", archivos: [foto] });
    const r2 = responder(r.siguiente, { texto: "1", archivos: [] }, ctx);
    expect(r2.siguiente).toMatchObject({ paso: "esperando_archivo", documento: { slotId: "ine__0" }, archivos: [foto] });
  });
  it("no guarda audios", () => {
    const paso: PasoBot = { paso: "esperando_archivo", documento: ctx.pendientes[0], archivos: [] };
    const r = responder(paso, { texto: "", archivos: [{ fileId: "a", nombre: "nota.ogg", tipo: "audio" }] }, ctx);
    expect(r.textos[0]).toMatch(/Solo puedo guardar fotos/);
    expect(r.siguiente).toEqual(paso);
  });
  it("sin tipo de persona manda al formulario", () => {
    const r = responder(menu, { texto: "2", archivos: [] }, { ...ctx, tienePersona: false });
    expect(r.textos[0]).toContain(ctx.enlace);
    expect(r.siguiente).toEqual(menu);
  });
});

describe("asistente de expedientes: lo que entiende Claude", () => {
  it("solo se le pregunta con texto libre fuera de la espera de archivos", () => {
    expect(necesitaInterpretar(menu, "ya les mando el estado de cuenta")).toBe(true);
    expect(necesitaInterpretar(menu, "2")).toBe(false);
    expect(necesitaInterpretar(menu, "menú")).toBe(false);
    expect(necesitaInterpretar({ paso: "esperando_archivo", documento: ctx.pendientes[0], archivos: [] }, "ahí va")).toBe(false);
  });
  it("una intención clara cuenta como su opción del menú", () => {
    const r = responder(menu, { texto: "¿cómo va mi trámite?", archivos: [], intencion: { tipo: "estado", documentoSlotId: null } }, ctx);
    expect(r.textos[0]).toBe(ctx.estado);
  });
  it("si dijo qué documento es, va directo a ese documento con lo que mandó", () => {
    const r = responder(
      menu,
      { texto: "aquí va el estado de cuenta", archivos: [foto], intencion: { tipo: "documento", documentoSlotId: "estado_cuenta" } },
      ctx,
    );
    expect(r.siguiente).toMatchObject({ paso: "esperando_archivo", documento: { slotId: "estado_cuenta" }, archivos: [foto] });
  });
  it("ignora un documento que no está pendiente", () => {
    const r = responder(menu, { texto: "les mando el acta", archivos: [], intencion: { tipo: "documento", documentoSlotId: "acta" } }, ctx);
    expect(r.siguiente.paso).toBe("elegir_documento");
  });
  it("si no entiende, muestra el menú", () => {
    const r = responder(menu, { texto: "asdf qwer", archivos: [], intencion: { tipo: "otro", documentoSlotId: null } }, ctx);
    expect(r.textos.join("\n")).toMatch(/No entendí/);
  });
});
