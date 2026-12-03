import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  adminListSolicitudesCallable,
  adminVerificacionesSolicitudesCallable,
  type OrigenDisposicion,
  type TiendaSolicitudes,
} from "../../lib/firebase";
import { adminUploadCotizacion, adminUploadComprobante } from "../../lib/uploads";
import type { PayDeskDeal, VerificacionDocumento } from "../../types/deal";
import type { FieldLabels } from "../../types/admin";
import { setEtapas, type RolloutMap } from "../../lib/dealScope";
import { ordenarDeals, type SortKey, type SortState } from "../../lib/dealSort";
import {
  DIAS_ATRASO,
  PENDIENTES,
  diasDesde,
  esperandoDesde,
  ordenarPorEspera,
  pendienteDe,
  resumenPendientes,
  textoDias,
  type Pendiente,
} from "../../lib/seguimiento";
import { PERIODOS, rangoDelPeriodo, type FiltroPeriodo } from "../../components/DealFilters";
import { Cargando, EmptyState, Notice, PageHeader } from "../../components/admin/ui";
import { DealsTable } from "../../components/DealsTable";
import { Paginacion, POR_PAGINA } from "../../components/Paginacion";
import { Modal } from "../../components/Modal";
import { CotizacionUploadForm } from "../../components/CotizacionUploadForm";
import { ComprobanteUploadForm } from "../../components/ComprobanteUploadForm";
import { AvisoDesembolsoForm } from "../../components/admin/AvisoDesembolsoForm";

interface Datos {
  deals: PayDeskDeal[];
  tiendas: TiendaSolicitudes[];
  labels: FieldLabels;
  origenDisposicion: OrigenDisposicion;
}

type ActiveModal =
  | { type: "cotizacion" | "comprobante" | "avisoDesembolso"; dealId: string }
  | null;

type Verificaciones = Record<
  string,
  { cotizacion: VerificacionDocumento | null; comprobante: VerificacionDocumento | null }
>;

const TODAS = "";

function esPendiente(v: string | null): v is Pendiente {
  return PENDIENTES.some((p) => p.id === v);
}

function esPeriodo(v: string | null): v is FiltroPeriodo {
  return PERIODOS.some((p) => p.id === v);
}

/**
 * Todas las solicitudes de todas las tiendas, en un solo lugar: para dar
 * seguimiento puntual sin entrar tienda por tienda.
 *
 * Los chips de arriba son los pendientes que se persiguen (ver
 * lib/seguimiento.ts): al elegir uno, la lista sale de la que más lleva
 * esperando a la más reciente. Filtrada a una tienda, esta misma pantalla
 * es la vista de esa tienda (la liga "Ver solicitudes" de Tiendas llega
 * aquí), con lo mismo que puede hacer el admin ahí: abrir y corregir
 * documentos y reenviar el aviso de desembolso.
 *
 * Los filtros viven en la URL, para que una liga (desde el Inicio, o
 * compartida con alguien del equipo) abra la lista exacta.
 */
export function SolicitudesAdminPage() {
  const [params, setParams] = useSearchParams();
  const pendiente = esPendiente(params.get("pendiente")) ? (params.get("pendiente") as Pendiente) : null;
  const tienda = params.get("tienda") ?? TODAS;
  const busqueda = params.get("q") ?? "";
  const periodo: FiltroPeriodo = esPeriodo(params.get("periodo"))
    ? (params.get("periodo") as FiltroPeriodo)
    : "todo";
  const desde = params.get("desde") ?? "";
  const hasta = params.get("hasta") ?? "";

  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [pagina, setPagina] = useState(0);
  // Sin orden elegido: con un pendiente, de la que más espera a la más
  // reciente; sin pendiente, las más recientes primero.
  const [sort, setSort] = useState<SortState | null>(null);
  const [verificaciones, setVerificaciones] = useState<Verificaciones>({});

  function cambiar(cambios: Record<string, string | null>, reemplazar = false) {
    const nuevos = new URLSearchParams(params);
    for (const [k, v] of Object.entries(cambios)) {
      if (v) nuevos.set(k, v);
      else nuevos.delete(k);
    }
    setParams(nuevos, { replace: reemplazar });
  }

  async function cargar() {
    setCargando(true);
    try {
      const { data } = await adminListSolicitudesCallable();
      setEtapas(data.etapas);
      setDatos({
        deals: data.deals,
        tiendas: [...data.tiendas].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
        labels: data.labels,
        origenDisposicion: data.origenDisposicion,
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las solicitudes.");
    } finally {
      setCargando(false);
    }
  }

  useEffect(() => {
    void cargar();
  }, []);

  const rolloutPorTienda: RolloutMap = useMemo(
    () => Object.fromEntries((datos?.tiendas ?? []).map((t) => [t.concesionarioId, t.rolloutDesde])),
    [datos],
  );
  const nombres = useMemo(
    () => Object.fromEntries((datos?.tiendas ?? []).map((t) => [t.concesionarioId, t.nombre])),
    [datos],
  );

  // Todo menos el pendiente: es sobre lo que cuentan los chips.
  const base = useMemo(() => {
    if (!datos) return [];
    const { desde: d, hasta: h } = rangoDelPeriodo({
      periodo,
      desde,
      hasta,
      estado: "todas",
      tienda: "",
      busqueda: "",
    });
    const q = busqueda.trim().toLowerCase().replace(/^#/, "");
    return datos.deals.filter((deal) => {
      if (tienda && deal.concesionarioId !== tienda) return false;
      if (
        q &&
        !(deal.cliente ?? "").toLowerCase().includes(q) &&
        !deal.dealId.includes(q) &&
        !(nombres[deal.concesionarioId ?? ""] ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      if ((d || h) && deal.fechaSolicitud) {
        const dia = deal.fechaSolicitud.slice(0, 10);
        if (d && dia < d) return false;
        if (h && dia > h) return false;
      }
      return true;
    });
  }, [datos, tienda, busqueda, periodo, desde, hasta, nombres]);

  const resumen = useMemo(() => resumenPendientes(base, rolloutPorTienda), [base, rolloutPorTienda]);

  const lista = useMemo(() => {
    const filtrada = pendiente
      ? base.filter((d) => pendienteDe(d, rolloutPorTienda) === pendiente)
      : base;
    if (sort) return ordenarDeals(filtrada, sort, nombres);
    if (pendiente) return ordenarPorEspera(filtrada, pendiente);
    return ordenarDeals(filtrada, { key: "fechaSolicitud", dir: "desc" }, nombres);
  }, [base, pendiente, sort, rolloutPorTienda, nombres]);

  useEffect(() => {
    setPagina(0);
  }, [pendiente, tienda, busqueda, periodo, desde, hasta]);

  const visibles = lista.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA);
  const idsVisibles = visibles.map((d) => d.dealId).join(",");

  // La verificación de cada documento, solo para lo que está en pantalla.
  useEffect(() => {
    const faltan = idsVisibles.split(",").filter((id) => id && !(id in verificaciones));
    if (faltan.length === 0) return;
    let cancelado = false;
    adminVerificacionesSolicitudesCallable({ dealIds: faltan })
      .then(({ data }) => {
        if (!cancelado) setVerificaciones((v) => ({ ...v, ...data.verificaciones }));
      })
      .catch(() => {
        // Sin verificación la tabla sigue sirviendo; solo faltan las etiquetas.
      });
    return () => {
      cancelado = true;
    };
    // Solo cuando cambian las filas en pantalla, no cuando llegan verificaciones.
  }, [idsVisibles]);

  function handleSort(key: SortKey) {
    setSort((actual) =>
      actual?.key === key ? { key, dir: actual.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" },
    );
  }

  async function trasSubir(dealId: string) {
    setActiveModal(null);
    // La verificación del documento nuevo se vuelve a pedir.
    setVerificaciones((v) => {
      const { [dealId]: _viejo, ...resto } = v;
      return resto;
    });
    await cargar();
  }

  const encabezado = (
    <PageHeader
      titulo="Solicitudes"
      descripcion="Todas las solicitudes de todas las tiendas. Elige un pendiente para ver a quién darle seguimiento, empezando por la que más lleva esperando."
      acciones={
        <button
          type="button"
          className="adm-btn adm-btn--secundario"
          onClick={() => void cargar()}
          disabled={cargando}
        >
          {cargando ? "Actualizando..." : "Actualizar"}
        </button>
      }
    />
  );

  if (!datos) {
    return (
      <section>
        {encabezado}
        {error ? <Notice tono="error">{error}</Notice> : <Cargando texto="Cargando solicitudes..." />}
      </section>
    );
  }

  const tiendaElegida = datos.tiendas.find((t) => t.concesionarioId === tienda) ?? null;
  const infoPendiente = PENDIENTES.find((p) => p.id === pendiente) ?? null;
  const hayFiltros = Boolean(pendiente || tienda || busqueda.trim() || periodo !== "todo");
  const conVerificacion = visibles.map((d) => ({
    ...d,
    cotizacionOcr: verificaciones[d.dealId]?.cotizacion ?? undefined,
    comprobanteOcr: verificaciones[d.dealId]?.comprobante ?? undefined,
  }));
  const dealDelModal = activeModal ? datos.deals.find((d) => d.dealId === activeModal.dealId) : undefined;

  return (
    <section>
      {encabezado}
      {error && <Notice tono="error">{error}</Notice>}

      <div className="filters" style={{ marginTop: 0 }}>
        <div className="filters__row" role="group" aria-label="Filtrar por pendiente">
          <button
            type="button"
            aria-pressed={!pendiente}
            className={`chip${!pendiente ? " chip--on" : ""}`}
            onClick={() => {
              setSort(null);
              cambiar({ pendiente: null });
            }}
          >
            Todas
            <span className="chip__count">{base.length.toLocaleString("es-MX")}</span>
          </button>
          {PENDIENTES.map((p) => {
            const n = resumen[p.id].total;
            const on = pendiente === p.id;
            return (
              <button
                key={p.id}
                type="button"
                title={p.ayuda}
                aria-pressed={on}
                className={`chip${on ? " chip--on" : ""}${n > 0 && p.id !== "cotizacion" ? " chip--accion" : ""}`}
                onClick={() => {
                  setSort(null);
                  cambiar({ pendiente: p.id });
                }}
              >
                {p.label}
                <span className="chip__count">{n.toLocaleString("es-MX")}</span>
              </button>
            );
          })}
        </div>

        <div className="filters__row filters__row--secondary">
          <select
            aria-label="Tienda"
            value={tienda}
            onChange={(e) => cambiar({ tienda: e.target.value || null })}
          >
            <option value={TODAS}>Todas las tiendas</option>
            {datos.tiendas.map((t) => (
              <option key={t.concesionarioId} value={t.concesionarioId}>
                {t.nombre}
                {t.numero ? ` (${t.numero})` : ""}
              </option>
            ))}
          </select>
          <select
            aria-label="Fecha de solicitud"
            value={periodo}
            onChange={(e) => cambiar({ periodo: e.target.value === "todo" ? null : e.target.value })}
          >
            {PERIODOS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === "todo" ? "Cualquier fecha" : p.label}
              </option>
            ))}
          </select>
          {periodo === "personalizado" && (
            <span className="filters__rango">
              <input
                type="date"
                aria-label="Desde"
                value={desde}
                max={hasta || undefined}
                onChange={(e) => cambiar({ desde: e.target.value || null }, true)}
              />
              <span aria-hidden>–</span>
              <input
                type="date"
                aria-label="Hasta"
                value={hasta}
                min={desde || undefined}
                onChange={(e) => cambiar({ hasta: e.target.value || null }, true)}
              />
            </span>
          )}
          <input
            type="search"
            className="admin-search"
            style={{ flex: "1 1 280px" }}
            aria-label="Buscar"
            placeholder="Cliente, número de solicitud o tienda"
            value={busqueda}
            onChange={(e) => cambiar({ q: e.target.value || null }, true)}
          />
          {hayFiltros && (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setSort(null);
                setParams(new URLSearchParams());
              }}
            >
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {(infoPendiente || tiendaElegida) && (
        <p className="adm-field__ayuda" style={{ margin: "0.75rem 0 0" }}>
          {infoPendiente && (
            <>
              {infoPendiente.ayuda}
              {pendiente && resumen[pendiente].masAntigua !== null &&
                ` La que más lleva esperando: ${textoDias(resumen[pendiente].masAntigua!)}.`}{" "}
            </>
          )}
          {tiendaElegida && (
            <>
              {tiendaElegida.usuarios.length > 0
                ? `Con acceso en ${tiendaElegida.nombre}: ${tiendaElegida.usuarios.join(", ")}.`
                : `Nadie de ${tiendaElegida.nombre} tiene acceso todavía.`}{" "}
              <Link to="/admin/tiendas">Ir a Tiendas</Link>
            </>
          )}
        </p>
      )}

      <div style={{ marginTop: "1rem" }}>
        {lista.length === 0 ? (
          <EmptyState titulo={pendiente ? "Nada pendiente aquí" : "No hay solicitudes con estos filtros"}>
            {hayFiltros && <span>Prueba con otra tienda o quita filtros.</span>}
          </EmptyState>
        ) : (
          <>
            <DealsTable
              mostrarVerificacion
              permitirCorregir
              deals={conVerificacion}
              labels={datos.labels}
              rolloutPorTienda={rolloutPorTienda}
              origenDisposicion={datos.origenDisposicion}
              // Una sola tienda elegida: la columna "Tienda" sobra.
              concesionarioNombres={tiendaElegida ? { [tienda]: tiendaElegida.nombre } : nombres}
              sort={sort}
              onSort={handleSort}
              onUploadCotizacion={(dealId) => setActiveModal({ type: "cotizacion", dealId })}
              onUploadComprobante={(dealId) => setActiveModal({ type: "comprobante", dealId })}
              onAvisoDesembolso={(dealId) => setActiveModal({ type: "avisoDesembolso", dealId })}
              notaCliente={(deal) => <NotaCliente deal={deal} rolloutPorTienda={rolloutPorTienda} />}
            />
            <Paginacion total={lista.length} pagina={pagina} onPagina={setPagina} />
          </>
        )}
      </div>

      {activeModal?.type === "cotizacion" && (
        <Modal onClose={() => setActiveModal(null)}>
          <CotizacionUploadForm
            dealId={activeModal.dealId}
            labels={datos.labels}
            reemplazo={Boolean(dealDelModal?.cotizacionPath || dealDelModal?.cotizacionUrl)}
            onUpload={adminUploadCotizacion}
            onUploaded={() => trasSubir(activeModal.dealId)}
            onCancel={() => setActiveModal(null)}
          />
        </Modal>
      )}

      {activeModal?.type === "comprobante" && (
        <Modal onClose={() => setActiveModal(null)}>
          <ComprobanteUploadForm
            dealId={activeModal.dealId}
            labels={datos.labels}
            reemplazo={Boolean(dealDelModal?.comprobantePath || dealDelModal?.comprobanteUrl)}
            onUpload={adminUploadComprobante}
            onUploaded={() => trasSubir(activeModal.dealId)}
            onCancel={() => setActiveModal(null)}
          />
        </Modal>
      )}

      {activeModal?.type === "avisoDesembolso" && dealDelModal && (
        <Modal onClose={() => setActiveModal(null)}>
          <AvisoDesembolsoForm deal={dealDelModal} onClose={() => setActiveModal(null)} />
        </Modal>
      )}
    </section>
  );
}

/** Número de solicitud y, si espera algo, qué y desde hace cuánto. */
function NotaCliente({ deal, rolloutPorTienda }: { deal: PayDeskDeal; rolloutPorTienda: RolloutMap }) {
  const p = pendienteDe(deal, rolloutPorTienda);
  const info = p ? PENDIENTES.find((x) => x.id === p) : null;
  const dias = p ? diasDesde(esperandoDesde(deal, p)) : null;
  return (
    <>
      #{deal.dealId}
      {info && (
        <>
          {" · "}
          <span
            className={dias !== null && dias > DIAS_ATRASO ? "cell-cliente__espera--atrasada" : undefined}
          >
            {info.corto}
            {dias !== null && ` · ${textoDias(dias)}`}
          </span>
        </>
      )}
    </>
  );
}
