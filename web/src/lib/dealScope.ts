import type { PayDeskDeal } from "../types/deal";
import type { EtapaConfig } from "../types/admin";

/**
 * Each store's rollout cutoff, keyed by concesionarioId. A user can see
 * deals from more than one store (see ConcesionarioLayout.tsx — deals from
 * every store the signed-in user has access to are shown in one combined
 * list), and different stores can have gone live on different dates, so
 * "the" cutoff is only ever meaningful per deal, resolved via its own
 * concesionarioId.
 */
export type RolloutMap = Record<string, string | null>;

/**
 * Lo mínimo de un deal para saber en qué etapa va. Es lo que recibe un
 * vendedor externo (ver functions/src/vendedor/proyeccion.ts), así que el
 * avance y la etapa actual se calculan igual para él que para la tienda.
 */
export type DealEtapas = Pick<
  PayDeskDeal,
  | "fechaSolicitud"
  | "estatusKyc"
  | "cotizacionEstatus"
  | "creditoLiberadoFecha"
  | "disposicionCreditoFecha"
  | "comprobanteEntregaEstatus"
  | "desembolsoFecha"
  | "etapasExtra"
>;

function cutoffFor(deal: PayDeskDeal, rolloutPorTienda: RolloutMap): string | null {
  return rolloutPorTienda[deal.concesionarioId ?? ""] ?? null;
}

/**
 * Where a solicitud sits relative to Paydesk's rollout, and therefore
 * whether the store is on the hook for anything.
 *
 * - `historica` — approved before this store's cutoff. Its sale already
 *   closed outside Paydesk, so there is no cotización or comprobante left
 *   to upload. Shown for visibility, never counted as pending, never
 *   nagged about. Uploading is still *allowed*, just not asked for.
 * - `activa` — approved on or after the cutoff. This is the store's real
 *   worklist.
 *
 * With no cutoff set yet (`null`) everything reads as historical. That's
 * the safe default while the rollout date is still undecided: a store
 * never gets chased for paperwork that doesn't exist, and the number
 * stops being alarming the day the real date is set.
 */
export type DealScope = "activa" | "historica";

export function scopeOf(deal: PayDeskDeal, rolloutPorTienda: RolloutMap): DealScope {
  const rolloutDesde = cutoffFor(deal, rolloutPorTienda);
  if (!rolloutDesde) return "historica";
  // Approved-date unknown: treat as live rather than silently hiding a
  // deal the store may well owe work on.
  if (!deal.fechaSolicitud) return "activa";
  return deal.fechaSolicitud.slice(0, 10) >= rolloutDesde ? "activa" : "historica";
}

/**
 * Desembolso is the terminal stage — the money already moved. Once that's
 * true the deal is done, full stop, regardless of whether every
 * intermediate stage-entered property along the way happens to be
 * populated: those can be missing for reasons that have nothing to do
 * with whether the deal actually finished (a legacy-pipeline deal whose
 * stage ids don't match the current dictionary, a step HubSpot recorded
 * differently). Trusting the terminal state over the intermediate trail
 * is what a store actually needs — a loan flagged "3/7, cotización
 * pendiente" when the money already disbursed reads as broken, not as
 * "some data is missing."
 */
function desembolsada(deal: DealEtapas): boolean {
  return Boolean(deal.desembolsoFecha);
}

/** Un documento que espera a Aviva (pendiente, o aprobándose en este momento). */
export function enRevision(revision: PayDeskDeal["cotizacionRevision"]): boolean {
  return revision?.estado === "pendiente" || revision?.estado === "aprobando";
}

/**
 * Etapas de HubSpot (id interno de `dealstage`) en las que Aviva espera el
 * comprobante de entrega: la venta ya ocurrió aunque no se haya validado el
 * código en Paydesk.
 */
export const ETAPAS_ESPERANDO_COMPROBANTE = ["1341580184"];

/**
 * La venta ya se hizo: la tienda validó el código, la disposición llegó de
 * HubSpot (según el origen configurado), o el deal está en la etapa que
 * espera el comprobante. Antes de eso no hay entrega que comprobar.
 */
export function ventaHecha(deal: PayDeskDeal): boolean {
  return Boolean(
    deal.disposicionPaydeskFecha ||
      deal.disposicionCreditoFecha ||
      (deal.dealstage && ETAPAS_ESPERANDO_COMPROBANTE.includes(deal.dealstage)),
  );
}

/**
 * El documento que la tienda debe ahora, o null.
 *
 * - La cotización, desde que el crédito se aprueba.
 * - El comprobante de entrega, **solo después de la venta** (`ventaHecha`).
 *   Antes se pedía desde el principio, y "Te toca a ti" se llenaba de
 *   clientes que ni siquiera habían comprado: algo que la tienda no podía
 *   hacer, y que le enseñaba a ignorar la lista. Subirlo antes sigue
 *   permitido; solo no se le reclama.
 *
 * Un documento en revisión espera a Aviva, no a la tienda. Lo desembolsado
 * y lo anterior al arranque de la tienda no deben nada.
 */
export function documentoQueFalta(
  deal: PayDeskDeal,
  rolloutPorTienda: RolloutMap,
): "cotizacion" | "comprobante" | null {
  if (desembolsada(deal)) return null;
  if (scopeOf(deal, rolloutPorTienda) !== "activa") return null;
  if (deal.cotizacionEstatus === "pendiente" && !enRevision(deal.cotizacionRevision)) {
    return "cotizacion";
  }
  if (
    deal.comprobanteEntregaEstatus === "pendiente" &&
    !enRevision(deal.comprobanteRevision) &&
    ventaHecha(deal)
  ) {
    return "comprobante";
  }
  return null;
}

/** True when the store owes a document right now — see `documentoQueFalta`. */
export function requiereAccion(deal: PayDeskDeal, rolloutPorTienda: RolloutMap): boolean {
  return documentoQueFalta(deal, rolloutPorTienda) !== null;
}

/** Etapas por defecto: las siete base, en orden. Se usan hasta que llega la config del admin. */
export const ETAPAS_DEFAULT: EtapaConfig[] = [
  { id: "solicitud", label: "Solicitud aprobada", tipo: "base" },
  { id: "kyc", label: "KYC", tipo: "base" },
  { id: "cotizacion", label: "Cotización", tipo: "base" },
  { id: "credito", label: "Crédito liberado", tipo: "base" },
  { id: "disposicion", label: "Disposición", tipo: "base" },
  { id: "comprobante", label: "Comprobante", tipo: "base" },
  { id: "desembolso", label: "Desembolso", tipo: "base" },
];

/**
 * Las etapas en uso, tal como las configuró el admin. Es estado de módulo
 * a propósito: `completados`, `estaCompleta`, el orden por avance y los
 * filtros las leen sin que cada llamador tenga que cargarlas. Quien reciba
 * la config del servidor la fija con `setEtapas` antes de pintar.
 */
let etapasActivas: EtapaConfig[] = ETAPAS_DEFAULT;

export function setEtapas(etapas: EtapaConfig[] | undefined) {
  etapasActivas = etapas && etapas.length > 0 ? etapas : ETAPAS_DEFAULT;
}

export function getEtapas(): EtapaConfig[] {
  return etapasActivas;
}

function alcanzada(deal: DealEtapas, etapa: EtapaConfig): boolean {
  if (etapa.tipo === "personalizada") return Boolean(deal.etapasExtra?.[etapa.id]);
  switch (etapa.id) {
    case "solicitud":
      return Boolean(deal.fechaSolicitud);
    case "kyc":
      return Boolean(deal.estatusKyc);
    case "cotizacion":
      return deal.cotizacionEstatus === "completado";
    case "credito":
      return Boolean(deal.creditoLiberadoFecha);
    case "disposicion":
      return Boolean(deal.disposicionCreditoFecha);
    case "comprobante":
      return deal.comprobanteEntregaEstatus === "completado";
    case "desembolso":
      return Boolean(deal.desembolsoFecha);
    default:
      return false;
  }
}

/** Las etapas configuradas, en orden, como booleanos — alimenta la barra de avance y el embudo del reporte. */
export function milestones(deal: DealEtapas): boolean[] {
  if (desembolsada(deal)) return etapasActivas.map(() => true);
  return etapasActivas.map((e) => alcanzada(deal, e));
}

export function completados(deal: DealEtapas): number {
  return milestones(deal).filter(Boolean).length;
}

/** A deal is done when every milestone is in. */
export function estaCompleta(deal: DealEtapas): boolean {
  return completados(deal) === milestones(deal).length;
}

/**
 * En qué va un cliente, dicho como lo leería alguien de fuera de la
 * tienda: la última etapa que alcanzó y la que sigue. Si alguna etapa
 * intermedia no trae fecha (pasa con deals viejos), manda la más avanzada:
 * eso es lo que de verdad ocurrió.
 */
export function etapaActual(deal: DealEtapas): {
  actual: EtapaConfig | null;
  siguiente: EtapaConfig | null;
  completa: boolean;
} {
  const hitos = milestones(deal);
  const ultima = hitos.lastIndexOf(true);
  const siguiente = etapasActivas.find((_, i) => i > ultima && !hitos[i]) ?? null;
  return {
    actual: ultima >= 0 ? etapasActivas[ultima] : null,
    siguiente,
    completa: hitos.every(Boolean),
  };
}
