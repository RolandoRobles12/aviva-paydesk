import { describe, expect, it } from "vitest";
import { nivelEspera, ordenarParaTienda, resumenUrgencia, textoEspera } from "../src/lib/urgencia";
import type { PayDeskDeal } from "../src/types/deal";

const deal = (cambios: Partial<PayDeskDeal> = {}): PayDeskDeal =>
  ({
    dealId: "1",
    concesionarioId: "t1",
    fechaSolicitud: "2026-05-01T12:00:00",
    estatusKyc: "2026-05-02T00:00:00Z",
    montoAprobado: 10_000,
    cotizacionEstatus: "pendiente",
    comprobanteEntregaEstatus: "pendiente",
    creditoLiberadoFecha: null,
    disposicionCreditoFecha: null,
    comprobanteFechaEntrega: null,
    desembolsoFecha: null,
    ...cambios,
  }) as PayDeskDeal;

const rollout = { t1: "2026-01-01" };
const vendida = (dealId: string, fecha: string, monto: number) =>
  deal({ dealId, cotizacionEstatus: "completado", creditoLiberadoFecha: fecha, disposicionPaydeskFecha: fecha, montoAprobado: monto });

describe("urgencia en el portal de la tienda", () => {
  const ahora = new Date("2026-05-20T12:00:00");
  const deals = [
    deal({ dealId: "cot", montoAprobado: 20_000 }),
    vendida("a", "2026-05-18", 15_000),
    vendida("b", "2026-05-10", 30_000),
    // Con cotización y sin venta: no debe nada, no suma.
    deal({ dealId: "sin-venta", cotizacionEstatus: "completado", creditoLiberadoFecha: "2026-05-05" }),
    // Cancelada y desembolsada: tampoco.
    deal({ dealId: "cancelada", cancelado: true }),
    { ...vendida("pagada", "2026-05-02", 99_000), desembolsoFecha: "2026-05-15" },
  ];

  it("suma lo detenido por documento y cuadra con el conteo de “Te toca a ti”", () => {
    const r = resumenUrgencia(deals, rollout, ahora);
    expect(r.total).toBe(3);
    expect(r.comprobante).toEqual({ clientes: 2, monto: 45_000 });
    expect(r.cotizacion).toEqual({ clientes: 1, monto: 20_000 });
    expect(r.masAntigua).toBe(19); // la cotización, desde la solicitud
  });

  it("en “Te toca a ti” sale primero el que más lleva esperando", () => {
    const pendientes = deals.slice(0, 3);
    expect(ordenarParaTienda(pendientes, null, "requieren-accion", rollout).map((d) => d.dealId)).toEqual([
      "cot",
      "b",
      "a",
    ]);
    // Con un orden elegido, o fuera de ese filtro, manda el orden de la tabla.
    expect(ordenarParaTienda(pendientes, null, "todas", rollout).map((d) => d.dealId)[0]).toBe("cot");
  });

  it("ámbar a los 3 días, rojo a los 7", () => {
    expect(nivelEspera(2)).toBe("normal");
    expect(nivelEspera(3)).toBe("atencion");
    expect(nivelEspera(7)).toBe("atrasada");
    expect(textoEspera(0)).toBe("desde hoy");
    expect(textoEspera(12)).toBe("hace 12 días");
  });
});
