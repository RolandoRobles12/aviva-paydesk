import { useEffect, useMemo, useState } from "react";
import { useConcesionario } from "./ConcesionarioLayout";
import { DealsTable } from "../components/DealsTable";
import { DealFilters, TODAS_LAS_TIENDAS } from "../components/DealFilters";
import { Paginacion, POR_PAGINA } from "../components/Paginacion";
import { Modal } from "../components/Modal";
import { abrirVentana, cerrarVentana } from "../lib/analitica";
import { CotizacionUploadForm } from "../components/CotizacionUploadForm";
import { ComprobanteUploadForm } from "../components/ComprobanteUploadForm";
import { ValidarCodigoPanel } from "../components/ValidarCodigoPanel";
import { type SortKey, type SortState } from "../lib/dealSort";
import { ordenarParaTienda, resumenUrgencia } from "../lib/urgencia";
import { AvisoPendientes, NotaEspera } from "../components/AvisoPendientes";

type ActiveModal =
  | { type: "cotizacion"; dealId: string }
  | { type: "comprobante"; dealId: string }
  | { type: "vale"; dealId: string }
  | null;

/**
 * The store's home: their client list and nothing else competing with it.
 * The only thing allowed above the table is the notice telling them
 * something is waiting on them — and how much money it's holding up —
 * everything analytical lives on the Reporte tab.
 */
export function SolicitudesPage() {
  const {
    deals,
    dealsFiltrados,
    labels,
    rolloutPorTienda,
    origenDisposicion,
    concesionarios,
    concesionarioNombres,
    filtros,
    setFiltros,
  } = useConcesionario();

  // Once you've filtered down to one store, every row says the same thing
  // — so the "Tienda" column stops earning its width. Handing the table a
  // single-entry map is what turns it off.
  const nombresVisibles =
    filtros.tienda === TODAS_LAS_TIENDAS
      ? concesionarioNombres
      : { [filtros.tienda]: concesionarioNombres[filtros.tienda] ?? "" };
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [pagina, setPagina] = useState(0);
  const [sort, setSort] = useState<SortState | null>({
    key: "fechaSolicitud",
    dir: "desc",
  });

  // Para la medición de uso: el tiempo y los toques dentro de una ventana
  // cuentan como de esa ventana ("Mis clientes › Subir cotización").
  const ventana = activeModal?.type;
  useEffect(() => {
    if (!ventana) return;
    abrirVentana(
      ventana === "cotizacion" ? "Subir cotización" : ventana === "comprobante" ? "Subir comprobante" : "Validar código",
    );
    return () => cerrarVentana();
  }, [ventana]);

  function handleSort(key: SortKey) {
    setSort((actual) =>
      actual?.key === key
        ? { key, dir: actual.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  }

  const urgencia = useMemo(
    () => resumenUrgencia(deals, rolloutPorTienda),
    [deals, rolloutPorTienda],
  );

  // En "Te toca a ti", primero el que más lleva esperando (ver
  // ordenarParaTienda); al salir de ahí, de vuelta a lo más reciente.
  useEffect(() => {
    if (filtros.estado === "requieren-accion") setSort(null);
    else setSort((s) => s ?? { key: "fechaSolicitud", dir: "desc" });
  }, [filtros.estado]);

  // A filter change can leave the current page past the end of the new
  // result set, which would render an empty table on a non-empty result.
  useEffect(() => {
    setPagina(0);
  }, [filtros]);

  const ordenados = useMemo(
    () =>
      ordenarParaTienda(dealsFiltrados, sort, filtros.estado, rolloutPorTienda, concesionarioNombres),
    [dealsFiltrados, sort, filtros.estado, rolloutPorTienda, concesionarioNombres],
  );

  const visibles = ordenados.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);

  return (
    <>
      <AvisoPendientes
        resumen={urgencia}
        onVer={() => setFiltros({ ...filtros, estado: "requieren-accion" })}
      />

      {deals.length > 0 && (
        <DealFilters
          deals={deals}
          filtros={filtros}
          rolloutPorTienda={rolloutPorTienda}
          concesionarios={concesionarios}
          onChange={setFiltros}
        />
      )}

      {dealsFiltrados.length === 0 && deals.length > 0 ? (
        <div className="empty-state">
          <span className="empty-state__icon" aria-hidden>
            🔍
          </span>
          <p className="empty-state__title">Nada en este periodo</p>
          <p className="empty-state__hint">
            Tienes {deals.length.toLocaleString("es-MX")}{" "}
            {deals.length === 1 ? "solicitud" : "solicitudes"} en total, pero
            ninguna coincide con el filtro de arriba.
          </p>
          <button
            type="button"
            className="upload-button"
            onClick={() => setFiltros({ ...filtros, periodo: "todo" })}
          >
            Ver todo
          </button>
        </div>
      ) : (
        <>
          <DealsTable
            deals={visibles}
            labels={labels}
            rolloutPorTienda={rolloutPorTienda}
            origenDisposicion={origenDisposicion}
            concesionarioNombres={nombresVisibles}
            sort={sort}
            onSort={handleSort}
            onUploadCotizacion={(dealId) => setActiveModal({ type: "cotizacion", dealId })}
            onUploadComprobante={(dealId) => setActiveModal({ type: "comprobante", dealId })}
            onValidarCodigo={(dealId) => setActiveModal({ type: "vale", dealId })}
            notaCliente={(deal) => <NotaEspera deal={deal} rolloutPorTienda={rolloutPorTienda} />}
          />
          <Paginacion
            total={dealsFiltrados.length}
            pagina={pagina}
            onPagina={setPagina}
          />
        </>
      )}

      {activeModal?.type === "cotizacion" && (
        <Modal onClose={() => setActiveModal(null)}>
          <CotizacionUploadForm
            dealId={activeModal.dealId}
            labels={labels}
            reemplazo={(() => {
              const d = deals.find((x) => x.dealId === activeModal.dealId);
              return Boolean(d?.cotizacionPath || d?.cotizacionUrl);
            })()}
            rechazosAuto={
              deals.find((x) => x.dealId === activeModal.dealId)?.cotizacionRechazosAuto ?? 0
            }
            onUploaded={() => setActiveModal(null)}
            onCancel={() => setActiveModal(null)}
          />
        </Modal>
      )}

      {activeModal?.type === "vale" && (
        <Modal className="modal-panel--vale" onClose={() => setActiveModal(null)}>
          <div className="modal-vale">
            <div className="modal-titulo">
              <div>
                <h2>Validar código del cliente</h2>
                <p data-privado>
                  {deals.find((d) => d.dealId === activeModal.dealId)?.cliente ??
                    "Cliente"}
                </p>
              </div>
              <button
                type="button"
                className="modal-cerrar"
                onClick={() => setActiveModal(null)}
                aria-label="Cerrar"
              >
                ×
              </button>
            </div>
            <ValidarCodigoPanel
              dealIdEsperado={activeModal.dealId}
              clienteEsperado={
                deals.find((d) => d.dealId === activeModal.dealId)?.cliente
              }
            />
          </div>
        </Modal>
      )}

      {activeModal?.type === "comprobante" && (
        <Modal onClose={() => setActiveModal(null)}>
          <ComprobanteUploadForm
            dealId={activeModal.dealId}
            labels={labels}
            reemplazo={(() => {
              const d = deals.find((x) => x.dealId === activeModal.dealId);
              return Boolean(d?.comprobantePath || d?.comprobanteUrl);
            })()}
            rechazosAuto={
              deals.find((x) => x.dealId === activeModal.dealId)?.comprobanteRechazosAuto ?? 0
            }
            onUploaded={() => setActiveModal(null)}
            onCancel={() => setActiveModal(null)}
          />
        </Modal>
      )}
    </>
  );
}
