import type { ReactNode } from "react";
import type { PayDeskDeal, RevisionDocumento, VerificacionDocumento } from "../types/deal";
import type { FieldLabels } from "../types/admin";
import { ArchivoLink } from "./ArchivoLink";
import { completados, enRevision, getEtapas, scopeOf, ventaHecha, type RolloutMap } from "../lib/dealScope";
import type { SortKey, SortState } from "../lib/dealSort";
import type { OrigenDisposicion } from "../lib/firebase";

/** Used until the real labels (fetched from the admin's Etiquetas config) arrive, and for any key it doesn't cover. */
const DEFAULT_LABELS: FieldLabels = {
  cliente: "Cliente",
  fechaSolicitud: "Fecha de solicitud",
  montoAprobado: "Monto aprobado",
  estatusKyc: "Estatus de KYC",
  cotizacionEstatus: "Cotización",
  creditoLiberadoFecha: "Crédito liberado",
  disposicionCreditoFecha: "Disposición del crédito",
  comprobanteEntregaEstatus: "Comprobante de entrega",
  desembolsoFecha: "Desembolso del crédito",
};

/** Short form for inside a cell — the full date is on the row's title attribute. */
function formatDate(iso: string | null): string {
  if (!iso) return "—";
  // "21 nov 2026": cabe en una línea, también en la tarjeta del celular.
  return new Date(iso).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatCurrency(amount: number | null): string {
  if (amount === null) return "—";
  return amount.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

/** Segmented bar: one segment per milestone, filled left to right. Labelled in text beside it, never color alone. */
function ProgressMeter({ deal }: { deal: PayDeskDeal }) {
  const TOTAL_MILESTONES = getEtapas().length;
  const done = completados(deal);
  const completo = done === TOTAL_MILESTONES;
  return (
    <div className="progress" title={`${done} de ${TOTAL_MILESTONES} etapas completadas`}>
      <div
        className="progress__track"
        role="img"
        aria-label={`${done} de ${TOTAL_MILESTONES} etapas completadas`}
      >
        {Array.from({ length: TOTAL_MILESTONES }, (_, i) => (
          <span
            key={i}
            className={`progress__seg${i < done ? " progress__seg--on" : ""}${
              completo ? " progress__seg--complete" : ""
            }`}
          />
        ))}
      </div>
      <span className="progress__count">
        {done}/{TOTAL_MILESTONES}
      </span>
    </div>
  );
}

/**
 * Íconos de las acciones de fila. Van en línea (no como caracteres) para
 * que midan y se alineen igual en cualquier fuente y escalen con el texto.
 */
function IconoEscanear() {
  return (
    <svg className="accion-fila__icono" viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M1.5 5V2.5a1 1 0 0 1 1-1H5M11 1.5h2.5a1 1 0 0 1 1 1V5M14.5 11v2.5a1 1 0 0 1-1 1H11M5 14.5H2.5a1 1 0 0 1-1-1V11M4.5 5v6M7 5v6M9.5 5v6M11.5 5v6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconoSlack() {
  return (
    <svg className="accion-fila__icono" viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M14 2 7 9M14 2l-4.5 12-2.5-5-5-2.5L14 2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconoSubir() {
  return (
    <svg className="accion-fila__icono" viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M8 10.5V2M4.5 5.5 8 2l3.5 3.5M2 10.5v2a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconoVer() {
  return (
    <svg className="accion-fila__icono" viewBox="0 0 16 16" aria-hidden focusable="false">
      <path
        d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Vista del admin: un botón visible para abrir el documento. En la tienda
 * el archivo se abre tocando la píldora de fecha; al equipo de Aviva le
 * sirve verlo como acción, y también el documento en revisión o el que
 * rechazó, que la tienda no puede abrir.
 */
function VerDocumento({
  dealId,
  tipo,
  revision = false,
  children,
}: {
  dealId: string;
  tipo: "cotizacion" | "comprobante";
  revision?: boolean;
  children: ReactNode;
}) {
  return (
    <ArchivoLink dealId={dealId} tipo={tipo} revision={revision} className="accion-fila">
      <IconoVer />
      {children}
    </ArchivoLink>
  );
}

/** Milestone date columns: a dated "listo" pill once HubSpot reports it, muted "Pendiente" until then. */
/**
 * Crédito liberado es el momento en que nace el vale del cliente, así que
 * es también donde la caja lo valida: el cajero está viendo la fila de su
 * cliente y no tiene por qué irse a otra pestaña a teclear un código.
 */
function CreditoLiberadoCell({
  iso,
  ventaConfirmada,
  onValidar,
}: {
  iso: string | null;
  /**
   * El crédito ya se dispuso (o ya se desembolsó): el código ya se validó,
   * así que no hay nada que validar. El vale es de un solo uso.
   */
  ventaConfirmada: boolean;
  onValidar?: () => void;
}) {
  if (!iso) return <span className="cell-pending">Pendiente</span>;
  return (
    <div className="cell-upload-done">
      <span className="cell-done">
        <span className="cell-done__check" aria-hidden>
          ✓
        </span>
        {formatDate(iso)}
      </span>
      {onValidar && !ventaConfirmada && (
        <button type="button" className="accion-fila accion-fila--principal" onClick={onValidar}>
          <IconoEscanear />
          Validar código
        </button>
      )}
    </div>
  );
}

function DateCell({ iso, ayudaPendiente }: { iso: string | null; ayudaPendiente?: string }) {
  if (!iso) {
    return ayudaPendiente ? (
      <span className="cell-pending cell-pending--ayuda" title={ayudaPendiente}>
        Pendiente
      </span>
    ) : (
      <span className="cell-pending">Pendiente</span>
    );
  }
  return (
    <span className="cell-done">
      <span className="cell-done__check" aria-hidden>
        ✓
      </span>
      {formatDate(iso)}
    </span>
  );
}

/**
 * Cotización / Comprobante columns: a dated pill once uploaded, otherwise
 * the action that uploads it.
 *
 * Once a document is verified ("completado") the store can no longer
 * change it — it's what the disbursement rests on, and the backend
 * refuses the upload too. Only the admin preview (`permitirCorregir`)
 * keeps "Corregir documento" for Aviva to fix it on the store's behalf.
 *
 * On a historical deal the ask is deliberately demoted to a quiet link.
 * That sale closed before this store started using Paydesk, so there is
 * nothing left to upload and a green call-to-action would read as a chore
 * the store can never finish — but uploading stays *possible*, since the
 * cutoff governs what's demanded, not what's allowed.
 */
function UploadCell({
  estatus,
  dateIso,
  archivo,
  onUpload,
  ctaLabel,
  historica,
  antesDeEntregar = false,
  revision,
  permitirCorregir = false,
  verDocumentos = null,
}: {
  estatus: "pendiente" | "completado";
  dateIso: string | null;
  /** El documento vigente, para "Ver archivo" (liga temporal). Null si no tiene archivo. */
  archivo: { dealId: string; tipo: "cotizacion" | "comprobante" } | null;
  onUpload?: () => void;
  ctaLabel: string;
  historica: boolean;
  /**
   * Comprobante de un cliente que todavía no compra: no se le pide aún
   * (ver documentoQueFalta), así que no se ofrece como la acción de la fila.
   * Subirlo antes sigue permitido, como enlace discreto.
   */
  antesDeEntregar?: boolean;
  /** Documento que espera a un administrador o que uno rechazó (también sobre un paso ya completado, si la tienda lo reemplazó). */
  revision?: RevisionDocumento | null;
  /** Vista del admin: se puede reemplazar un documento ya verificado. */
  permitirCorregir?: boolean;
  /** Vista del admin: botones para abrir el documento vigente, el que está en revisión y el rechazado. */
  verDocumentos?: { dealId: string; tipo: "cotizacion" | "comprobante" } | null;
}) {
  const verificado = estatus === "completado";
  const verVigente =
    verDocumentos && archivo ? <VerDocumento {...verDocumentos}>Ver documento</VerDocumento> : null;
  const verRevision = verDocumentos && revision ? (
    <VerDocumento {...verDocumentos} revision>
      {revision.estado === "rechazado" ? "Ver el rechazado" : "Ver el que está en revisión"}
    </VerDocumento>
  ) : null;
  // Lo verificado ya no se toca desde la tienda (ver arriba).
  const puedeReemplazar = Boolean(onUpload) && (!verificado || permitirCorregir);
  // La revisión va primero: si la tienda reemplazó un documento ya
  // completado y el nuevo cayó en revisión (o Aviva lo rechazó), eso es lo
  // que necesita ver, no el documento anterior.
  if (enRevision(revision)) {
    return (
      <div className="cell-upload-done">
        <span className="cell-review" title="El equipo de Aviva está revisando este documento">
          En revisión
        </span>
        {verRevision}
        {verVigente}
        {puedeReemplazar && (
          <button type="button" className="accion-fila" onClick={onUpload}>
            <IconoSubir />
            Reemplazar
          </button>
        )}
      </div>
    );
  }
  // Sobre un documento ya verificado, el rechazo de un reemplazo no le pide
  // nada a la tienda: el verificado sigue vigente.
  const rechazo =
    revision?.estado === "rechazado" && (!verificado || permitirCorregir) ? (
      <span className="cell-rejected" title={revision.comentario}>
        Hubo un problema con el documento
        {revision.comentario ? `: ${revision.comentario}` : ""}. Vuelve a subirlo.
      </span>
    ) : null;
  if (estatus === "completado") {
    const pill = (
      <span className="cell-done">
        <span className="cell-done__check" aria-hidden>
          ✓
        </span>
        {formatDate(dateIso)}
      </span>
    );
    return (
      <div className="cell-upload-done">
        {archivo ? (
          <ArchivoLink
            dealId={archivo.dealId}
            tipo={archivo.tipo}
            className="cell-done-link link-button"
            title="Ver archivo"
          >
            {pill}
          </ArchivoLink>
        ) : (
          pill
        )}
        {verVigente}
        {rechazo}
        {rechazo && verRevision}
        {puedeReemplazar && (
          <button type="button" className="accion-fila" onClick={onUpload}>
            <IconoSubir />
            Corregir documento
          </button>
        )}
      </div>
    );
  }
  if (!onUpload) {
    if (!rechazo && !verVigente) return <span className="cell-pending">Pendiente</span>;
    return (
      <div className="cell-upload-done">
        {rechazo ?? <span className="cell-pending">Pendiente</span>}
        {rechazo && verRevision}
        {verVigente}
      </div>
    );
  }
  if (rechazo) {
    return (
      <div className="cell-upload-done">
        {rechazo}
        {verRevision}
        {verVigente}
        <button type="button" className="upload-button" onClick={onUpload}>
          <span aria-hidden>↑</span> Subir otro
        </button>
      </div>
    );
  }
  if (verVigente) {
    return (
      <div className="cell-upload-done">
        {verVigente}
        <button type="button" className="accion-fila" onClick={onUpload}>
          <IconoSubir />
          {ctaLabel}
        </button>
      </div>
    );
  }
  if (antesDeEntregar) {
    return (
      <div className="cell-upload-done">
        <span className="cell-pending" title="El comprobante se sube cuando el cliente ya recibió su material.">
          Se sube al entregar
        </span>
        <button type="button" className="link-button link-button--muted" onClick={onUpload}>
          Subir ya
        </button>
      </div>
    );
  }
  if (historica) {
    return (
      <button type="button" className="link-button link-button--muted" onClick={onUpload}>
        Subir si aplica
      </button>
    );
  }
  return (
    <button type="button" className="upload-button" onClick={onUpload}>
      <span aria-hidden>↑</span> {ctaLabel}
    </button>
  );
}

const ETIQUETA_VERIFICACION: Record<VerificacionDocumento["estado"], string> = {
  aprobado: "Verificado",
  revisar: "Revisar",
  rechazado: "No pasó la verificación",
  "no-verificado": "Sin verificar",
};

/** Solo en la vista del admin: qué dijo la verificación con Claude del documento. Los motivos van en el title. */
function VerificacionTag({ v }: { v?: VerificacionDocumento }) {
  if (!v) return null;
  const detalle = [...v.motivos, ...(v.errorTecnico ? [`Error: ${v.errorTecnico}`] : [])].join("\n");
  return (
    <span className={`tag-verificacion tag-verificacion--${v.estado}`} title={detalle || undefined}>
      {ETIQUETA_VERIFICACION[v.estado]}
    </span>
  );
}

/**
 * A column header that toggles sort on click. Both arrows shown faint
 * until this column is the active one, then the active direction lights
 * up — so the sortability of every column is visible without hovering,
 * which matters on a touchscreen.
 */
function SortableHeader({
  sortKey,
  children,
  sort,
  onSort,
  className,
}: {
  sortKey: SortKey;
  children: React.ReactNode;
  sort?: SortState | null;
  onSort?: (key: SortKey) => void;
  className?: string;
}) {
  if (!onSort) return <th className={className}>{children}</th>;
  const activo = sort?.key === sortKey ? sort.dir : null;
  return (
    <th className={className}>
      <button
        type="button"
        className={`sort-header${activo ? ` sort-header--${activo}` : ""}`}
        onClick={() => onSort(sortKey)}
      >
        {children}
        <span className="sort-header__arrows" aria-hidden>
          <span className="sort-header__arrow sort-header__arrow--up">▲</span>
          <span className="sort-header__arrow sort-header__arrow--down">▼</span>
        </span>
      </button>
    </th>
  );
}

/**
 * Tabla de estatus (sección 5.1): una fila por solicitud (deal) del
 * concesionario. Cada fila que tenga cotización o comprobante pendiente
 * expone un botón que abre el modal correspondiente para ese deal.
 *
 * Nine columns don't fit most screens, so the table scrolls sideways with
 * the client's name pinned — that name is what a store navigates by, and
 * losing it mid-scroll made the other columns unreadable.
 */
export function DealsTable({
  deals,
  labels,
  rolloutPorTienda = {},
  concesionarioNombres,
  sort,
  onSort,
  onUploadCotizacion,
  onUploadComprobante,
  onValidarCodigo,
  mostrarVerificacion = false,
  permitirCorregir = false,
  verDocumentos = false,
  origenDisposicion,
  onAvisoDesembolso,
  notaCliente,
}: {
  deals: PayDeskDeal[];
  /** From the admin's Etiquetas config. Falls back to DEFAULT_LABELS for any missing key. */
  labels?: FieldLabels;
  /** Rollout cutoff per store. Deals approved before their store's cutoff are shown but never demanded. */
  rolloutPorTienda?: RolloutMap;
  /**
   * De dónde sale la fecha de disposición (ver /admin/etapas). Con
   * `paydesk`, la tienda es quien la marca al confirmar la venta, y el
   * "Pendiente" se lo dice al pasar el cursor; con `hubspot` depende de
   * Aviva, así que no hay nada que pedirle.
   */
  origenDisposicion?: OrigenDisposicion;
  /**
   * concesionarioId → store name. A signed-in user can have more than one
   * store, so the list is a combined view across all of them — the
   * "Tienda" column (and its ability to distinguish rows) only earns its
   * place once there's more than one to distinguish. Omit for the
   * single-store admin preview, which doesn't need it.
   */
  concesionarioNombres?: Record<string, string>;
  /** Current sort, or null/omitted for none. Pass alongside onSort to make headers clickable. */
  sort?: SortState | null;
  /** Sorting the *unpaginated* set is the caller's job — this only reports which column was clicked. Omit both to render plain, unsortable headers. */
  onSort?: (key: SortKey) => void;
  /** Omit both to render a read-only table (no upload buttons) — used by the admin preview. */
  onUploadCotizacion?: (dealId: string) => void;
  onUploadComprobante?: (dealId: string) => void;
  /** Abre la ventana de validación del vale desde la fila. Omitir para una tabla de solo lectura. */
  onValidarCodigo?: (dealId: string) => void;
  /** Vista del admin: muestra el resultado de la verificación de cada documento. La tienda no lo ve. */
  mostrarVerificacion?: boolean;
  /** Vista del admin: permite reemplazar documentos ya verificados. La tienda no puede. */
  permitirCorregir?: boolean;
  /** Vista del admin: botones para abrir cada documento, también el que está en revisión o se rechazó. */
  verDocumentos?: boolean;
  /**
   * Vista del admin: reenvía a Slack el aviso de "listo para desembolso"
   * de una solicitud con comprobante verificado. Omitir en la tienda.
   */
  onAvisoDesembolso?: (dealId: string) => void;
  /** Una línea bajo el nombre del cliente: qué espera y desde cuándo (tienda), o número de solicitud y pendiente (admin). */
  notaCliente?: (deal: PayDeskDeal) => ReactNode;
}) {
  const l = { ...DEFAULT_LABELS, ...labels };
  const mostrarTienda = Object.keys(concesionarioNombres ?? {}).length > 1;
  // Etapas que el admin agregó: cada una es una columna de fecha más.
  const etapasExtra = getEtapas().filter((e) => e.tipo === "personalizada");

  if (deals.length === 0) {
    return (
      <div className="empty-state">
        <span className="empty-state__icon" aria-hidden>
          📋
        </span>
        <p className="empty-state__title">Nada que mostrar aquí</p>
        <p className="empty-state__hint">
          No hay solicitudes que coincidan. Prueba con otro filtro, o espera a
          que Aviva registre los créditos de tus clientes.
        </p>
      </div>
    );
  }

  return (
    <div className="deals-table-wrapper">
      <table className="deals-table">
        <thead>
          <tr>
            <SortableHeader sortKey="cliente" sort={sort} onSort={onSort} className="col-sticky">
              {l.cliente}
            </SortableHeader>
            {mostrarTienda && (
              <SortableHeader sortKey="tienda" sort={sort} onSort={onSort}>
                Tienda
              </SortableHeader>
            )}
            <SortableHeader sortKey="avance" sort={sort} onSort={onSort}>
              Avance
            </SortableHeader>
            <SortableHeader sortKey="fechaSolicitud" sort={sort} onSort={onSort}>
              {l.fechaSolicitud}
            </SortableHeader>
            <SortableHeader sortKey="montoAprobado" sort={sort} onSort={onSort} className="col-num">
              {l.montoAprobado}
            </SortableHeader>
            <SortableHeader sortKey="estatusKyc" sort={sort} onSort={onSort}>
              {l.estatusKyc}
            </SortableHeader>
            <SortableHeader sortKey="cotizacion" sort={sort} onSort={onSort}>
              {l.cotizacionEstatus}
            </SortableHeader>
            <SortableHeader sortKey="creditoLiberadoFecha" sort={sort} onSort={onSort}>
              {l.creditoLiberadoFecha}
            </SortableHeader>
            <SortableHeader sortKey="disposicionCreditoFecha" sort={sort} onSort={onSort}>
              {l.disposicionCreditoFecha}
            </SortableHeader>
            <SortableHeader sortKey="comprobante" sort={sort} onSort={onSort}>
              {l.comprobanteEntregaEstatus}
            </SortableHeader>
            <SortableHeader sortKey="desembolsoFecha" sort={sort} onSort={onSort}>
              {l.desembolsoFecha}
            </SortableHeader>
            {etapasExtra.map((e) => (
              <th key={e.id}>{e.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {deals.map((deal) => {
            const historica = scopeOf(deal, rolloutPorTienda) === "historica";
            return (
            <tr key={deal.dealId} className={historica ? "row--historica" : undefined}>
              <td data-label={l.cliente} className="col-sticky cell-cliente">
                {deal.cliente ?? "—"}
                {historica && (
                  <span
                    className="tag-historica"
                    title="Cerró antes de que tu tienda empezara a usar Paydesk — no tienes que subir nada."
                  >
                    Anterior
                  </span>
                )}
                {notaCliente && <div className="cell-cliente__nota">{notaCliente(deal)}</div>}
              </td>
              {mostrarTienda && (
                <td data-label="Tienda" className="cell-tienda">
                  {(deal.concesionarioId && concesionarioNombres?.[deal.concesionarioId]) ?? "—"}
                </td>
              )}
              <td data-label="Avance" className="cell-avance">
                <ProgressMeter deal={deal} />
              </td>
              <td data-label={l.fechaSolicitud}>{formatDate(deal.fechaSolicitud)}</td>
              <td data-label={l.montoAprobado} className="col-num">{formatCurrency(deal.montoAprobado)}</td>
              <td data-label={l.estatusKyc}>
                <DateCell iso={deal.estatusKyc} />
              </td>
              <td data-label={l.cotizacionEstatus} className="cell-doc">
                <UploadCell
                  estatus={deal.cotizacionEstatus}
                  revision={deal.cotizacionRevision}
                  dateIso={deal.cotizacionFechaEntregaAcordada}
                  archivo={
                    deal.cotizacionPath || deal.cotizacionUrl
                      ? { dealId: deal.dealId, tipo: "cotizacion" }
                      : null
                  }
                  ctaLabel="Subir cotización"
                  historica={historica}
                  permitirCorregir={permitirCorregir}
                  verDocumentos={verDocumentos ? { dealId: deal.dealId, tipo: "cotizacion" } : null}
                  onUpload={
                    onUploadCotizacion
                      ? () => onUploadCotizacion(deal.dealId)
                      : undefined
                  }
                />
                {mostrarVerificacion && <VerificacionTag v={deal.cotizacionOcr} />}
              </td>
              <td data-label={l.creditoLiberadoFecha}>
                <CreditoLiberadoCell
                  iso={deal.creditoLiberadoFecha}
                  ventaConfirmada={Boolean(
                    deal.disposicionPaydeskFecha || deal.disposicionCreditoFecha || deal.desembolsoFecha,
                  )}
                  onValidar={
                    onValidarCodigo ? () => onValidarCodigo(deal.dealId) : undefined
                  }
                />
              </td>
              <td data-label={l.disposicionCreditoFecha}>
                <DateCell
                  iso={deal.disposicionCreditoFecha}
                  ayudaPendiente={
                    origenDisposicion === "paydesk"
                      ? "Se marca cuando confirmes la venta con el código del cliente (“Validar código”)."
                      : undefined
                  }
                />
              </td>
              <td data-label={l.comprobanteEntregaEstatus} className="cell-doc">
                <UploadCell
                  estatus={deal.comprobanteEntregaEstatus}
                  revision={deal.comprobanteRevision}
                  dateIso={deal.comprobanteFechaEntrega}
                  archivo={
                    deal.comprobantePath || deal.comprobanteUrl
                      ? { dealId: deal.dealId, tipo: "comprobante" }
                      : null
                  }
                  ctaLabel="Subir comprobante"
                  historica={historica}
                  antesDeEntregar={!historica && !ventaHecha(deal)}
                  permitirCorregir={permitirCorregir}
                  verDocumentos={verDocumentos ? { dealId: deal.dealId, tipo: "comprobante" } : null}
                  onUpload={
                    onUploadComprobante
                      ? () => onUploadComprobante(deal.dealId)
                      : undefined
                  }
                />
                {mostrarVerificacion && <VerificacionTag v={deal.comprobanteOcr} />}
                {onAvisoDesembolso && deal.comprobanteEntregaEstatus === "completado" && (
                  <button
                    type="button"
                    className="accion-fila"
                    title="Reenvía al canal de Slack el aviso de que esta solicitud está lista para desembolso"
                    onClick={() => onAvisoDesembolso(deal.dealId)}
                  >
                    <IconoSlack />
                    Avisar en Slack
                  </button>
                )}
              </td>
              <td data-label={l.desembolsoFecha}>
                <DateCell iso={deal.desembolsoFecha} />
              </td>
              {etapasExtra.map((e) => (
                <td data-label={e.label} key={e.id}>
                  <DateCell iso={deal.etapasExtra?.[e.id] ?? null} />
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
