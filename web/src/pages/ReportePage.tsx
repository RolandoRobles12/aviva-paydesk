import { useMemo } from "react";
import { useConcesionario } from "./ConcesionarioLayout";
import { DealFilters } from "../components/DealFilters";
import { DealsSummary } from "../components/DealsSummary";
import { StatTiles } from "../components/StatTiles";
import { scopeOf } from "../lib/dealScope";

/**
 * Everything analytical, kept off the client list so that page stays a
 * list. Runs on the same filter state the list uses, so a store can filter
 * to a period there and switch here to see that period's numbers.
 */
export function ReportePage() {
  const { deals, dealsFiltrados, rolloutPorTienda, concesionarios, filtros, setFiltros } =
    useConcesionario();

  // Solo créditos aprobados desde que su tienda empezó a usar Paydesk:
  // los anteriores se vendieron fuera, nunca tuvieron cotización ni
  // comprobante que subir, y hundían el embudo con etapas "incompletas"
  // que no se podían completar. Si la tienda pide verlos ("Anteriores"),
  // se le enseñan: es lo que eligió.
  const soloAnteriores = filtros.estado === "historicas";
  const { delReporte, anteriores } = useMemo(() => {
    if (soloAnteriores) return { delReporte: dealsFiltrados, anteriores: 0 };
    const activos = dealsFiltrados.filter((d) => scopeOf(d, rolloutPorTienda) === "activa");
    return { delReporte: activos, anteriores: dealsFiltrados.length - activos.length };
  }, [dealsFiltrados, rolloutPorTienda, soloAnteriores]);

  const resumen = useMemo(
    () => ({
      pendientesCotizacion: soloAnteriores
        ? 0
        : delReporte.filter((d) => d.cotizacionEstatus === "pendiente").length,
      pendientesComprobante: soloAnteriores
        ? 0
        : delReporte.filter((d) => d.comprobanteEntregaEstatus === "pendiente").length,
      montoTotal: delReporte.reduce((s, d) => s + (d.montoAprobado ?? 0), 0),
    }),
    [delReporte, soloAnteriores],
  );

  return (
    <>
      <h1 className="concesionario-page__title">Reporte</h1>
      <p className="concesionario-page__subtitle">
        Cómo van los créditos de tus clientes. Los números siguen el filtro que
        elijas.
      </p>

      {deals.length > 0 && (
        <DealFilters
          deals={deals}
          filtros={filtros}
          rolloutPorTienda={rolloutPorTienda}
          concesionarios={concesionarios}
          onChange={setFiltros}
        />
      )}

      <StatTiles
        stats={[
          {
            label: "Solicitudes",
            value: delReporte.length.toLocaleString("es-MX"),
          },
          {
            label: "Cotización por subir",
            value: resumen.pendientesCotizacion.toLocaleString("es-MX"),
            tone: resumen.pendientesCotizacion > 0 ? "accion" : "neutral",
          },
          {
            label: "Comprobante por subir",
            value: resumen.pendientesComprobante.toLocaleString("es-MX"),
            tone: resumen.pendientesComprobante > 0 ? "accion" : "neutral",
          },
          {
            label: "Monto aprobado",
            value: resumen.montoTotal.toLocaleString("es-MX", {
              style: "currency",
              currency: "MXN",
              maximumFractionDigits: 0,
            }),
          },
        ]}
      />

      {anteriores > 0 && (
        <p className="concesionario-page__subtitle">
          No cuentan {anteriores.toLocaleString("es-MX")}{" "}
          {anteriores === 1 ? "solicitud aprobada" : "solicitudes aprobadas"} antes de
          que tu tienda empezara a usar Paydesk. Para verlas, elige “Anteriores”.
        </p>
      )}

      {delReporte.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state__icon" aria-hidden>
            📊
          </span>
          <p className="empty-state__title">Nada que reportar todavía</p>
          <p className="empty-state__hint">
            No hay solicitudes que coincidan con el filtro. Prueba con otro
            periodo o quita los filtros.
          </p>
        </div>
      ) : (
        <DealsSummary deals={delReporte} />
      )}
    </>
  );
}
