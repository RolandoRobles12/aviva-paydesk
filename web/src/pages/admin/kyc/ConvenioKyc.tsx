import { useCallback, useEffect, useState } from "react";
import { Badge, Card, Cargando, Notice } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { llamar, mensajeError } from "../../../kyc/api";
import type { Expediente } from "../../../kyc/tipos";
import { abrirArchivo } from "./RevisionKyc";

type Accion = (fn: string, datos: object, ok: string) => Promise<boolean>;

interface Vista {
  variables: { id: string; etiqueta: string; obligatoria: boolean; multilinea?: boolean; calculado: string; valor: string; editado: boolean }[];
  firmantes: { nombre: string; email: string; rol: "concesionario" | "aviva"; cargo?: string }[];
  ambiente: string;
  modelo: string;
  problemas: string[];
}

const ESTADO_FIRMA: Record<string, string> = { new: "Pendiente", "link-opened": "Abrió el enlace", signed: "Firmó" };

/**
 * La Carátula del convenio: sale de lo que capturó el concesionario y de lo
 * que se leyó del acta y del poder. Legal corrige lo que haga falta y la
 * manda a ZapSign; después aquí se ve quién ya firmó.
 */
export function ConvenioKyc({ exp, accion, ocupado }: { exp: Expediente; accion: Accion; ocupado: string | null }) {
  const [vista, setVista] = useState<Vista | null>(null);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const v = await llamar<Vista>("adminKycVistaConvenio", { expedienteId: exp.id });
      setVista(v);
      setValores(Object.fromEntries(v.variables.map((x) => [x.id, x.valor])));
    } catch (e) {
      setError(mensajeError(e));
    }
  }, [exp.id]);
  useEffect(() => {
    void cargar();
  }, [cargar, exp.estado]);

  if (error) return <Notice tono="error">{error}</Notice>;
  if (!vista) return <Cargando />;

  const zs = exp.contrato?.zapsign;
  const enviado = ["contrato_enviado", "firmado"].includes(exp.estado);
  const puedePreparar = ["aprobado", "contrato_rechazado"].includes(exp.estado);
  const correcciones = () =>
    Object.fromEntries(vista.variables.filter((v) => valores[v.id]?.trim() && valores[v.id].trim() !== v.calculado).map((v) => [v.id, valores[v.id].trim()]));
  const guardar = async () => {
    const ok = await accion("adminKycGuardarConvenio", { expedienteId: exp.id, variables: correcciones() }, "Datos del convenio guardados.");
    if (ok) await cargar();
    return ok;
  };

  return (
    <>
      {!enviado && !puedePreparar && <Notice>El convenio se envía cuando Legal aprueba el expediente. Mientras, aquí ves cómo quedaría la Carátula.</Notice>}
      {vista.ambiente === "simulado" && (
        <Notice tono="warn" titulo="ZapSign en modo simulado">
          Nada se envía a ZapSign. Un super admin lo cambia en Configuración → Expedientes KYC → Convenio cuando la cuenta esté lista.
        </Notice>
      )}

      {zs && (
        <Card
          titulo="Firmas en ZapSign"
          acciones={
            <span className="adm-page-head__acciones">
              <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" disabled={ocupado !== null} onClick={() => accion("adminKycSincronizarConvenio", { expedienteId: exp.id }, "Estado actualizado.")}>
                Actualizar estado
              </button>
              {zs.ambiente === "simulado" && exp.estado === "contrato_enviado" && (
                <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" disabled={ocupado !== null} onClick={() => accion("adminKycSimularFirma", { expedienteId: exp.id }, "Firma simulada.")}>
                  Simular que todos firmaron
                </button>
              )}
              {exp.contrato?.archivoFirmado && (
                <button type="button" className="adm-btn adm-btn--primario adm-btn--chico" onClick={() => abrirArchivo(exp.id, { path: exp.contrato!.archivoFirmado })}>
                  Convenio firmado
                </button>
              )}
            </span>
          }
        >
          <ul className="adm-personas">
            {zs.firmantes.map((f) => (
              <li key={f.token} className="adm-persona">
                <span className="adm-persona__info">
                  <strong>{f.nombre}</strong> · {f.rol === "aviva" ? "Aviva" : "Concesionario"}
                  <span className="adm-persona__correo">{f.email}</span>
                </span>
                <span className="adm-persona__acciones">
                  <Badge tono={f.estado === "signed" ? "ok" : "neutro"}>{ESTADO_FIRMA[f.estado] ?? f.estado}</Badge>
                  {f.estado !== "signed" && (
                    <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" onClick={() => navigator.clipboard.writeText(f.signUrl)}>
                      Copiar enlace de firma
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        titulo="Carátula del convenio"
        descripcion={`Modelo ${vista.modelo === "tablet" ? "MODELO 2.0 (equipo tablet)" : "estándar"}. Corrige lo que haga falta antes de enviar.`}
      >
        {vista.problemas.length > 0 && !enviado && (
          <Notice tono="warn" titulo="Antes de enviar">
            <ul>
              {vista.problemas.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Notice>
        )}
        {vista.variables.map((v) => (
          <label key={v.id} className="adm-field">
            <span className="adm-field__label">
              {v.etiqueta}
              {v.obligatoria ? " *" : ""}
            </span>
            <textarea rows={v.multilinea ? 3 : 1} disabled={!puedePreparar} value={valores[v.id] ?? ""} onChange={(e) => setValores((x) => ({ ...x, [v.id]: e.target.value }))} />
            <span className="adm-field__ayuda">{valores[v.id] !== v.calculado && v.calculado ? `Calculado: ${v.calculado}` : `Variable {{${v.id}}}`}</span>
          </label>
        ))}
        <h3>Firmantes, en este orden</h3>
        <ol>
          {vista.firmantes.map((f) => (
            <li key={f.email}>
              {f.nombre} · {f.email} ({f.rol === "aviva" ? "Aviva" : "Concesionario"}
              {f.cargo ? `, ${f.cargo}` : ""})
            </li>
          ))}
        </ol>
        {puedePreparar && (
          <div className="adm-page-head__acciones">
            <button type="button" className="adm-btn adm-btn--secundario" disabled={ocupado !== null} onClick={guardar}>
              Guardar cambios
            </button>
            <button type="button" className="adm-btn adm-btn--primario" disabled={vista.problemas.length > 0} onClick={() => setConfirmar(true)}>
              Enviar a firma
            </button>
          </div>
        )}
      </Card>

      {confirmar && (
        <Modal onClose={() => setConfirmar(false)} className="modal-panel--tienda">
          <div className="adm-modal">
            <header className="adm-modal__cabeza">
              <h3>Enviar el convenio a firma</h3>
            </header>
            <div className="adm-modal__cuerpo">
              <p>
                Se crea el documento en ZapSign ({vista.ambiente}) con estos datos y cada firmante recibe su enlace por correo. Después ya no se pueden cambiar los datos
                sin cancelar el documento.
              </p>
            </div>
            <footer className="adm-modal__pie">
              <button type="button" className="adm-btn adm-btn--secundario" onClick={() => setConfirmar(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="adm-btn adm-btn--primario"
                disabled={ocupado !== null}
                onClick={async () => {
                  if ((await guardar()) && (await accion("adminKycEnviarConvenio", { expedienteId: exp.id }, "Convenio enviado a firma."))) setConfirmar(false);
                  await cargar();
                }}
              >
                Enviar
              </button>
            </footer>
          </div>
        </Modal>
      )}
    </>
  );
}
