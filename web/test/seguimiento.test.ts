import { describe, expect, it } from "vitest";
import {
  diasDesde,
  esperandoDesde,
  ordenarPorEspera,
  pendienteDe,
  resumenPendientes,
} from "../src/lib/seguimiento";
import type { PayDeskDeal } from "../src/types/deal";

const deal = (cambios: Partial<PayDeskDeal> = {}): PayDeskDeal =>
  ({
    dealId: "1",
    concesionarioId: "t1",
    fechaSolicitud: "2026-05-01T00:00:00Z",
    estatusKyc: "2026-05-02T00:00:00Z",
    cotizacionEstatus: "pendiente",
    comprobanteEntregaEstatus: "pendiente",
    creditoLiberadoFecha: null,
    disposicionCreditoFecha: null,
    comprobanteFechaEntrega: null,
    desembolsoFecha: null,
    ...cambios,
  }) as PayDeskDeal;

const rollout = { t1: "2026-01-01" };
const conCotizacion = { cotizacionEstatus: "completado" as const };

describe("pendientes de seguimiento", () => {
  it("sigue el orden del crédito: cotización, código, comprobante, desembolso", () => {
    expect(pendienteDe(deal(), rollout)).toBe("cotizacion");
    expect(
      pendienteDe(deal({ ...conCotizacion, creditoLiberadoFecha: "2026-05-05" }), rollout),
    ).toBe("codigo");
    expect(
      pendienteDe(
        deal({ ...conCotizacion, creditoLiberadoFecha: "2026-05-05", disposicionPaydeskFecha: "2026-05-06" }),
        rollout,
      ),
    ).toBe("comprobante");
    expect(
      pendienteDe(
        deal({
          ...conCotizacion,
          creditoLiberadoFecha: "2026-05-05",
          disposicionCreditoFecha: "2026-05-06",
          comprobanteEntregaEstatus: "completado",
        }),
        rollout,
      ),
    ).toBe("desembolso");
  });

  it("la etapa de HubSpot que espera el comprobante cuenta aunque no se haya validado el código", () => {
    const enEtapa = {
      ...conCotizacion,
      creditoLiberadoFecha: "2026-05-05",
      disposicionHubspotFecha: "2026-05-07",
      dealstage: "1341580184",
    };
    expect(pendienteDe(deal(enEtapa), rollout)).toBe("comprobante");
    expect(esperandoDesde(deal(enEtapa), "comprobante")).toBe("2026-05-07");
    // También si es anterior al arranque de su tienda.
    expect(pendienteDe(deal({ ...enEtapa, fechaSolicitud: "2025-12-01T00:00:00Z" }), rollout)).toBe(
      "comprobante",
    );
    // Con el comprobante en revisión espera a Aviva; ya verificado, al desembolso.
    expect(
      pendienteDe(
        deal({
          ...enEtapa,
          comprobanteRevision: { estado: "pendiente", fileName: "a", capturado: {}, subidoEn: "x" },
        }),
        rollout,
      ),
    ).toBeNull();
    expect(pendienteDe(deal({ ...enEtapa, comprobanteEntregaEstatus: "completado" }), rollout)).toBe(
      "desembolso",
    );
    // Otra etapa, sin código validado: sigue esperando el código.
    expect(pendienteDe(deal({ ...enEtapa, dealstage: "999" }), rollout)).toBe("codigo");
  });

  it("sin pendiente: desembolsada, cancelada, o esperando a Aviva", () => {
    expect(pendienteDe(deal({ desembolsoFecha: "2026-05-10" }), rollout)).toBeNull();
    expect(pendienteDe(deal({ cancelado: true }), rollout)).toBeNull();
    // Cotización en revisión: espera a Aviva, no a la tienda.
    expect(
      pendienteDe(
        deal({
          cotizacionRevision: { estado: "pendiente", fileName: "a", capturado: {}, subidoEn: "x" },
        }),
        rollout,
      ),
    ).toBeNull();
    // Cotización lista, crédito sin liberar.
    expect(pendienteDe(deal(conCotizacion), rollout)).toBeNull();
  });

  it("una solicitud anterior al arranque no le pide nada a la tienda, pero sí avisa del desembolso", () => {
    const vieja = { fechaSolicitud: "2025-12-01T00:00:00Z" };
    expect(pendienteDe(deal({ ...vieja, creditoLiberadoFecha: "2025-12-05" }), rollout)).toBeNull();
    expect(
      pendienteDe(deal({ ...vieja, comprobanteEntregaEstatus: "completado" }), rollout),
    ).toBe("desembolso");
  });

  it("cuenta y ordena por lo que lleva esperando", () => {
    const ahora = new Date("2026-05-20T12:00:00");
    const a = deal({ dealId: "a", ...conCotizacion, creditoLiberadoFecha: "2026-05-15" });
    const b = deal({ dealId: "b", ...conCotizacion, creditoLiberadoFecha: "2026-05-02" });
    const r = resumenPendientes([a, b, deal({ dealId: "c" })], rollout, ahora);
    expect(r.codigo).toEqual({ total: 2, masAntigua: 18 });
    expect(r.cotizacion.total).toBe(1);
    expect(r.desembolso).toEqual({ total: 0, masAntigua: null });
    expect(ordenarPorEspera([a, b], "codigo").map((d) => d.dealId)).toEqual(["b", "a"]);
  });

  it("los días no se mueven por la zona horaria", () => {
    expect(diasDesde("2026-05-19", new Date("2026-05-20T08:00:00"))).toBe(0);
    expect(diasDesde("2026-05-18", new Date("2026-05-20T13:00:00"))).toBe(2);
    expect(diasDesde(null)).toBeNull();
  });
});
