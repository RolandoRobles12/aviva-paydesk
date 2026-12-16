import { useCallback, useEffect, useState } from "react";
import { adminListConcesionariosCallable } from "../../../lib/firebase";
import type { AdminConcesionario } from "../../../types/admin";
import { Link, useLocation, useParams } from "react-router-dom";
import { Badge, Card, Cargando, Notice, PageHeader, Tabs } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { llamar, mensajeError } from "../../../kyc/api";
import { BarraAvance, SemaforoKyc, fechaCorta } from "../../../kyc/componentes";
import { FOLIO_VALIDO, nombreTienda } from "../../../kyc/folio";
import { CONTACTO, mismoValor, preguntasAplicables } from "../../../kyc/requisitos";
import { bancoDeClabe } from "../../../kyc/validacion";
import { NOMBRE_ESTADO, NOMBRE_TIPO_PERSONA, type Catalogo, type DocumentoSubido, type EntradaBitacora, type Expediente } from "../../../kyc/tipos";
import { TONO_ESTADO } from "./ExpedientesKycPage";
import { RevisionKyc } from "./RevisionKyc";
import { ConvenioKyc } from "./ConvenioKyc";

export interface DetalleKyc {
  expediente: Expediente;
  /** La conversación de WhatsApp del concesionario en la bandeja, si ya hay una. */
  chat?: { threadId: string; ultimoMs: number } | null;
  documentos: DocumentoSubido[];
  bitacora: EntradaBitacora[];
  catalogo: Catalogo;
}

/** Un expediente: revisión de documentos, datos capturados, convenio y bitácora. */
/** Qué salió de un aviso al concesionario (correo y WhatsApp), en una línea para el aviso de arriba. */
function resultadoAvisos(
  inicio: string,
  r: { correoEnviado?: boolean; whatsappEnviado?: boolean; whatsappAviso?: string | null; whatsappEnEspera?: boolean },
): { ok: boolean; texto: string } {
  const partes: string[] = [];
  if (r.correoEnviado !== undefined) partes.push(r.correoEnviado ? "el correo salió" : "el correo no salió");
  if (r.whatsappEnviado !== undefined)
    partes.push(r.whatsappEnviado ? "el WhatsApp salió" : r.whatsappEnEspera ? "el WhatsApp está en espera" : "el WhatsApp no salió");
  const frase = partes.length ? ` ${partes.join(" y ").replace(/^./, (c) => c.toUpperCase())}.` : "";
  const aviso = r.whatsappAviso ? ` ${r.whatsappAviso}` : "";
  // En espera no es una falla: el correo ya salió y el WhatsApp sale en cuanto la tienda escriba.
  const ok = r.correoEnviado !== false && (r.whatsappEnviado !== false || !!r.whatsappEnEspera) && (!r.whatsappAviso || !!r.whatsappEnEspera);
  const salida = r.correoEnviado === false && r.whatsappEnviado === false && !r.whatsappEnEspera ? " Copia el enlace y mándaselo al concesionario." : "";
  return { ok, texto: `${inicio}${frase}${aviso}${salida}` };
}

export function ExpedienteKycPage() {
  const { id = "", seccion } = useParams<{ id: string; seccion?: string }>();
  const location = useLocation() as {
    state?: { correoEnviado?: boolean; whatsappEnviado?: boolean; whatsappAviso?: string | null; whatsappEnEspera?: boolean; recienCreado?: boolean };
  };
  const [detalle, setDetalle] = useState<DetalleKyc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(
    location.state?.recienCreado ? resultadoAvisos("Expediente creado.", location.state) : null,
  );
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [editar, setEditar] = useState(false);
  const [folio, setFolio] = useState(false);
  const [cancelar, setCancelar] = useState(false);

  const recargar = useCallback(async () => {
    try {
      setDetalle(await llamar<DetalleKyc>("adminKycDetalle", { expedienteId: id }));
    } catch (e) {
      setError(mensajeError(e));
    }
  }, [id]);
  useEffect(() => {
    void recargar();
  }, [recargar]);

  const accion = useCallback(
    async (fn: string, datos: object, ok: string) => {
      setOcupado(fn);
      setMensaje(null);
      try {
        const r = await llamar<{ correoEnviado?: boolean; whatsappEnviado?: boolean; whatsappAviso?: string | null; whatsappEnEspera?: boolean; driveError?: string | null }>(fn, datos);
        if (r?.whatsappEnviado !== undefined) setMensaje(resultadoAvisos(ok, r));
        else if (r?.correoEnviado === false) setMensaje({ ok: false, texto: `${ok} Pero el correo no salió: revisa la bitácora.` });
        else if (r?.driveError) setMensaje({ ok: false, texto: `${ok} Pero no se pudo guardar en Drive: ${r.driveError}` });
        else setMensaje({ ok: true, texto: ok });
        await recargar();
        return true;
      } catch (e) {
        setMensaje({ ok: false, texto: mensajeError(e) });
        return false;
      } finally {
        setOcupado(null);
      }
    },
    [recargar],
  );

  if (error) return <Notice tono="error">{error}</Notice>;
  if (!detalle) return <Cargando />;
  const exp = detalle.expediente;
  const base = `/admin/expedientes/${id}`;
  const nombre = String(exp.respuestas?.razon_social || exp.respuestas?.nombre_titular || "");
  const vivo = !["cancelado", "firmado"].includes(exp.estado);

  return (
    <>
      <PageHeader
        volver={{ to: "/admin/expedientes", label: "Expedientes KYC" }}
        titulo={nombreTienda(exp)}
        descripcion={
          <>
            {nombre || "Sin nombre todavía"} · {exp.tipoPersona ? NOMBRE_TIPO_PERSONA[exp.tipoPersona] : "tipo de persona pendiente"} ·{" "}
            {exp.modelo === "tablet" ? "MODELO 2.0 (tablet)" : "Modelo estándar"}
          </>
        }
        acciones={
          <>
            {detalle.chat ? (
              <Link className="adm-btn adm-btn--secundario" to={`/admin/bandeja/${detalle.chat.threadId}`}>
                Abrir chat
              </Link>
            ) : (
              <span className="adm-btn adm-btn--secundario" aria-disabled="true" style={{ opacity: 0.55, cursor: "default" }} title="Aparece cuando el concesionario conteste por WhatsApp (o se le escriba desde la bandeja).">
                Sin chat todavía
              </span>
            )}
            {exp.drive?.carpetaUrl && (
              <a className="adm-btn adm-btn--secundario" href={exp.drive.carpetaUrl} target="_blank" rel="noreferrer">
                Carpeta en Drive
              </a>
            )}
            {vivo && (
              <>
                <button type="button" className="adm-btn adm-btn--secundario" onClick={() => navigator.clipboard.writeText(exp.linkFormulario).then(() => setMensaje({ ok: true, texto: "Enlace copiado." }))}>
                  Copiar enlace
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--secundario"
                  disabled={ocupado !== null}
                  onClick={() => accion("adminKycReenviarInvitacion", { expedienteId: id }, "Invitación reenviada.")}
                >
                  Reenviar invitación
                </button>
                {["invitado", "en_captura", "observado"].includes(exp.estado) && (
                  <button type="button" className="adm-btn adm-btn--secundario" disabled={ocupado !== null} onClick={() => accion("adminKycRecordatorio", { expedienteId: id }, "Recordatorio enviado.")}>
                    Recordatorio
                  </button>
                )}
                <button type="button" className="adm-btn adm-btn--secundario" onClick={() => setEditar(true)}>
                  Editar
                </button>
                <button type="button" className="adm-btn adm-btn--peligro" onClick={() => setCancelar(true)}>
                  Cancelar expediente
                </button>
              </>
            )}
          </>
        }
      />
      {mensaje && <Notice tono={mensaje.ok ? "ok" : "error"}>{mensaje.texto}</Notice>}

      <Card>
        <dl className="adm-datos">
          <dt>Estado</dt>
          <dd>
            <Badge tono={TONO_ESTADO[exp.estado]}>{NOMBRE_ESTADO[exp.estado]}</Badge> {exp.resumen && <SemaforoKyc valor={exp.resumen.semaforo} />}
          </dd>
          {exp.resumen?.obligatoriosTotal ? (
            <>
              <dt>Documentos obligatorios</dt>
              <dd>
                <BarraAvance valor={exp.resumen.obligatoriosListos} max={exp.resumen.obligatoriosTotal} />
                {exp.resumen.obligatoriosListos} de {exp.resumen.obligatoriosTotal} · {exp.resumen.preguntasFaltantes} dato(s) por capturar · {exp.resumen.errores}{" "}
                error(es) · {exp.resumen.avisos} aviso(s)
              </dd>
            </>
          ) : null}
          <dt>Folio de la tienda</dt>
          <dd>
            {exp.numeroTienda ? (
              <>
                {exp.numeroTienda}
                {exp.concesionarioId ? " · ligada a la tienda en Paydesk" : ""}{" "}
                {exp.estado !== "cancelado" && (
                  <button type="button" className="adm-btn adm-btn--texto" onClick={() => setFolio(true)}>
                    Cambiar
                  </button>
                )}
              </>
            ) : (
              <>
                <Badge tono="neutro">Sin folio</Badge> La tienda todavía no se da de alta en AOS.{" "}
                {exp.estado !== "cancelado" && (
                  <button type="button" className="adm-btn adm-btn--texto" onClick={() => setFolio(true)}>
                    Asignar folio
                  </button>
                )}
              </>
            )}
          </dd>
          <dt>Contacto</dt>
          <dd>
            {exp.contacto.nombre} · {exp.contacto.email}
            {exp.contacto.telefono ? ` · ${exp.contacto.telefono}` : ""}
          </dd>
          <dt>Creado</dt>
          <dd>
            {fechaCorta(exp.creadoEl)} por {exp.creadoPor}
          </dd>
        </dl>
        {exp.estado === "contrato_rechazado" && exp.comentarioLegal && <Notice tono="error" titulo="La firma no se completó">{exp.comentarioLegal}</Notice>}
        {!!exp.vencimientos?.length && (
          <Notice tono="warn" titulo="Documentos por vencer">
            <ul>
              {exp.vencimientos.map((v) => (
                <li key={v.slotId}>
                  {v.documento}: {v.venceEl}
                </li>
              ))}
            </ul>
          </Notice>
        )}
      </Card>

      <Tabs
        items={[
          { to: base, label: "Revisión" },
          { to: `${base}/datos`, label: "Datos capturados" },
          { to: `${base}/convenio`, label: "Convenio" },
          { to: `${base}/bitacora`, label: `Bitácora (${detalle.bitacora.length})` },
        ]}
      />
      {!seccion && <RevisionKyc detalle={detalle} accion={accion} ocupado={ocupado} recargar={recargar} />}
      {seccion === "datos" && <DatosKyc exp={exp} catalogo={detalle.catalogo} />}
      {seccion === "convenio" && <ConvenioKyc exp={exp} accion={accion} ocupado={ocupado} />}
      {seccion === "bitacora" && <BitacoraKyc entradas={detalle.bitacora} />}

      {folio && <FolioModal exp={exp} onClose={() => setFolio(false)} accion={accion} />}
      {editar && <EditarModal exp={exp} onClose={() => setEditar(false)} accion={accion} />}
      {cancelar && <CancelarModal onClose={() => setCancelar(false)} accion={(motivo) => accion("adminKycCancelar", { expedienteId: id, motivo }, "Expediente cancelado.")} />}
    </>
  );
}

function DatosKyc({ exp, catalogo }: { exp: Expediente; catalogo: Catalogo }) {
  if (!exp.tipoPersona) return <Notice>El concesionario todavía no elige su tipo de persona.</Notice>;
  const preguntas = preguntasAplicables(catalogo, exp.tipoPersona, exp.respuestas ?? {});
  const mostrar = (v: unknown) => {
    if (v === undefined || v === null || v === "") return "—";
    if (typeof v === "boolean") return v ? "Sí" : "No";
    if (Array.isArray(v)) return v.map((p) => Object.values(p as Record<string, unknown>).join(" · ")).join(" / ");
    return String(v);
  };
  const auto = exp.autollenado ?? {};
  const fuente = (id: string) => catalogo.documentos.find((d) => d.id === id)?.nombre ?? id;
  const corregidos = preguntas.filter((p) => auto[p.id] && !mismoValor(exp.respuestas?.[p.id], auto[p.id].valor) && auto[p.id].documento !== CONTACTO);
  return (
    <>
      {corregidos.length > 0 && (
        <Notice tono="warn" titulo="Datos que el concesionario cambió">
          <p>
            Estos datos no coinciden con lo que se leyó de sus documentos: {corregidos.map((p) => p.etiqueta).join(", ")}. Revisa cuál es el correcto.
          </p>
        </Notice>
      )}
      {exp.comentarioConcesionario && <Notice titulo="Comentario del concesionario">{exp.comentarioConcesionario}</Notice>}
      {[...catalogo.secciones]
        .sort((a, b) => a.orden - b.orden)
        .map((s) => ({ s, ps: preguntas.filter((p) => p.seccion === s.id).sort((a, b) => a.orden - b.orden) }))
        .filter((x) => x.ps.length)
        .map(({ s, ps }) => (
          <Card key={s.id} titulo={s.titulo}>
            <dl className="adm-datos">
              {ps.map((p) => (
                <div key={p.id} style={{ display: "contents" }}>
                  <dt>{p.etiqueta}</dt>
                  <dd>
                    {mostrar(exp.respuestas?.[p.id])}
                    {p.tipo === "clabe" && typeof exp.respuestas?.clabe === "string" && ` (${bancoDeClabe(exp.respuestas.clabe).nombre ?? "banco no identificado"})`}
                    {auto[p.id] &&
                      (mismoValor(exp.respuestas?.[p.id], auto[p.id].valor) ? (
                        <span className="adm-datos__origen">
                          {" "}
                          · {auto[p.id].documento === CONTACTO ? "Del contacto que capturó Aviva" : `Leído de ${fuente(auto[p.id].documento)}`}
                        </span>
                      ) : (
                        <span className="adm-datos__origen adm-datos__origen--cambio">
                          {" "}
                          · Cambiado a mano; {auto[p.id].documento === CONTACTO ? "el contacto que capturó Aviva" : fuente(auto[p.id].documento)} dice «{mostrar(auto[p.id].valor)}»
                        </span>
                      ))}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        ))}
    </>
  );
}

function BitacoraKyc({ entradas }: { entradas: EntradaBitacora[] }) {
  const quien = (a: EntradaBitacora["actor"]) => (a.tipo === "usuario" ? a.email : a.tipo === "concesionario" ? "Concesionario" : "Sistema");
  if (!entradas.length) return <Notice>Sin movimientos.</Notice>;
  return (
    <div className="adm-tabla-wrap">
      <table className="adm-tabla">
        <thead>
          <tr>
            <th>Cuándo</th>
            <th>Quién</th>
            <th>Qué pasó</th>
          </tr>
        </thead>
        <tbody>
          {entradas.map((e) => (
            <tr key={e.id}>
              <td>{fechaCorta(e.el, true)}</td>
              <td>{quien(e.actor)}</td>
              <td>
                {e.nivel === "error" && <Badge tono="error">Error</Badge>} {e.mensaje}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EditarModal({ exp, onClose, accion }: { exp: Expediente; onClose: () => void; accion: (fn: string, d: object, ok: string) => Promise<boolean> }) {
  const [f, setF] = useState({ nombreTienda: exp.nombreTienda, ciudad: exp.ciudad, modelo: exp.modelo, nombre: exp.contacto.nombre, email: exp.contacto.email, telefono: exp.contacto.telefono ?? "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await accion(
            "adminKycActualizar",
            { expedienteId: exp.id, nombreTienda: f.nombreTienda, ciudad: f.ciudad, modelo: f.modelo, contacto: { nombre: f.nombre, email: f.email, telefono: f.telefono } },
            "Expediente actualizado.",
          );
          if (ok) onClose();
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>Editar expediente</h3>
        </header>
        <div className="adm-modal__cuerpo">
          <section className="adm-modal__seccion">
            <label className="adm-field">
              <span className="adm-field__label">Nombre de la tienda</span>
              <input value={f.nombreTienda} placeholder="Lo escribe el concesionario en su formulario" onChange={set("nombreTienda")} />
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Ciudad</span>
              <input value={f.ciudad} onChange={set("ciudad")} />
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Modelo de convenio</span>
              <select value={f.modelo} onChange={set("modelo")}>
                <option value="estandar">Estándar</option>
                <option value="tablet">MODELO 2.0 (equipo tablet)</option>
              </select>
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Contacto</span>
              <input required value={f.nombre} onChange={set("nombre")} />
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Correo del contacto</span>
              <input type="email" required value={f.email} onChange={set("email")} />
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Teléfono (WhatsApp)</span>
              <input type="tel" value={f.telefono} placeholder="10 dígitos" onChange={set("telefono")} />
            </label>
          </section>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--primario">
            Guardar
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/**
 * Asignar el folio cuando AOS da de alta la tienda: se escribe, o se elige la tienda
 * de Paydesk (que ya trae el folio que AOS le pasó a HubSpot) y queda ligada.
 * La carpeta de Drive, si ya existe, se renombra («Tequila» → «0046 Tequila»).
 */
function FolioModal({ exp, onClose, accion }: { exp: Expediente; onClose: () => void; accion: (fn: string, d: object, ok: string) => Promise<boolean> }) {
  const [tiendas, setTiendas] = useState<AdminConcesionario[]>([]);
  const [concesionarioId, setConcesionarioId] = useState(exp.concesionarioId ?? "");
  const [numero, setNumero] = useState(exp.numeroTienda ?? "");
  useEffect(() => {
    adminListConcesionariosCallable()
      .then((r) => setTiendas(r.data.concesionarios.filter((t) => !t.prueba)))
      .catch(() => setTiendas([]));
  }, []);
  function elegir(id: string) {
    setConcesionarioId(id);
    const t = tiendas.find((x) => x.concesionarioId === id);
    if (t?.numero) setNumero(t.numero);
  }
  const limpio = numero.trim();
  const valido = !limpio || FOLIO_VALIDO.test(limpio);
  const vista = nombreTienda({ numeroTienda: limpio ? limpio.padStart(4, "0") : null, nombreTienda: exp.nombreTienda, contacto: exp.contacto });
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valido) return;
          const ok = await accion(
            "adminKycActualizar",
            { expedienteId: exp.id, numeroTienda: limpio || null, concesionarioId: concesionarioId || null },
            limpio ? `Folio asignado: ${vista}.` : "Se guardó la tienda sin folio.",
          );
          if (ok) onClose();
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>Folio de la tienda</h3>
          <p className="adm-field__ayuda">El folio lo asigna AOS al dar de alta la tienda y llega a HubSpot.</p>
        </header>
        <div className="adm-modal__cuerpo">
          <section className="adm-modal__seccion">
            <label className="adm-field">
              <span className="adm-field__label">Tienda en Paydesk</span>
              <select value={concesionarioId} onChange={(e) => elegir(e.target.value)}>
                <option value="">Todavía no está en Paydesk</option>
                {tiendas.map((t) => (
                  <option key={t.concesionarioId} value={t.concesionarioId}>
                    {t.numero ? `${t.numero} · ` : ""}
                    {t.nombre}
                  </option>
                ))}
              </select>
              <span className="adm-field__ayuda">Aparece aquí en cuanto la tienda tiene su primer crédito en HubSpot. Al elegirla, el folio se toma de ahí.</span>
            </label>
            <label className="adm-field">
              <span className="adm-field__label">Folio</span>
              <input inputMode="numeric" placeholder="0046" value={numero} onChange={(e) => setNumero(e.target.value)} aria-invalid={!valido} />
              <span className="adm-field__ayuda">{valido ? `Quedará como «${vista}», también la carpeta de Drive.` : "El folio son solo dígitos."}</span>
            </label>
          </section>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--primario" disabled={!valido}>
            Guardar
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function CancelarModal({ onClose, accion }: { onClose: () => void; accion: (motivo: string) => Promise<boolean> }) {
  const [motivo, setMotivo] = useState("");
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await accion(motivo)) onClose();
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>Cancelar expediente</h3>
          <p className="adm-field__ayuda">El enlace del concesionario deja de funcionar.</p>
        </header>
        <div className="adm-modal__cuerpo">
          <label className="adm-field">
            <span className="adm-field__label">Motivo</span>
            <textarea required minLength={3} rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </label>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Volver
          </button>
          <button type="submit" className="adm-btn adm-btn--peligro">
            Cancelar expediente
          </button>
        </footer>
      </form>
    </Modal>
  );
}
