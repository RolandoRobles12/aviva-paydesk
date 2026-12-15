import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Cargando, EmptyState, Field, Notice, PageHeader } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { llamar, mensajeError } from "../../../kyc/api";
import { BarraAvance, SemaforoKyc, fechaCorta } from "../../../kyc/componentes";
import { nombreTienda, normalizarTelefono } from "../../../kyc/folio";
import { NOMBRE_ESTADO, NOMBRE_TIPO_PERSONA, type EstadoExpediente, type ExpedienteFila, type Semaforo } from "../../../kyc/tipos";

export const TONO_ESTADO: Record<EstadoExpediente, "ok" | "warn" | "error" | "neutro"> = {
  invitado: "neutro",
  en_captura: "neutro",
  en_revision: "warn",
  observado: "error",
  aprobado: "ok",
  contrato_enviado: "ok",
  firmado: "ok",
  contrato_rechazado: "error",
  cancelado: "neutro",
};

const FILTROS: { id: string; label: string; estados?: EstadoExpediente[] }[] = [
  { id: "revisar", label: "Por revisar", estados: ["en_revision"] },
  { id: "captura", label: "En captura", estados: ["invitado", "en_captura", "observado"] },
  { id: "firma", label: "En firma", estados: ["aprobado", "contrato_enviado", "contrato_rechazado"] },
  { id: "firmados", label: "Firmados", estados: ["firmado"] },
  { id: "todos", label: "Todos" },
];

/**
 * Expedientes KYC: uno por tienda. Lo que espera a Legal primero; el
 * semáforo dice si hay errores (rojo), avisos o algo pendiente (amarillo) o
 * si todo está en orden (verde).
 */
export function ExpedientesKycPage() {
  const [lista, setLista] = useState<ExpedienteFila[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState("revisar");
  const [semaforo, setSemaforo] = useState<Semaforo | "">("");
  const [q, setQ] = useState("");
  const [nuevo, setNuevo] = useState(false);

  useEffect(() => {
    llamar<{ expedientes: ExpedienteFila[] }>("adminKycListar")
      .then((r) => setLista(r.expedientes))
      .catch((e) => setError(mensajeError(e)));
  }, []);

  const conteo = useMemo(
    () => Object.fromEntries(FILTROS.map((f) => [f.id, (lista ?? []).filter((e) => (f.estados ? f.estados.includes(e.estado) : e.estado !== "cancelado")).length])),
    [lista],
  );
  const visibles = useMemo(() => {
    const f = FILTROS.find((x) => x.id === filtro);
    const term = q.trim().toLowerCase();
    return (lista ?? []).filter(
      (e) =>
        (f?.estados ? f.estados.includes(e.estado) : true) &&
        (!semaforo || e.resumen?.semaforo === semaforo) &&
        (!term || `${e.numeroTienda ?? ""} ${e.nombreTienda} ${e.ciudad} ${e.contacto?.nombre} ${e.nombre}`.toLowerCase().includes(term)),
    );
  }, [lista, filtro, semaforo, q]);

  return (
    <>
      <PageHeader
        titulo="Expedientes KYC"
        descripcion="Un expediente por tienda Construrama: el concesionario sube sus datos y documentos desde un enlace, Legal revisa y se firma el convenio."
        acciones={
          <button type="button" className="adm-btn adm-btn--primario" onClick={() => setNuevo(true)}>
            Nuevo expediente
          </button>
        }
      />
      <div className="adm-filtros">
        <div className="adm-checks" role="group" aria-label="Estado">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" className={`adm-check${filtro === f.id ? " adm-check--on" : ""}`} aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
              {f.label} ({conteo[f.id] ?? 0})
            </button>
          ))}
        </div>
        <select aria-label="Semáforo" value={semaforo} onChange={(e) => setSemaforo(e.target.value as Semaforo | "")}>
          <option value="">Cualquier semáforo</option>
          <option value="rojo">Rojo</option>
          <option value="amarillo">Amarillo</option>
          <option value="verde">Verde</option>
        </select>
        <input type="search" placeholder="Buscar tienda, ciudad, razón social…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" />
      </div>

      {error && <Notice tono="error">{error}</Notice>}
      {!lista && !error ? (
        <Cargando />
      ) : visibles.length === 0 ? (
        <EmptyState titulo="No hay expedientes aquí" icono="○">
          <p>Crea uno con «Nuevo expediente».</p>
        </EmptyState>
      ) : (
        <div className="adm-tabla-wrap">
          <table className="adm-tabla">
            <thead>
              <tr>
                <th>Semáforo</th>
                <th>Tienda</th>
                <th>Concesionario</th>
                <th>Estado</th>
                <th>Documentos</th>
                <th>Observaciones</th>
                <th>Actualizado</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((e) => (
                <tr key={e.id}>
                  <td>{e.resumen && <SemaforoKyc valor={e.resumen.semaforo} />}</td>
                  <td>
                    <Link to={`/admin/expedientes/${e.id}`}>
                      <strong>{nombreTienda(e)}</strong>
                    </Link>{" "}
                    {!e.numeroTienda && <Badge tono="neutro">Sin folio</Badge>}
                    <div className="adm-field__ayuda">
                      {e.ciudad} · {e.modelo === "tablet" ? "Modelo tablet" : "Modelo estándar"}
                    </div>
                  </td>
                  <td>
                    {e.nombre || e.contacto?.nombre || "—"}
                    <div className="adm-field__ayuda">{e.tipoPersona ? NOMBRE_TIPO_PERSONA[e.tipoPersona] : "Sin tipo de persona"}</div>
                  </td>
                  <td>
                    <Badge tono={TONO_ESTADO[e.estado]}>{NOMBRE_ESTADO[e.estado]}</Badge>
                  </td>
                  <td>
                    {e.resumen?.obligatoriosTotal ? (
                      <>
                        <BarraAvance valor={e.resumen.obligatoriosListos} max={e.resumen.obligatoriosTotal} />
                        <div className="adm-field__ayuda">
                          {e.resumen.obligatoriosListos} de {e.resumen.obligatoriosTotal}
                        </div>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {e.resumen?.errores ? `${e.resumen.errores} error(es)` : ""}
                    {e.resumen?.errores && e.resumen?.avisos ? " · " : ""}
                    {e.resumen?.avisos ? `${e.resumen.avisos} aviso(s)` : ""}
                    {!e.resumen?.errores && !e.resumen?.avisos ? "—" : ""}
                  </td>
                  <td>{fechaCorta(e.actualizadoEl, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {nuevo && <NuevoExpediente onClose={() => setNuevo(false)} />}
    </>
  );
}

function NuevoExpediente({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [f, setF] = useState({ nombre: "", email: "", telefono: "" });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const telefonoValido = !!normalizarTelefono(f.telefono);

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    if (!telefonoValido) {
      setError("El teléfono no es válido: escribe los 10 dígitos (o la lada del país con +).");
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      const r = await llamar<{ id: string; correoEnviado: boolean; whatsappEnviado: boolean; whatsappAviso: string | null; whatsappEnEspera: boolean }>("adminKycCrear", {
        contacto: { nombre: f.nombre, email: f.email, telefono: f.telefono },
        enviarInvitacion: true,
      });
      navigate(`/admin/expedientes/${r.id}`, {
        state: { correoEnviado: r.correoEnviado, whatsappEnviado: r.whatsappEnviado, whatsappAviso: r.whatsappAviso, whatsappEnEspera: r.whatsappEnEspera, recienCreado: true },
      });
    } catch (err) {
      setError(mensajeError(err));
      setGuardando(false);
    }
  }

  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form className="adm-modal" onSubmit={crear}>
        <header className="adm-modal__cabeza">
          <h3>Nuevo expediente</h3>
          <p className="adm-field__ayuda">
            Al crearlo, el concesionario recibe por correo y por WhatsApp el enlace para capturar los datos de su tienda y subir sus documentos. El nombre de la tienda, el tipo de persona y lo demás los llena él; desde el expediente puedes corregirlos.
          </p>
        </header>
        <div className="adm-modal__cuerpo">
          <section className="adm-modal__seccion">
            <h4 className="adm-modal__titulo">Contacto del concesionario</h4>
            <Field label="Nombre" htmlFor="kyc-cnom">
              <input id="kyc-cnom" required autoComplete="off" value={f.nombre} onChange={set("nombre")} />
            </Field>
            <Field label="Correo" htmlFor="kyc-cmail">
              <input id="kyc-cmail" type="email" required autoComplete="off" value={f.email} onChange={set("email")} />
            </Field>
            <Field label="Teléfono (WhatsApp)" htmlFor="kyc-ctel" ayuda="10 dígitos. Para otro país, con + y su lada.">
              <input id="kyc-ctel" type="tel" required autoComplete="off" placeholder="55 1234 5678" value={f.telefono} onChange={set("telefono")} />
            </Field>
          </section>
          {error && <Notice tono="error">{error}</Notice>}
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--primario" disabled={guardando}>
            {guardando ? "Creando..." : "Crear expediente"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
