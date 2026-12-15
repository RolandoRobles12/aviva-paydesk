import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { detallesError, llamar, mensajeError } from "../../kyc/api";
import { NOMBRE_TIPO_PERSONA, type TipoPersona, type VistaFormulario } from "../../kyc/tipos";
import { preguntasAplicables, preguntasFaltantes, slotsAplicables, type Respuestas } from "../../kyc/requisitos";
import { errorDeCampo } from "../../kyc/validacion";
import { Aviso, ListaChecks } from "../../kyc/componentes";
import { Modal } from "../../components/Modal";
import { CampoPregunta } from "./CampoPregunta";
import { TarjetaDocumento } from "./TarjetaDocumento";

const TIPOS: { id: TipoPersona; ayuda: string }[] = [
  { id: "PF", ayuda: "Tú eres el dueño del negocio y facturas a tu nombre." },
  { id: "PFAE", ayuda: "Facturas a tu nombre en el régimen de actividad empresarial." },
  { id: "PM", ayuda: "El negocio es una empresa (S.A. de C.V., S. de R.L., etc.)." },
];

/**
 * El expediente del concesionario (/expediente/:token). Sin sesión: el token
 * del enlace autoriza, como en el vale. Un paso por sección que aplica a su
 * tipo de persona; cada documento se lee al subirlo y el concesionario ve en
 * ese momento qué corregir. Después de enviarlo, el mismo enlace muestra el
 * estado, y solo deja reemplazar lo que Legal regresó (o lo que hay que
 * renovar después de firmar).
 */
export function ExpedientePage() {
  const { token = "" } = useParams<{ token: string }>();
  const [vista, setVista] = useState<VistaFormulario | null>(null);
  const [respuestas, setRespuestas] = useState<Respuestas>({});
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [paso, setPaso] = useState(0);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intentoSeguir, setIntentoSeguir] = useState(false);

  const aplicar = useCallback((v: VistaFormulario, conRespuestas = true) => {
    setVista(v);
    if (conRespuestas) setRespuestas(v.respuestas ?? {});
  }, []);

  useEffect(() => {
    llamar<VistaFormulario>("kycObtenerFormulario", { token })
      .then((v) => aplicar(v))
      .catch((err) => setErrorCarga(mensajeError(err)));
  }, [token, aplicar]);

  const tipo = vista?.tipoPersona ?? null;
  const cat = vista?.catalogo;
  const secciones = useMemo(() => {
    if (!cat || !tipo) return [];
    const preguntas = preguntasAplicables(cat, tipo, respuestas);
    const slots = slotsAplicables(cat, tipo, respuestas);
    return [...cat.secciones]
      .sort((a, b) => a.orden - b.orden)
      .map((s) => ({
        ...s,
        preguntas: preguntas.filter((p) => p.seccion === s.id).sort((a, b) => a.orden - b.orden),
        slots: slots.filter((x) => x.documento.seccion === s.id).sort((a, b) => a.documento.orden - b.documento.orden),
      }))
      .filter((s) => s.preguntas.length || s.slots.length);
  }, [cat, tipo, respuestas]);

  if (errorCarga) {
    return (
      <Pantalla>
        <Aviso tono="error" titulo="No pudimos abrir tu expediente">
          {errorCarga}
        </Aviso>
      </Pantalla>
    );
  }
  if (!vista || !cat) return <p className="page-message">Abriendo tu expediente...</p>;

  const docs = new Map(vista.documentos.map((d) => [d.slotId, d]));
  const actualizar = (v: VistaFormulario) => aplicar(v, false);
  const quitar = async (slotId: string) => actualizar(await llamar<VistaFormulario>("kycEliminarDocumento", { token, slotId }));

  async function guardar(extra: { tipoPersona?: TipoPersona; declaraciones?: { veracidad: boolean; privacidad: boolean } } = {}): Promise<boolean> {
    if (!vista!.respuestasEditables) return true;
    setGuardando(true);
    setError(null);
    try {
      aplicar(await llamar<VistaFormulario>("kycGuardarFormulario", { token, respuestas, ...extra }), !extra.tipoPersona);
      return true;
    } catch (err) {
      setError(mensajeError(err));
      return false;
    } finally {
      setGuardando(false);
    }
  }

  if (!vista.editable) {
    return (
      <Pantalla vista={vista}>
        <EstadoFinal vista={vista} />
      </Pantalla>
    );
  }
  if (vista.estado === "firmado" && vista.actualizacionSlots.length) {
    const slots = slotsAplicables(cat, tipo!, respuestas).filter((s) => vista.actualizacionSlots.includes(s.slotId));
    return (
      <Pantalla vista={vista}>
        <Aviso tono="info" titulo="Actualiza tus documentos">
          Estos documentos vencieron o están por vencer. Sube una versión reciente; Legal la revisará.
        </Aviso>
        {slots.map((s) => (
          <TarjetaDocumento key={s.slotId} token={token} slot={s} doc={docs.get(s.slotId)} editable puedeQuitar={false} onCambio={actualizar} />
        ))}
      </Pantalla>
    );
  }
  if (vista.estado === "observado") {
    return (
      <Pantalla vista={vista}>
        <Correcciones vista={vista} token={token} onCambio={actualizar} />
      </Pantalla>
    );
  }

  const total = secciones.length + 2;
  const enInicio = paso === 0 || !tipo;
  const enFinal = !enInicio && paso === total - 1;
  const seccion = !enInicio && !enFinal ? secciones[paso - 1] : null;
  const erroresSeccion = seccion
    ? seccion.preguntas.filter((p) => p.tipo !== "personas" && errorDeCampo(p, respuestas[p.id], p.requerida, tipo)).length
    : 0;

  async function siguiente() {
    if (seccion && erroresSeccion) {
      setIntentoSeguir(true);
      setError("Revisa los datos marcados en rojo.");
      return;
    }
    if (await guardar()) {
      setIntentoSeguir(false);
      setPaso((p) => Math.min(p + 1, total - 1));
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <Pantalla vista={vista}>
      <div>
        <div className="kyc-avance__fila">
          <span>{tipo ? `Paso ${Math.min(paso, total - 1) + 1} de ${total}` : "Primer paso"}</span>
          <span>{enInicio ? "Tipo de persona" : enFinal ? "Revisar y enviar" : seccion?.titulo}</span>
        </div>
        <div className="kyc-avance__pista">
          <div className="kyc-avance__relleno" style={{ width: `${tipo ? Math.round(((paso + 1) / total) * 100) : 0}%` }} />
        </div>
      </div>

      {enInicio && (
        <section className="kyc-card">
          <h1>Hola{vista.contactoNombre ? ` ${vista.contactoNombre.split(" ")[0]}` : ""}, armemos el expediente</h1>
          <p>
            Con esta información preparamos el convenio de colaboración de <strong>{vista.tienda}</strong>. Lo que guardes no se pierde: puedes salir y volver con
            este mismo enlace hasta el {new Date(vista.tokenVenceEl).toLocaleDateString("es-MX", { day: "numeric", month: "long" })}.
          </p>
          <fieldset className="kyc-fieldset kyc-campo">
            <legend>¿Cómo está registrado el concesionario ante el SAT?</legend>
            {TIPOS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="kyc-tipo"
                disabled={guardando}
                aria-pressed={vista.tipoPersona === t.id}
                onClick={async () => {
                  if (vista.documentos.length && tipo && t.id !== tipo && !window.confirm("Cambiar el tipo de persona cambia los documentos que se piden. ¿Continuar?")) return;
                  if (await guardar({ tipoPersona: t.id })) setPaso(1);
                }}
              >
                <strong>{NOMBRE_TIPO_PERSONA[t.id]}</strong>
                <span>{t.ayuda}</span>
              </button>
            ))}
          </fieldset>
        </section>
      )}

      {seccion && (
        <section className="kyc-card">
          <div>
            <h2>{seccion.titulo}</h2>
            {seccion.descripcion && <p className="kyc-texto-suave">{seccion.descripcion}</p>}
          </div>
          {seccion.preguntas.map((p) => (
            <CampoPregunta
              key={p.id}
              p={p}
              valor={respuestas[p.id]}
              requerida={p.requerida}
              tipoPersona={tipo}
              mostrarErrores={intentoSeguir}
              onChange={(v) => setRespuestas((r) => ({ ...r, [p.id]: v }))}
            />
          ))}
          {seccion.slots.length > 0 && (
            <>
              <div>
                <h3>Documentos</h3>
                <p className="kyc-texto-suave">PDF o foto clara (sin reflejos, con las cuatro esquinas). Los revisamos en cuanto los subes.</p>
              </div>
              {seccion.slots.map((s) => (
                <TarjetaDocumento key={s.slotId} token={token} slot={s} doc={docs.get(s.slotId)} editable onCambio={actualizar} onQuitar={quitar} />
              ))}
            </>
          )}
        </section>
      )}

      {enFinal && (
        <Enviar vista={vista} token={token} respuestas={respuestas} onCambio={(v) => aplicar(v)} guardar={guardar} irA={setPaso} secciones={secciones.map((s) => s.titulo)} />
      )}

      {error && <Aviso tono="error">{error}</Aviso>}

      {!enInicio && (
        <div className="kyc-navegacion">
          <button type="button" className="kyc-btn kyc-btn--secundario" onClick={() => setPaso((p) => Math.max(0, p - 1))} disabled={guardando}>
            ← Atrás
          </button>
          {!enFinal && (
            <button type="button" className="kyc-btn kyc-btn--primario" onClick={siguiente} disabled={guardando}>
              {guardando ? "Guardando..." : "Guardar y seguir →"}
            </button>
          )}
        </div>
      )}
    </Pantalla>
  );
}

function Pantalla({ vista, children }: { vista?: VistaFormulario; children: ReactNode }) {
  return (
    <div className="kyc-page">
      <header className="kyc-barra">
        <div className="kyc-barra__dentro">
          <img src="/aviva-logo.svg" alt="Aviva" className="kyc-barra__logo" />
          {vista && <span className="kyc-barra__tienda">{vista.tienda}</span>}
        </div>
      </header>
      <main className="kyc-main">{children}</main>
      <footer className="kyc-pie">Aviva · Alianza Construrama. Tu información está protegida.</footer>
    </div>
  );
}

function Enviar({
  vista,
  token,
  respuestas,
  onCambio,
  guardar,
  irA,
  secciones,
}: {
  vista: VistaFormulario;
  token: string;
  respuestas: Respuestas;
  onCambio: (v: VistaFormulario) => void;
  guardar: (x?: { declaraciones?: { veracidad: boolean; privacidad: boolean } }) => Promise<boolean>;
  irA: (paso: number) => void;
  secciones: string[];
}) {
  const cat = vista.catalogo;
  const tipo = vista.tipoPersona!;
  const [veracidad, setVeracidad] = useState(!!vista.declaraciones?.veracidad);
  const [privacidad, setPrivacidad] = useState(!!vista.declaraciones?.privacidad);
  const [aviso, setAviso] = useState(false);
  const [comentario, setComentario] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [observaciones, setObservaciones] = useState<string[] | null>(null);

  const docs = new Map(vista.documentos.map((d) => [d.slotId, d]));
  const faltanPreguntas = preguntasFaltantes(cat, tipo, respuestas);
  const slots = slotsAplicables(cat, tipo, respuestas);
  const faltanDocs = slots.filter((s) => s.aplicabilidad === "obligatorio" && (!docs.get(s.slotId) || docs.get(s.slotId)?.estado === "rechazado"));
  const conErrores = slots.filter((s) => docs.get(s.slotId)?.checks.some((c) => c.nivel === "error"));
  const completo = !faltanPreguntas.length && !faltanDocs.length;

  async function enviar(aceptaObservaciones = false) {
    setEnviando(true);
    setError(null);
    try {
      if (!(await guardar({ declaraciones: { veracidad, privacidad } }))) return;
      onCambio(await llamar<VistaFormulario>("kycEnviarExpediente", { token, comentario, aceptaObservaciones }));
      setObservaciones(null);
    } catch (err) {
      const det = detallesError(err);
      if (Array.isArray(det?.observaciones)) setObservaciones(det.observaciones as string[]);
      else setError(mensajeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="kyc-card">
      <h2>Revisa y envía</h2>
      {completo ? (
        <Aviso tono="ok" titulo="Tu expediente está completo">
          Ya puedes enviarlo a revisión.
        </Aviso>
      ) : (
        <Aviso tono="warn" titulo="Aún falta información">
          <ul>
            {[...faltanPreguntas, ...faltanDocs.map((s) => (s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre))]
              .slice(0, 12)
              .map((f) => (
                <li key={f}>{f}</li>
              ))}
          </ul>
          <div className="kyc-acciones">
            {secciones.map((s, i) => (
              <button key={s} type="button" className="kyc-btn kyc-btn--texto" onClick={() => irA(i + 1)}>
                {s}
              </button>
            ))}
          </div>
        </Aviso>
      )}
      {conErrores.length > 0 && (
        <Aviso tono="error" titulo="Hay documentos con observaciones">
          Te recomendamos corregirlos antes de enviar: {conErrores.map((s) => s.documento.nombre).join(", ")}.
        </Aviso>
      )}
      <ListaChecks checks={vista.checks} />
      <div className="kyc-persona">
        <label className="kyc-check">
          <input type="checkbox" checked={veracidad} onChange={(e) => setVeracidad(e.target.checked)} />
          <span>{cat.declaraciones.veracidad}</span>
        </label>
        <label className="kyc-check">
          <input type="checkbox" checked={privacidad} onChange={(e) => setPrivacidad(e.target.checked)} />
          <span>
            {cat.declaraciones.avisoPrivacidadResumen}{" "}
            <button type="button" className="kyc-btn kyc-btn--texto" onClick={() => setAviso(true)}>
              Leer el aviso de privacidad
            </button>
          </span>
        </label>
      </div>
      <div className="kyc-campo">
        <label htmlFor="kyc-comentario">
          ¿Algo que quieras comentarle a Legal? <span className="kyc-opcional">(opcional)</span>
        </label>
        <textarea id="kyc-comentario" rows={3} maxLength={2000} value={comentario} onChange={(e) => setComentario(e.target.value)} />
      </div>
      {error && <Aviso tono="error">{error}</Aviso>}
      <button type="button" className="kyc-btn kyc-btn--primario kyc-btn--ancho" onClick={() => enviar(false)} disabled={!completo || !veracidad || !privacidad || enviando}>
        {enviando ? "Enviando..." : "Enviar a revisión"}
      </button>

      {aviso && (
        <Modal onClose={() => setAviso(false)} className="kyc-modal-panel">
          <div className="kyc-modal">
            <h2>Aviso de privacidad</h2>
            <div className="kyc-legal">{cat.declaraciones.avisoPrivacidadTexto}</div>
            <button
              type="button"
              className="kyc-btn kyc-btn--primario"
              onClick={() => {
                setPrivacidad(true);
                setAviso(false);
              }}
            >
              Acepto
            </button>
          </div>
        </Modal>
      )}
      {observaciones && (
        <Modal onClose={() => setObservaciones(null)} className="kyc-modal-panel">
          <div className="kyc-modal">
            <h2>Hay observaciones sin resolver</h2>
            <p>Si crees que la revisión automática se equivocó, puedes enviarlo así y Legal lo revisará.</p>
            <ul>
              {observaciones.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
            <div className="kyc-navegacion">
              <button type="button" className="kyc-btn kyc-btn--secundario" onClick={() => setObservaciones(null)}>
                Corregir primero
              </button>
              <button type="button" className="kyc-btn kyc-btn--primario" onClick={() => enviar(true)} disabled={enviando}>
                Enviar así
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Correcciones({ vista, token, onCambio }: { vista: VistaFormulario; token: string; onCambio: (v: VistaFormulario) => void }) {
  const slots = slotsAplicables(vista.catalogo, vista.tipoPersona!, vista.respuestas);
  const docs = new Map(vista.documentos.map((d) => [d.slotId, d]));
  // Lo que Legal regresó, más cualquier obligatorio que falte.
  const aCorregir = slots.filter(
    (s) => vista.slotsObservados.includes(s.slotId) || docs.get(s.slotId)?.estado === "rechazado" || (s.aplicabilidad === "obligatorio" && !docs.get(s.slotId)),
  );
  const pendientes = aCorregir.filter((s) => !docs.get(s.slotId) || docs.get(s.slotId)?.estado === "rechazado");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reenviar() {
    setEnviando(true);
    setError(null);
    try {
      onCambio(await llamar<VistaFormulario>("kycEnviarExpediente", { token, aceptaObservaciones: true }));
    } catch (err) {
      setError(mensajeError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <>
      <Aviso tono="warn" titulo="Legal pidió corregir algunos documentos">
        {vista.comentarioLegal || "Vuelve a subir los documentos marcados. Lo demás ya quedó."}
      </Aviso>
      {aCorregir.map((s) => (
        <TarjetaDocumento key={s.slotId} token={token} slot={s} doc={docs.get(s.slotId)} editable puedeQuitar={false} onCambio={onCambio} />
      ))}
      {error && <Aviso tono="error">{error}</Aviso>}
      <button type="button" className="kyc-btn kyc-btn--primario kyc-btn--ancho" onClick={reenviar} disabled={pendientes.length > 0 || enviando}>
        {enviando ? "Enviando..." : "Enviar correcciones"}
      </button>
      {pendientes.length > 0 && <p className="kyc-texto-suave">Sube los documentos marcados para poder enviar.</p>}
    </>
  );
}

function EstadoFinal({ vista }: { vista: VistaFormulario }) {
  const textos: Partial<Record<VistaFormulario["estado"], { titulo: string; texto: string }>> = {
    en_revision: {
      titulo: "Recibimos tu expediente",
      texto: "Legal lo está revisando. Si hay que corregir algo te escribimos a tu correo con un enlace; si todo está bien, te enviamos el convenio para firma.",
    },
    aprobado: { titulo: "Tu expediente fue aprobado", texto: "En breve recibirás por correo el enlace para firmar el convenio en línea." },
    contrato_enviado: {
      titulo: "Tu convenio está listo para firmar",
      texto: "Cada firmante recibió por correo su enlace de ZapSign. Si no lo encuentras, revisa la carpeta de spam o escríbenos.",
    },
    firmado: { titulo: "¡Bienvenidos a la alianza!", texto: "El convenio quedó firmado por todas las partes. Te enviamos una copia por correo." },
    contrato_rechazado: { titulo: "La firma no se completó", texto: "Tu contacto de Aviva se comunicará contigo para enviarte el convenio de nuevo." },
  };
  const t = textos[vista.estado] ?? { titulo: "Este expediente ya no recibe cambios", texto: "Si necesitas algo, escríbele a tu contacto de Aviva." };
  return (
    <section className="kyc-card">
      <h1>{t.titulo}</h1>
      <p>{t.texto}</p>
    </section>
  );
}
