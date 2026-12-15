import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { adminListConcesionariosCallable } from "../../../lib/firebase";
import type { AdminConcesionario } from "../../../types/admin";
import { Badge, Cargando, EmptyState, Field, Notice, PageHeader } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { llamar, mensajeError } from "../../../kyc/api";
import { BarraAvance, SemaforoKyc, fechaCorta } from "../../../kyc/componentes";
import { nombreTienda } from "../../../kyc/folio";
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
  const [tiendas, setTiendas] = useState<AdminConcesionario[]>([]);
  const [f, setF] = useState({ concesionarioId: "", numeroTienda: "", nombreTienda: "", ciudad: "", modelo: "estandar", tipoPersona: "", nombre: "", email: "", telefono: "", enviar: true });
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => {
    adminListConcesionariosCallable()
      .then((r) => setTiendas(r.data.concesionarios.filter((t) => !t.prueba)))
      .catch(() => setTiendas([]));
  }, []);

  function elegirTienda(id: string) {
    const t = tiendas.find((x) => x.concesionarioId === id);
    setF((x) => ({ ...x, concesionarioId: id, numeroTienda: t?.numero ?? x.numeroTienda, nombreTienda: t ? t.nombre.replace(/^Construrama\s+/i, "") : x.nombreTienda }));
  }

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    setError(null);
    try {
      const r = await llamar<{ id: string; correoEnviado: boolean }>("adminKycCrear", {
        concesionarioId: f.concesionarioId || undefined,
        numeroTienda: f.numeroTienda.trim() || null,
        nombreTienda: f.nombreTienda,
        ciudad: f.ciudad,
        modelo: f.modelo,
        tipoPersona: f.tipoPersona || undefined,
        contacto: { nombre: f.nombre, email: f.email, telefono: f.telefono },
        enviarInvitacion: f.enviar,
      });
      navigate(`/admin/expedientes/${r.id}`, { state: { correoEnviado: r.correoEnviado, recienCreado: true } });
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
          <p className="adm-field__ayuda">El concesionario recibe por correo un enlace para capturar sus datos y subir sus documentos.</p>
        </header>
        <div className="adm-modal__cuerpo">
          <section className="adm-modal__seccion">
            <Field label="Tienda en Paydesk" htmlFor="kyc-tienda" ayuda="Lo normal es «Tienda nueva»: el expediente se integra antes de dar de alta la tienda. Elige una tienda solo si ya opera en Paydesk.">
              <select id="kyc-tienda" value={f.concesionarioId} onChange={(e) => elegirTienda(e.target.value)}>
                <option value="">Tienda nueva</option>
                {tiendas.map((t) => (
                  <option key={t.concesionarioId} value={t.concesionarioId}>
                    {t.numero ? `${t.numero} · ` : ""}
                    {t.nombre}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Folio de la tienda (opcional)" htmlFor="kyc-num" ayuda="Déjalo vacío si la tienda todavía no se da de alta en AOS. Se asigna después, desde el expediente.">
              <input id="kyc-num" inputMode="numeric" pattern="\d{1,6}" placeholder="Sin folio todavía" value={f.numeroTienda} onChange={set("numeroTienda")} />
            </Field>
            <Field label="Nombre de la tienda" htmlFor="kyc-nom" ayuda="Su carpeta en Drive se llamará «Tequila» y, cuando tenga folio, «0046 Tequila».">
              <input id="kyc-nom" required placeholder="Tequila" value={f.nombreTienda} onChange={set("nombreTienda")} />
            </Field>
            <Field label="Ciudad" htmlFor="kyc-ciudad">
              <input id="kyc-ciudad" value={f.ciudad} onChange={set("ciudad")} />
            </Field>
            <Field label="Modelo de convenio" htmlFor="kyc-modelo" ayuda="El MODELO 2.0 agrega la compra de la tableta y el programa Merchand Fee.">
              <select id="kyc-modelo" value={f.modelo} onChange={set("modelo")}>
                <option value="estandar">Estándar</option>
                <option value="tablet">MODELO 2.0 (equipo tablet)</option>
              </select>
            </Field>
            <Field label="Tipo de persona" htmlFor="kyc-tipo" ayuda="Si no lo sabes, lo elige el concesionario.">
              <select id="kyc-tipo" value={f.tipoPersona} onChange={set("tipoPersona")}>
                <option value="">Lo elige el concesionario</option>
                <option value="PF">Persona física</option>
                <option value="PFAE">PF con actividad empresarial</option>
                <option value="PM">Persona moral</option>
              </select>
            </Field>
          </section>
          <section className="adm-modal__seccion">
            <h4 className="adm-modal__titulo">Contacto del concesionario</h4>
            <Field label="Nombre" htmlFor="kyc-cnom">
              <input id="kyc-cnom" required value={f.nombre} onChange={set("nombre")} />
            </Field>
            <Field label="Correo" htmlFor="kyc-cmail">
              <input id="kyc-cmail" type="email" required value={f.email} onChange={set("email")} />
            </Field>
            <Field label="Teléfono" htmlFor="kyc-ctel">
              <input id="kyc-ctel" type="tel" value={f.telefono} onChange={set("telefono")} />
            </Field>
            <label className="adm-switch">
              <input type="checkbox" checked={f.enviar} onChange={(e) => setF((x) => ({ ...x, enviar: e.target.checked }))} />
              Enviar la invitación por correo ahora
            </label>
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
