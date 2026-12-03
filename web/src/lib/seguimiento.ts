import type { PayDeskDeal } from "../types/deal";
import { enRevision, scopeOf, type RolloutMap } from "./dealScope";

/**
 * En qué está detenida una solicitud, visto desde Aviva: lo que permite dar
 * seguimiento puntual en /admin/solicitudes y en el Inicio del panel.
 *
 * Cada solicitud cae en a lo más un pendiente, el primero que la frena en
 * el orden del crédito:
 *
 * - `cotizacion` — la tienda no ha subido la cotización.
 * - `codigo` — el crédito ya se liberó y el cliente tiene su vale, pero la
 *   tienda no ha validado el código en caja (la venta no se ha confirmado).
 * - `comprobante` — falta el comprobante de entrega y la venta ya se hizo:
 *   la tienda validó el código, o el deal está en la etapa de HubSpot que
 *   espera el comprobante (`ETAPAS_ESPERANDO_COMPROBANTE`). La etapa cuenta
 *   aunque la solicitud sea anterior al arranque de su tienda: si HubSpot
 *   dice que se espera el comprobante, se espera.
 * - `desembolso` — el comprobante ya está verificado y falta desembolsar.
 *
 * Lo que espera a Aviva por otra vía (KYC, liberar el crédito, un documento
 * en revisión) no es un pendiente aquí: la revisión tiene su propia bandeja.
 * Una solicitud anterior al arranque de su tienda nunca tiene pendientes de
 * tienda: se cerró fuera de Paydesk (ver `scopeOf`).
 */
export type Pendiente = "cotizacion" | "codigo" | "comprobante" | "desembolso";

export const PENDIENTES: Array<{
  id: Pendiente;
  label: string;
  /** Para la línea bajo el cliente en la tabla. */
  corto: string;
  ayuda: string;
}> = [
  {
    id: "codigo",
    label: "Esperando validar código",
    corto: "Sin validar código",
    ayuda: "El crédito ya se liberó, pero la tienda no ha validado el código del cliente en caja.",
  },
  {
    id: "comprobante",
    label: "Esperando comprobante",
    corto: "Sin comprobante",
    ayuda:
      "La tienda ya validó el código o la solicitud está en la etapa de HubSpot que espera el comprobante, y todavía no hay comprobante de entrega.",
  },
  {
    id: "desembolso",
    label: "Listas para desembolso",
    corto: "Por desembolsar",
    ayuda: "El comprobante de entrega ya está verificado y falta desembolsar.",
  },
  {
    id: "cotizacion",
    label: "Esperando cotización",
    corto: "Sin cotización",
    ayuda: "La tienda no ha subido la cotización.",
  },
];

/**
 * Etapas de HubSpot (id interno de `dealstage`) en las que Aviva espera el
 * comprobante de entrega, se haya validado o no el código en Paydesk.
 */
export const ETAPAS_ESPERANDO_COMPROBANTE = ["1341580184"];

export function ventaConfirmada(deal: PayDeskDeal): string | null {
  return deal.disposicionPaydeskFecha || deal.disposicionCreditoFecha || null;
}

function enEtapaDeComprobante(deal: PayDeskDeal): boolean {
  return Boolean(deal.dealstage && ETAPAS_ESPERANDO_COMPROBANTE.includes(deal.dealstage));
}

export function pendienteDe(deal: PayDeskDeal, rolloutPorTienda: RolloutMap): Pendiente | null {
  if (deal.cancelado || deal.desembolsoFecha) return null;
  if (deal.comprobanteEntregaEstatus === "completado") return "desembolso";
  const activa = scopeOf(deal, rolloutPorTienda) === "activa";
  if (enEtapaDeComprobante(deal) || (activa && ventaConfirmada(deal))) {
    return enRevision(deal.comprobanteRevision) ? null : "comprobante";
  }
  if (!activa) return null;
  if (deal.creditoLiberadoFecha) return "codigo";
  if (deal.cotizacionEstatus === "pendiente" && !enRevision(deal.cotizacionRevision)) {
    return "cotizacion";
  }
  return null;
}

/** Desde cuándo espera: la fecha en que se cumplió el paso anterior. */
export function esperandoDesde(deal: PayDeskDeal, pendiente: Pendiente): string | null {
  switch (pendiente) {
    case "cotizacion":
      return deal.fechaSolicitud;
    case "codigo":
      return deal.creditoLiberadoFecha;
    case "comprobante":
      // Sin fecha propia de la etapa de HubSpot, la de disposición es lo más
      // cercano; y si tampoco hay, desde que se liberó el crédito.
      return ventaConfirmada(deal) || deal.disposicionHubspotFecha || deal.creditoLiberadoFecha;
    case "desembolso":
      return deal.comprobanteFechaEntrega;
  }
}

const DIA_MS = 86_400_000;

/** Días completos desde una fecha (AAAA-MM-DD o ISO). Null si no hay fecha. */
export function diasDesde(iso: string | null, ahora: Date = new Date()): number | null {
  if (!iso) return null;
  // Una fecha sola es de calendario: a mediodía local, para no mover el día.
  const t = Date.parse(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((ahora.getTime() - t) / DIA_MS));
}

export interface ResumenPendiente {
  total: number;
  /** Días que lleva la que más ha esperado. */
  masAntigua: number | null;
}

export function resumenPendientes(
  deals: PayDeskDeal[],
  rolloutPorTienda: RolloutMap,
  ahora: Date = new Date(),
): Record<Pendiente, ResumenPendiente> {
  const r = Object.fromEntries(
    PENDIENTES.map((p) => [p.id, { total: 0, masAntigua: null }]),
  ) as Record<Pendiente, ResumenPendiente>;
  for (const d of deals) {
    const p = pendienteDe(d, rolloutPorTienda);
    if (!p) continue;
    r[p].total += 1;
    const dias = diasDesde(esperandoDesde(d, p), ahora);
    if (dias !== null && (r[p].masAntigua === null || dias > r[p].masAntigua!)) {
      r[p].masAntigua = dias;
    }
  }
  return r;
}

/** Más antiguas primero; las que no tienen fecha, al final. */
export function ordenarPorEspera(
  deals: PayDeskDeal[],
  pendiente: Pendiente,
): PayDeskDeal[] {
  return [...deals].sort((a, b) => {
    const fa = esperandoDesde(a, pendiente);
    const fb = esperandoDesde(b, pendiente);
    if (!fa) return fb ? 1 : 0;
    if (!fb) return -1;
    return fa < fb ? -1 : fa > fb ? 1 : 0;
  });
}

/** A partir de cuántos días una espera se marca como atrasada. */
export const DIAS_ATRASO = 7;

export function textoDias(dias: number): string {
  if (dias === 0) return "hoy";
  return dias === 1 ? "1 día" : `${dias} días`;
}
