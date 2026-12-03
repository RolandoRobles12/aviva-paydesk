import type { PayDeskDeal } from "../types/deal";
import type { RolloutMap } from "../lib/dealScope";
import {
  DIAS_ATRASO,
  esperaDeTienda,
  nivelEspera,
  textoEspera,
  type ResumenUrgencia,
} from "../lib/urgencia";

const PESOS = new Intl.NumberFormat("es-MX", {
  style: "currency",
  currency: "MXN",
  maximumFractionDigits: 0,
});

function clientes(n: number): string {
  return n === 1 ? "1 cliente" : `${n} clientes`;
}

/**
 * El aviso de arriba de la lista de la tienda: cuántos clientes esperan un
 * documento suyo, **cuánto dinero está detenido** por cada documento, y
 * cuánto lleva el más atrasado. Tocarlo filtra "Te toca a ti".
 *
 * El dinero se dice así, y no "Aviva te paga cuando…", porque es cierto en
 * cualquier caso: sin comprobante no hay desembolso, y sin cotización el
 * crédito no avanza.
 */
export function AvisoPendientes({
  resumen,
  onVer,
}: {
  resumen: ResumenUrgencia;
  onVer: () => void;
}) {
  if (resumen.total === 0) return null;
  const { comprobante, cotizacion, masAntigua } = resumen;
  const atrasado = masAntigua !== null && masAntigua >= DIAS_ATRASO;
  return (
    <button
      type="button"
      className={`callout-accion${atrasado ? " callout-accion--atrasado" : ""}`}
      onClick={onVer}
    >
      <span className="callout-accion__count">{resumen.total}</span>
      <span>
        {resumen.total === 1
          ? "cliente está esperando un documento tuyo"
          : "clientes están esperando un documento tuyo"}
        <span className="callout-accion__detalle">
          {comprobante.clientes > 0 && (
            <span>
              {comprobante.monto > 0 ? (
                <>
                  <strong>{PESOS.format(comprobante.monto)}</strong> en ventas detenidas hasta que subas
                  el comprobante de entrega ({clientes(comprobante.clientes)})
                </>
              ) : (
                <>Falta el comprobante de entrega de {clientes(comprobante.clientes)}</>
              )}
            </span>
          )}
          {cotizacion.clientes > 0 && (
            <span>
              {cotizacion.monto > 0 ? (
                <>
                  <strong>{PESOS.format(cotizacion.monto)}</strong> en créditos aprobados que no avanzan
                  sin tu cotización ({clientes(cotizacion.clientes)})
                </>
              ) : (
                <>Falta la cotización de {clientes(cotizacion.clientes)}</>
              )}
            </span>
          )}
          {masAntigua !== null && masAntigua > 0 && (
            <span>
              El más atrasado lleva {masAntigua === 1 ? "1 día" : `${masAntigua} días`} esperando.
            </span>
          )}
        </span>
        <span className="callout-accion__cta">Ver cuáles →</span>
      </span>
    </button>
  );
}

/** La línea bajo el nombre del cliente: qué documento falta y desde hace cuánto. */
export function NotaEspera({ deal, rolloutPorTienda }: { deal: PayDeskDeal; rolloutPorTienda: RolloutMap }) {
  const e = esperaDeTienda(deal, rolloutPorTienda);
  if (!e) return null;
  const nivel = nivelEspera(e.dias);
  return (
    <span className={`nota-espera nota-espera--${nivel}`}>
      Falta {e.documento === "comprobante" ? "comprobante" : "cotización"}
      {e.dias !== null && ` · ${textoEspera(e.dias)}`}
    </span>
  );
}
