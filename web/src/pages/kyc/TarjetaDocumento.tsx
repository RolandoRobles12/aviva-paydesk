import { useRef, useState } from "react";
import { prepararArchivo } from "../../lib/imagenes";
import { mensajeError, subirDocumentoKyc } from "../../kyc/api";
import type { SlotDocumento } from "../../kyc/requisitos";
import type { DocumentoVista, VistaFormulario } from "../../kyc/tipos";
import { Aviso, ListaChecks } from "../../kyc/componentes";

const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const MAX_ARCHIVOS = 5;

/**
 * Un documento por subir y lo que pasó con él: se está leyendo, lo que hay
 * que corregir, que espera revisión manual o que Legal lo rechazó (con el
 * motivo). Se pueden elegir varios archivos (los dos lados de la INE): el
 * servidor los une en un PDF.
 */
export function TarjetaDocumento({
  token,
  slot,
  doc,
  editable,
  puedeQuitar = true,
  onCambio,
  onQuitar,
  llena,
}: {
  token: string;
  slot: SlotDocumento;
  doc?: DocumentoVista;
  editable: boolean;
  puedeQuitar?: boolean;
  onCambio: (v: VistaFormulario) => void;
  onQuitar?: (slotId: string) => Promise<void>;
  /** Los datos del formulario que se llenan solos con este documento. */
  llena?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camara = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function subir(lista: FileList | null) {
    if (!lista?.length) return;
    setError(null);
    setSubiendo(true);
    try {
      const archivos = await Promise.all([...lista].slice(0, MAX_ARCHIVOS).map((f) => prepararArchivo(f)));
      onCambio(await subirDocumentoKyc(token, slot.slotId, archivos));
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setSubiendo(false);
      if (input.current) input.current.value = "";
      if (camara.current) camara.current.value = "";
    }
  }

  const titulo = slot.personaNombre ? `${slot.documento.nombre}: ${slot.personaNombre}` : slot.documento.nombre;
  const errores = doc?.checks.filter((c) => c.nivel === "error") ?? [];
  const estado = subiendo ? "subiendo" : !doc ? "vacio" : doc.estado;
  const borde = estado === "rechazado" || errores.length ? " kyc-doc--error" : estado === "leido" || estado === "aprobado" ? " kyc-doc--ok" : "";

  return (
    <article className={`kyc-doc${borde}`}>
      <div className="kyc-doc__cabeza">
        <div>
          <h3>{titulo}</h3>
          {slot.documento.descripcion && <p className="kyc-texto-suave">{slot.documento.descripcion}</p>}
          {llena && <p className="kyc-doc__llena">Con él llenamos: {llena}.</p>}
          {!!slot.documento.comoObtener?.pasos.length && (
            <details className="kyc-doc__como" open={errores.length > 0}>
              <summary>Cómo descargar este documento</summary>
              <ol>
                {slot.documento.comoObtener.pasos.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ol>
              {slot.documento.comoObtener.enlace?.startsWith("https://") && (
                <a className="kyc-btn kyc-btn--chico kyc-btn--secundario" href={slot.documento.comoObtener.enlace} target="_blank" rel="noopener noreferrer">
                  {slot.documento.comoObtener.textoEnlace || "Abrir la página"} ↗
                </a>
              )}
            </details>
          )}
        </div>
        <span className={`kyc-etiqueta${slot.aplicabilidad === "obligatorio" ? " kyc-etiqueta--obligatorio" : ""}`}>
          {slot.aplicabilidad === "obligatorio" ? "Obligatorio" : "Opcional"}
        </span>
      </div>

      {estado === "subiendo" && (
        <p className="kyc-doc__estado" role="status">
          Subiendo y revisando tu documento… puede tardar hasta un minuto.
        </p>
      )}
      {doc && estado !== "subiendo" && <p className="kyc-doc__archivo">Archivo: {doc.archivo.nombre}</p>}
      {estado === "rechazado" && doc?.motivoRechazo && (
        <Aviso tono="error" titulo="Legal pidió corregir este documento">
          {doc.motivoRechazo}
        </Aviso>
      )}
      {doc && (estado === "leido" || estado === "lectura_manual" || estado === "aprobado") && (
        <>
          {estado === "leido" && !errores.length && <p className="kyc-doc__estado kyc-doc__estado--ok">✓ Documento revisado</p>}
          {errores.length > 0 && <p className="kyc-doc__estado kyc-doc__estado--error">Hay que corregir este documento</p>}
          {estado === "aprobado" && <p className="kyc-doc__estado kyc-doc__estado--ok">Aprobado por Legal</p>}
          <ListaChecks checks={doc.checks} />
        </>
      )}
      {error && <Aviso tono="error">{error}</Aviso>}

      {editable && !subiendo && (
        <div className="kyc-acciones">
          <input ref={input} type="file" multiple accept={ACCEPT} className="kyc-oculto" tabIndex={-1} aria-hidden onChange={(e) => subir(e.target.files)} />
          <input ref={camara} type="file" accept="image/*" capture="environment" className="kyc-oculto" tabIndex={-1} aria-hidden onChange={(e) => subir(e.target.files)} />
          <button type="button" className={`kyc-btn kyc-btn--chico ${doc ? "kyc-btn--secundario" : "kyc-btn--primario"}`} onClick={() => input.current?.click()}>
            {doc ? "Reemplazar" : "Subir archivo"}
          </button>
          <button type="button" className="kyc-btn kyc-btn--chico kyc-btn--secundario kyc-solo-movil" onClick={() => camara.current?.click()}>
            Tomar foto
          </button>
          {doc && puedeQuitar && onQuitar && doc.estado !== "rechazado" && (
            <button type="button" className="kyc-btn kyc-btn--texto" onClick={() => onQuitar(slot.slotId).catch((e) => setError(mensajeError(e)))}>
              Quitar
            </button>
          )}
        </div>
      )}
    </article>
  );
}
