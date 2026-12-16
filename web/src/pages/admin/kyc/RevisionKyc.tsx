import { useRef, useState } from "react";
import { Badge, Card, Detalles, Notice } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { llamar, mensajeError, subirDocumentoKycAdmin } from "../../../kyc/api";
import { ListaChecks, fechaCorta } from "../../../kyc/componentes";
import { slotsAplicables, type SlotDocumento } from "../../../kyc/requisitos";
import { NOMBRE_ESTADO_DOC, type DocumentoSubido, type EstadoDocumento } from "../../../kyc/tipos";
import { DatosExtraidos } from "./DatosExtraidos";
import type { DetalleKyc } from "./ExpedienteKycPage";

type Accion = (fn: string, datos: object, ok: string) => Promise<boolean>;

const TONO_DOC: Record<EstadoDocumento, "ok" | "warn" | "error" | "neutro"> = {
  procesando: "neutro",
  leido: "neutro",
  lectura_manual: "warn",
  aprobado: "ok",
  rechazado: "error",
};

export async function abrirArchivo(expedienteId: string, opts: { slotId?: string; path?: string }) {
  // La pestaña se abre antes de pedir la liga, para que el navegador no la bloquee.
  const w = window.open("", "_blank");
  try {
    const { url } = await llamar<{ url: string }>("adminKycUrlArchivo", { expedienteId, ...opts });
    if (w) w.location.href = url;
    else window.location.href = url;
  } catch (err) {
    w?.close();
    window.alert(mensajeError(err));
  }
}

/** La revisión de Legal: cada documento con lo que se leyó y lo que dijeron las reglas, y la decisión. */
export function RevisionKyc({ detalle, accion, ocupado, recargar }: { detalle: DetalleKyc; accion: Accion; ocupado: string | null; recargar: () => Promise<void> }) {
  const exp = detalle.expediente;
  const [devolver, setDevolver] = useState(false);
  const [aprobar, setAprobar] = useState(false);
  if (!exp.tipoPersona) return <Notice>El concesionario todavía no elige su tipo de persona.</Notice>;

  const porSlot = new Map(detalle.documentos.map((d) => [d.slotId, d]));
  const slots = slotsAplicables(detalle.catalogo, exp.tipoPersona, exp.respuestas ?? {});
  const secciones = [...detalle.catalogo.secciones]
    .sort((a, b) => a.orden - b.orden)
    .map((s) => ({ ...s, slots: slots.filter((x) => x.documento.seccion === s.id) }))
    .filter((s) => s.slots.length);
  const editable = !["contrato_enviado", "firmado", "cancelado"].includes(exp.estado) || (exp.estado === "firmado" && !!exp.actualizacion?.slots?.length);
  const rechazados = detalle.documentos.filter((d) => d.estado === "rechazado").length;

  return (
    <>
      {exp.comentarioConcesionario && <Notice titulo="Comentario del concesionario">{exp.comentarioConcesionario}</Notice>}
      {(exp.checks?.length ?? 0) > 0 && (
        <Card titulo="Validaciones del expediente">
          <ListaChecks checks={exp.checks} />
        </Card>
      )}
      {secciones.map((s) => (
        <Card key={s.id} titulo={s.titulo}>
          {s.slots.map((slot) => (
            <DocumentoRevision key={slot.slotId} expedienteId={exp.id} slot={slot} doc={porSlot.get(slot.slotId)} editable={editable} accion={accion} recargar={recargar} />
          ))}
        </Card>
      ))}

      {["en_revision", "aprobado", "contrato_rechazado"].includes(exp.estado) && (
        <div className="adm-barra-guardar adm-barra-guardar--cambios">
          <span className="adm-barra-guardar__texto">
            {exp.estado === "en_revision" ? "Cuando termines de revisar, aprueba el expediente o devuélvelo para corregir." : "Puedes devolver el expediente si algo cambió."}
          </span>
          <span className="adm-page-head__acciones">
            <button type="button" className="adm-btn adm-btn--secundario" onClick={() => setDevolver(true)}>
              Devolver para corregir{rechazados ? ` (${rechazados})` : ""}
            </button>
            {exp.estado === "en_revision" && (
              <button type="button" className="adm-btn adm-btn--primario" disabled={rechazados > 0} onClick={() => setAprobar(true)}>
                Aprobar expediente
              </button>
            )}
          </span>
        </div>
      )}

      {devolver && (
        <DevolverModal
          rechazados={rechazados}
          onClose={() => setDevolver(false)}
          enviar={(comentario, reabrirTodo) => accion("adminKycDevolver", { expedienteId: exp.id, comentario, reabrirTodo }, "Se devolvió el expediente y se avisó al concesionario.")}
          ocupado={ocupado === "adminKycDevolver"}
        />
      )}
      {aprobar && (
        <Modal onClose={() => setAprobar(false)} className="modal-panel--tienda">
          <form
            className="adm-modal"
            onSubmit={async (e) => {
              e.preventDefault();
              const comentario = (new FormData(e.currentTarget).get("comentario") as string) || undefined;
              if (await accion("adminKycAprobar", { expedienteId: exp.id, comentario }, "Expediente aprobado. Los documentos se guardaron en Drive.")) setAprobar(false);
            }}
          >
            <header className="adm-modal__cabeza">
              <h3>Aprobar expediente</h3>
            </header>
            <div className="adm-modal__cuerpo">
              {exp.resumen?.semaforo !== "verde" && (
                <Notice tono="warn" titulo={`El semáforo está en ${exp.resumen?.semaforo}`}>
                  Hay {exp.resumen?.errores ?? 0} error(es) y {exp.resumen?.avisos ?? 0} aviso(s) sin resolver. Al aprobar, confirmas que los revisaste.
                </Notice>
              )}
              <p>Los documentos que no hayas marcado se aprueban, se guardan en la carpeta de la tienda en Drive y se habilita el envío del convenio.</p>
              <label className="adm-field">
                <span className="adm-field__label">Comentario (opcional)</span>
                <textarea name="comentario" rows={3} maxLength={2000} />
              </label>
            </div>
            <footer className="adm-modal__pie">
              <button type="button" className="adm-btn adm-btn--secundario" onClick={() => setAprobar(false)}>
                Cancelar
              </button>
              <button type="submit" className="adm-btn adm-btn--primario" disabled={ocupado === "adminKycAprobar"}>
                {ocupado === "adminKycAprobar" ? "Aprobando..." : "Aprobar"}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}

function DocumentoRevision({
  expedienteId,
  slot,
  doc,
  editable,
  accion,
  recargar,
}: {
  expedienteId: string;
  slot: SlotDocumento;
  doc?: DocumentoSubido;
  editable: boolean;
  accion: Accion;
  recargar: () => Promise<void>;
}) {
  const [rechazo, setRechazo] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const titulo = slot.personaNombre ? `${slot.documento.nombre}: ${slot.personaNombre}` : slot.documento.nombre;
  const decidir = (decision: "aprobado" | "rechazado" | "pendiente", motivo?: string) =>
    accion("adminKycRevisarDocumento", { expedienteId, slotId: slot.slotId, decision, motivo }, decision === "pendiente" ? "Se quitó la revisión." : `Documento ${decision}.`);

  async function subirEnNombre(lista: FileList | null) {
    if (!lista?.length) return;
    setSubiendo(true);
    setError(null);
    try {
      await subirDocumentoKycAdmin(expedienteId, slot.slotId, [...lista]);
      await recargar();
    } catch (e) {
      setError(mensajeError(e));
    } finally {
      setSubiendo(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="adm-fila">
      <div className="adm-fila__principal">
        <strong>{titulo}</strong>
        <Badge tono={slot.aplicabilidad === "obligatorio" ? "ok" : "neutro"}>{slot.aplicabilidad === "obligatorio" ? "Obligatorio" : "Opcional"}</Badge>
        {doc ? <Badge tono={TONO_DOC[doc.estado]}>{NOMBRE_ESTADO_DOC[doc.estado]}</Badge> : <Badge tono="warn">Sin subir</Badge>}
        <span className="adm-fila__acciones">
          {doc && (
            <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" onClick={() => abrirArchivo(expedienteId, { slotId: slot.slotId })}>
              Ver archivo
            </button>
          )}
          {doc && editable && doc.estado !== "procesando" && doc.estado !== "aprobado" && (
            <button type="button" className="adm-btn adm-btn--primario adm-btn--chico" onClick={() => decidir("aprobado")}>
              Aprobar
            </button>
          )}
          {doc && editable && doc.estado !== "procesando" && doc.estado !== "rechazado" && (
            <button type="button" className="adm-btn adm-btn--peligro adm-btn--chico" onClick={() => setRechazo(true)}>
              Rechazar
            </button>
          )}
          {doc && editable && (doc.estado === "aprobado" || doc.estado === "rechazado") && (
            <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" onClick={() => decidir("pendiente")}>
              Deshacer
            </button>
          )}
          {editable && (
            <>
              <input ref={input} type="file" multiple accept="application/pdf,image/*" hidden onChange={(e) => subirEnNombre(e.target.files)} />
              <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" disabled={subiendo} onClick={() => input.current?.click()} title="Subir en nombre del concesionario">
                {subiendo ? "Subiendo..." : doc ? "Reemplazar" : "Subir"}
              </button>
            </>
          )}
        </span>
      </div>
      {doc && (
        <div className="adm-fila__extra">
          <p className="adm-field__ayuda">
            {doc.archivo.nombre} · {fechaCorta(doc.archivo.subidoEl, true)}
            {doc.revision && ` · ${doc.revision.decision === "aprobado" ? "Aprobado" : "Rechazado"} por ${doc.revision.por}`}
          </p>
          {doc.revision?.decision === "rechazado" && doc.revision.motivo && <Notice tono="error" titulo="Motivo del rechazo">{doc.revision.motivo}</Notice>}
          {doc.ocr?.error && <Notice tono="warn" titulo="Lectura manual">{doc.ocr.error}</Notice>}
          <ListaChecks checks={doc.checks ?? []} />
          {doc.ocr?.extraido && (
            <Detalles resumen="Datos leídos del documento">
              <DatosExtraidos datos={doc.ocr.extraido} />
              <p className="adm-field__ayuda">Leído con {doc.ocr.modelo}</p>
            </Detalles>
          )}
          {!!doc.archivosAnteriores?.length && (
            <Detalles resumen={`Versiones anteriores (${doc.archivosAnteriores.length})`}>
              <ul>
                {doc.archivosAnteriores.map((a) => (
                  <li key={a.path}>
                    <button type="button" className="adm-btn adm-btn--texto adm-btn--chico" onClick={() => abrirArchivo(expedienteId, { path: a.path })}>
                      {a.nombre}
                    </button>{" "}
                    reemplazado {fechaCorta(a.reemplazadoEl, true)}
                  </li>
                ))}
              </ul>
            </Detalles>
          )}
        </div>
      )}
      {error && <Notice tono="error">{error}</Notice>}
      {rechazo && (
        <Modal onClose={() => setRechazo(false)} className="modal-panel--tienda">
          <form
            className="adm-modal"
            onSubmit={async (e) => {
              e.preventDefault();
              const motivo = String(new FormData(e.currentTarget).get("motivo") ?? "");
              if (await decidir("rechazado", motivo)) setRechazo(false);
            }}
          >
            <header className="adm-modal__cabeza">
              <h3>Rechazar: {titulo}</h3>
              <p className="adm-field__ayuda">El concesionario lee este motivo para corregirlo.</p>
            </header>
            <div className="adm-modal__cuerpo">
              <label className="adm-field">
                <span className="adm-field__label">Motivo</span>
                <textarea name="motivo" required minLength={5} rows={3} maxLength={1000} placeholder="Ej. La opinión del SAT es de julio; necesitamos una de los últimos 3 meses." />
              </label>
            </div>
            <footer className="adm-modal__pie">
              <button type="button" className="adm-btn adm-btn--secundario" onClick={() => setRechazo(false)}>
                Cancelar
              </button>
              <button type="submit" className="adm-btn adm-btn--peligro">
                Rechazar
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}

function DevolverModal({ rechazados, onClose, enviar, ocupado }: { rechazados: number; onClose: () => void; enviar: (comentario: string, reabrirTodo: boolean) => Promise<boolean>; ocupado: boolean }) {
  const [comentario, setComentario] = useState("");
  const [reabrirTodo, setReabrirTodo] = useState(false);
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await enviar(comentario, reabrirTodo)) onClose();
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>Devolver al concesionario</h3>
          <p className="adm-field__ayuda">
            {rechazados
              ? `Recibirá un correo con los ${rechazados} documento(s) rechazados y sus motivos, y solo podrá reemplazar esos.`
              : "Rechaza al menos un documento con su motivo, o reabre todo el expediente."}
          </p>
        </header>
        <div className="adm-modal__cuerpo">
          <label className="adm-field">
            <span className="adm-field__label">Comentario general (opcional)</span>
            <textarea rows={3} maxLength={2000} value={comentario} onChange={(e) => setComentario(e.target.value)} />
          </label>
          <label className="adm-switch">
            <input type="checkbox" checked={reabrirTodo} onChange={(e) => setReabrirTodo(e.target.checked)} />
            Reabrir todo el expediente (podrá cambiar también sus datos)
          </label>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--peligro" disabled={ocupado || (!rechazados && !reabrirTodo)}>
            Devolver y avisar
          </button>
        </footer>
      </form>
    </Modal>
  );
}
