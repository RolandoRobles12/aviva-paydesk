import { describe, expect, it } from "vitest";
import { construirMensaje } from "../../src/notificaciones/notificar";

describe("avisos de Slack de KYC", () => {
  it("el expediente enviado trae semáforo y botón al expediente, no a un archivo", () => {
    const m = construirMensaje(
      {
        evento: "kyc_expediente_enviado",
        expedienteId: "exp1",
        tienda: "0487 Piedras Negras",
        semaforo: "amarillo",
        errores: 0,
        avisos: 2,
        comentario: "Gracias",
      },
      null,
      "https://pay.example.com/admin/revision",
    );
    expect(m.texto).toContain("0487 Piedras Negras");
    const json = JSON.stringify(m.blocks);
    expect(json).toContain("https://pay.example.com/admin/expedientes/exp1");
    expect(json).toContain("2 aviso(s)");
  });
  it("la firma no completada dice el motivo", () => {
    const m = construirMensaje(
      {
        evento: "kyc_firma_no_completada",
        expedienteId: "e",
        tienda: "T",
        motivo: "Un firmante rechazó el convenio",
      },
      null,
      "https://p/admin/revision",
    );
    expect(JSON.stringify(m.blocks)).toContain("Un firmante rechazó el convenio");
  });
});
