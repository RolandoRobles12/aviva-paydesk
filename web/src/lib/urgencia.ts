import type { PayDeskDeal } from "../types/deal";
import { documentoQueFalta, type RolloutMap } from "./dealScope";
import { diasDesde, esperandoDesde } from "./seguimiento";
import { ordenarDeals, type SortState } from "./dealSort";

/**
 * Lo que le da urgencia a la lista de la tienda: cuánto dinero está
 * detenido por cada documento que debe, y cuánto lleva esperando cada
 * cliente. Sale de `documentoQueFalta`, la misma regla que "Te toca a ti",
 * para que las cifras del aviso y el filtro siempre cuadren.
 */
export type DocumentoTienda = "cotizacion" | "comprobante";

/** Desde cuántos días una espera se marca en ámbar, y desde cuántos en rojo. */
export const DIAS_ATENCION = 3;
export const DIAS_ATRASO = 7;

export type NivelEspera = "normal" | "atencion" | "atrasada";

export function nivelEspera(dias: number | null): NivelEspera {
  if (dias === null || dias < DIAS_ATENCION) return "normal";
  return dias < DIAS_ATRASO ? "atencion" : "atrasada";
}

/** Qué documento debe la tienda de este cliente y cuántos días lleva esperándolo. */
export function esperaDeTienda(
  deal: PayDeskDeal,
  rolloutPorTienda: RolloutMap,
  ahora: Date = new Date(),
): { documento: DocumentoTienda; dias: number | null } | null {
  const documento = documentoQueFalta(deal, rolloutPorTienda);
  if (!documento) return null;
  return { documento, dias: diasDesde(esperandoDesde(deal, documento), ahora) };
}

export interface ResumenDocumento {
  clientes: number;
  /** Suma del monto aprobado de esos clientes. */
  monto: number;
}

export interface ResumenUrgencia {
  total: number;
  cotizacion: ResumenDocumento;
  comprobante: ResumenDocumento;
  /** Días del cliente que más lleva esperando un documento. */
  masAntigua: number | null;
}

export function resumenUrgencia(
  deals: PayDeskDeal[],
  rolloutPorTienda: RolloutMap,
  ahora: Date = new Date(),
): ResumenUrgencia {
  const r: ResumenUrgencia = {
    total: 0,
    cotizacion: { clientes: 0, monto: 0 },
    comprobante: { clientes: 0, monto: 0 },
    masAntigua: null,
  };
  for (const d of deals) {
    if (d.cancelado) continue;
    const e = esperaDeTienda(d, rolloutPorTienda, ahora);
    if (!e) continue;
    r.total += 1;
    r[e.documento].clientes += 1;
    r[e.documento].monto += typeof d.montoAprobado === "number" ? d.montoAprobado : 0;
    if (e.dias !== null && (r.masAntigua === null || e.dias > r.masAntigua)) r.masAntigua = e.dias;
  }
  return r;
}

/**
 * El orden de la lista de la tienda. En "Te toca a ti", mientras no elija
 * otro orden, primero el que más lleva esperando: es el que más urge.
 */
export function ordenarParaTienda(
  deals: PayDeskDeal[],
  sort: SortState | null,
  estado: string,
  rolloutPorTienda: RolloutMap,
  nombres: Record<string, string> = {},
): PayDeskDeal[] {
  if (sort || estado !== "requieren-accion") {
    return ordenarDeals(deals, sort ?? { key: "fechaSolicitud", dir: "desc" }, nombres);
  }
  const ahora = new Date();
  const dias = (d: PayDeskDeal) => esperaDeTienda(d, rolloutPorTienda, ahora)?.dias ?? -1;
  return [...deals].sort((a, b) => dias(b) - dias(a));
}

export function textoEspera(dias: number | null): string {
  if (dias === null) return "";
  if (dias === 0) return "desde hoy";
  return dias === 1 ? "hace 1 día" : `hace ${dias} días`;
}
