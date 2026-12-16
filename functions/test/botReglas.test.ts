import { describe, expect, it } from "vitest";
import {
  archivosVigentes,
  MAX_ARCHIVOS_DOCUMENTO,
  revisarSalida,
  textoTurno,
  VIGENCIA_ARCHIVO_MS,
  type ArchivoRecibido,
  type ContextoBot,
} from "../src/bandeja/botReglas";

const ctx: ContextoBot = {
  nombre: "Paloma",
  tienda: "T-12 Materiales Paloma",
  tipoPersona: "Persona física",
  enlace: "https://paydesk.aviva/expediente/abc",
  estado: "Estado: en captura.",
  pendientes: [
    { slotId: "ine__0", nombre: "INE (Paloma)", descripcion: "INE por ambos lados.", obligatorio: true },
    { slotId: "estado_cuenta", nombre: "Estado de cuenta", obligatorio: true },
  ],
};
const foto = (id: string, recibidoMs = 1_000): ArchivoRecibido => ({ fileId: id, nombre: `${id}.jpg`, tipo: "imagen", recibidoMs });

describe("asistente de expedientes: revisar lo que contesta Claude", () => {
  it("pone el enlace del expediente en [ENLACE]", () => {
    const d = revisarSalida({ respuesta: "Aquí está tu enlace: [ENLACE]", guardar: [], pasar_a_persona: false }, ctx, []);
    expect(d.texto).toBe(`Aquí está tu enlace: ${ctx.enlace}`);
  });

  it("quita cualquier otra liga, pero deja el enlace del expediente", () => {
    const d = revisarSalida(
      { respuesta: `Entra a https://otro-sitio.com/x o a www.falso.mx, o a ${ctx.enlace}.`, guardar: [], pasar_a_persona: false },
      ctx,
      [],
    );
    expect(d.texto).not.toMatch(/otro-sitio|falso/);
    expect(d.texto).toContain(ctx.enlace);
  });

  it("guarda solo documentos y archivos que existen, cada archivo una vez", () => {
    const archivos = [foto("a"), foto("b"), { fileId: "v", nombre: "nota.ogg", tipo: "audio" as const, recibidoMs: 1 }];
    const d = revisarSalida(
      {
        respuesta: "Recibido, lo guardo.",
        guardar: [
          { documento: 1, archivos: [1, 2, 2, 9] },
          { documento: 1, archivos: [1] }, // mismo documento otra vez
          { documento: 2, archivos: [2, 3] }, // el 2 ya se usó y el 3 es un audio
          { documento: 7, archivos: [1] }, // no existe
        ],
        pasar_a_persona: false,
      },
      ctx,
      archivos,
    );
    expect(d.guardar).toHaveLength(1);
    expect(d.guardar[0].documento.slotId).toBe("ine__0");
    expect(d.guardar[0].archivos.map((a) => a.fileId)).toEqual(["a", "b"]);
  });

  it("no junta más archivos de los permitidos en un documento", () => {
    const archivos = Array.from({ length: MAX_ARCHIVOS_DOCUMENTO + 2 }, (_, i) => foto(`f${i}`));
    const d = revisarSalida(
      { respuesta: "", guardar: [{ documento: 2, archivos: archivos.map((_, i) => i + 1) }], pasar_a_persona: false },
      ctx,
      archivos,
    );
    expect(d.guardar[0].archivos).toHaveLength(MAX_ARCHIVOS_DOCUMENTO);
  });

  it("sin documentos pendientes no guarda nada", () => {
    const d = revisarSalida(
      { respuesta: "Listo", guardar: [{ documento: 1, archivos: [1] }], pasar_a_persona: true },
      { ...ctx, pendientes: [] },
      [foto("a")],
    );
    expect(d.guardar).toEqual([]);
    expect(d.pasarAPersona).toBe(true);
  });
});

describe("asistente de expedientes: archivos sin guardar", () => {
  it("se quedan solo fotos y PDF recientes, sin repetir", () => {
    const ahora = 10 * VIGENCIA_ARCHIVO_MS;
    const viejo = foto("viejo", ahora - VIGENCIA_ARCHIVO_MS - 1);
    const r = archivosVigentes(
      [viejo, foto("a", ahora - 1000)],
      [foto("a", ahora), foto("b", ahora), { fileId: "v", nombre: "", tipo: "audio", recibidoMs: ahora }],
      ahora,
    );
    expect(r.map((a) => a.fileId)).toEqual(["a", "b"]);
  });
});

describe("asistente de expedientes: lo que ve Claude", () => {
  it("numera documentos y archivos, marca los mensajes nuevos y no lleva el enlace", () => {
    const t = textoTurno(
      ctx,
      [
        { elMs: 1, de: "aviva", texto: "Tu expediente ya está abierto.", nuevo: false },
        { elMs: 2, de: "concesionario", texto: "¿Qué documentos me faltan?", nuevo: true },
      ],
      [foto("a"), foto("b")],
      [true, false],
      true,
    );
    expect(t).toContain("1. INE (Paloma) — INE por ambos lados.");
    expect(t).toContain("2. Estado de cuenta");
    expect(t).toMatch(/2\. foto «b\.jpg».*no se pudo adjuntar/);
    expect(t).toMatch(/» \[[^\]]+\] Concesionario: ¿Qué documentos me faltan\?/);
    expect(t).toContain("PRIMER MENSAJE: sí");
    expect(t).not.toContain(ctx.enlace);
  });
});
