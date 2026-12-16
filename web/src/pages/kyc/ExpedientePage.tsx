import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { detallesError, llamar, mensajeError } from "../../kyc/api";
import { NOMBRE_TIPO_PERSONA, type TipoPersona, type VistaFormulario } from "../../kyc/tipos";
import {
  CONTACTO,
  DOCUMENTOS_QUE_LLENAN,
  documentosDePregunta,
  mismoValor,
  NOMBRE_FUENTE,
  preguntasAplicables,
  preguntasFaltantes,
  preguntasQueLlena,
  slotsAplicables,
  type Respuestas,
  type SlotDocumento,
} from "../../kyc/requisitos";
import { bancoDeClabe, errorDeCampo } from "../../kyc/validacion";
import { Aviso, ListaChecks } from "../../kyc/componentes";
import { Modal } from "../../components/Modal";
import { CampoPregunta, type Origen } from "./CampoPregunta";
import { TarjetaDocumento } from "./TarjetaDocumento";

/**
 * Lo que el navegador tiene contra lo que mandó el servidor: lo que la persona
 * no ha tocado desde la última respuesta del servidor toma el valor nuevo (un
 * dato que se llenó solo con un documento); lo que sí cambió se conserva.
 */
function fusionar(cliente: Respuestas, base: Respuestas, servidor: Respuestas): Respuestas {
  const out: Respuestas = { ...cliente };
  for (const k of new Set([...Object.keys(cliente), ...Object.keys(base), ...Object.keys(servidor)])) {
    if (!mismoValor(cliente[k], base[k])) continue;
    if (servidor[k] === undefined) delete out[k];
    else out[k] = servidor[k];
  }
  return out;
}

type Paso = { tipo: "inicio" } | { tipo: "documentos"; slots: SlotDocumento[] } | { tipo: "seccion"; indice: number } | { tipo: "final" };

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
  const base = useRef<Respuestas>({});

  const aplicar = useCallback((v: VistaFormulario) => {
    setVista(v);
    const anterior = base.current;
    const servidor = v.respuestas ?? {};
    base.current = servidor;
    setRespuestas((c) => fusionar(c, anterior, servidor));
  }, []);

  useEffect(() => {
    llamar<VistaFormulario>("kycObtenerFormulario", { token })
      .then((v) => aplicar(v))
      .catch((err) => setErrorCarga(mensajeError(err)));
  }, [token, aplicar]);

  const tipo = vista?.tipoPersona ?? null;
  const cat = vista?.catalogo;
  // Los documentos que llenan el formulario se piden primero, en su propio paso.
  const primeros = useMemo(
    () => {
      if (!cat || !tipo) return [];
      const ordenSeccion = new Map(cat.secciones.map((x) => [x.id, x.orden]));
      return slotsAplicables(cat, tipo, respuestas)
        .filter((s) => DOCUMENTOS_QUE_LLENAN.has(s.documento.id) && !s.documento.porPersona)
        .sort((a, b) => (ordenSeccion.get(a.documento.seccion) ?? 0) - (ordenSeccion.get(b.documento.seccion) ?? 0) || a.documento.orden - b.documento.orden);
    },
    [cat, tipo, respuestas],
  );
  const secciones = useMemo(() => {
    if (!cat || !tipo) return [];
    const preguntas = preguntasAplicables(cat, tipo, respuestas);
    const enPrimeros = new Set(primeros.map((s) => s.slotId));
    const slots = slotsAplicables(cat, tipo, respuestas).filter((s) => !enPrimeros.has(s.slotId));
    return [...cat.secciones]
      .sort((a, b) => a.orden - b.orden)
      .map((s) => ({
        ...s,
        preguntas: preguntas.filter((p) => p.seccion === s.id).sort((a, b) => a.orden - b.orden),
        slots: slots.filter((x) => x.documento.seccion === s.id).sort((a, b) => a.documento.orden - b.documento.orden),
      }))
      .filter((s) => s.preguntas.length || s.slots.length);
  }, [cat, tipo, respuestas, primeros]);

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
  const actualizar = (v: VistaFormulario) => aplicar(v);
  const nombreDoc = (id: string) => NOMBRE_FUENTE[id] ?? `tu ${cat.documentos.find((d) => d.id === id)?.nombre ?? "documento"}`;
  const slotsVigentes = tipo ? slotsAplicables(cat, tipo, respuestas) : [];
  function origenDe(preguntaId: string): Origen | undefined {
    const a = vista!.autollenado?.[preguntaId];
    if (a) {
      return mismoValor(respuestas[preguntaId], a.valor)
        ? { estado: "leido", fuente: nombreDoc(a.documento) }
        : { estado: "corregido", fuente: nombreDoc(a.documento), valorLeido: a.valor };
    }
    // Un documento que lo llenaría y que todavía no se sube.
    const fuente = documentosDePregunta(preguntaId).find((d) => d !== CONTACTO && slotsVigentes.some((s) => s.slotId === d) && !docs.has(d));
    return fuente ? { estado: "pendiente", fuente: nombreDoc(fuente) } : undefined;
  }
  function cambiar(preguntaId: string, v: unknown) {
    setRespuestas((r) => {
      const n = { ...r, [preguntaId]: v };
      // Escribir la CLABE llena el banco, si el banco está vacío o era el de la CLABE anterior.
      if (preguntaId === "clabe") {
        const nuevo = typeof v === "string" && v.replace(/\D/g, "").length >= 3 ? bancoDeClabe(v.replace(/\D/g, "")).nombre : null;
        const previo = typeof r.clabe === "string" && r.clabe.length >= 3 ? bancoDeClabe(r.clabe.replace(/\D/g, "")).nombre : null;
        if (nuevo && (!r.banco || r.banco === previo)) n.banco = nuevo;
      }
      return n;
    });
  }
  const quitar = async (slotId: string) => actualizar(await llamar<VistaFormulario>("kycEliminarDocumento", { token, slotId }));

  async function guardar(extra: { tipoPersona?: TipoPersona; declaraciones?: { veracidad: boolean; privacidad: boolean } } = {}): Promise<boolean> {
    if (!vista!.respuestasEditables) return true;
    setGuardando(true);
    setError(null);
    try {
      aplicar(await llamar<VistaFormulario>("kycGuardarFormulario", { token, respuestas, ...extra }));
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

  const pasos: Paso[] = [
    { tipo: "inicio" },
    ...(primeros.length ? [{ tipo: "documentos" as const, slots: primeros }] : []),
    ...secciones.map((_, indice) => ({ tipo: "seccion" as const, indice })),
    { tipo: "final" },
  ];
  // Lo que se llenó solo y sigue tal cual: se repasa antes de enviar.
  const leidos: DatoLeido[] = tipo
    ? preguntasAplicables(cat, tipo, respuestas).flatMap((q) => {
        const a = vista.autollenado?.[q.id];
        if (!a || a.documento === CONTACTO || !mismoValor(respuestas[q.id], a.valor)) return [];
        const paso = pasos.findIndex((x) => x.tipo === "seccion" && secciones[x.indice].preguntas.some((p) => p.id === q.id));
        return [{ id: q.id, etiqueta: q.etiqueta, valor: a.valor, fuente: nombreDoc(a.documento), paso }];
      })
    : [];
  const total = pasos.length;
  const actual = tipo ? pasos[Math.min(paso, total - 1)] : pasos[0];
  const enInicio = actual.tipo === "inicio";
  const enFinal = actual.tipo === "final";
  const enDocumentos = actual.tipo === "documentos" ? actual : null;
  const seccion = actual.tipo === "seccion" ? secciones[actual.indice] : null;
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
          <span>{enInicio ? "Tipo de persona" : enFinal ? "Revisar y enviar" : enDocumentos ? "Tus documentos" : seccion?.titulo}</span>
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

      {enDocumentos && (
        <section className="kyc-card">
          <div>
            <h2>Empieza con tus documentos</h2>
            <p className="kyc-texto-suave">
              Al subirlos leemos tus datos y llenamos el formulario por ti. En los siguientes pasos solo revisas que estén bien y completas lo que falte. Si prefieres
              escribirlos a mano, puedes seguir sin subirlos.
            </p>
            <p className="kyc-texto-suave">PDF o foto clara (sin reflejos, con las cuatro esquinas).</p>
          </div>
          {enDocumentos.slots.map((s) => {
            const aplicables = new Map(preguntasAplicables(cat, tipo!, respuestas).map((q) => [q.id, q.etiqueta]));
            const llena = preguntasQueLlena(s.documento.id)
              .map((id) => aplicables.get(id))
              .filter(Boolean)
              .join(", ");
            return <TarjetaDocumento key={s.slotId} token={token} slot={s} doc={docs.get(s.slotId)} editable onCambio={actualizar} onQuitar={quitar} llena={llena || undefined} />;
          })}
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
              origen={origenDe(p.id)}
              onChange={(v) => cambiar(p.id, v)}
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
        <Enviar
          vista={vista}
          token={token}
          respuestas={respuestas}
          onCambio={(v) => aplicar(v)}
          guardar={guardar}
          irA={setPaso}
          leidos={leidos}
          secciones={pasos.flatMap((x, i) =>
            x.tipo === "seccion" ? [{ titulo: secciones[x.indice].titulo, paso: i }] : x.tipo === "documentos" ? [{ titulo: "Tus documentos", paso: i }] : [],
          )}
        />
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

interface DatoLeido {
  id: string;
  etiqueta: string;
  valor: unknown;
  fuente: string;
  paso: number;
}

/** Un dato como se lee en una lista: los socios por nombre, sí/no en palabras. */
function mostrarValor(v: unknown): string {
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (Array.isArray(v))
    return v
      .map((x) => {
        if (!x || typeof x !== "object") return String(x);
        const o = x as { nombre?: unknown; porcentaje?: unknown };
        return typeof o.porcentaje === "number" ? `${String(o.nombre ?? "")} (${o.porcentaje} %)` : String(o.nombre ?? "");
      })
      .join(", ");
  return String(v ?? "");
}

function Enviar({
  vista,
  token,
  respuestas,
  onCambio,
  guardar,
  irA,
  leidos,
  secciones,
}: {
  vista: VistaFormulario;
  token: string;
  respuestas: Respuestas;
  onCambio: (v: VistaFormulario) => void;
  guardar: (x?: { declaraciones?: { veracidad: boolean; privacidad: boolean } }) => Promise<boolean>;
  irA: (paso: number) => void;
  leidos: DatoLeido[];
  secciones: { titulo: string; paso: number }[];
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
            {secciones.map((s) => (
              <button key={s.paso} type="button" className="kyc-btn kyc-btn--texto" onClick={() => irA(s.paso)}>
                {s.titulo}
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
      {leidos.length > 0 && (
        <div className="kyc-leidos">
          <h3>Datos que tomamos de tus documentos</h3>
          <p className="kyc-texto-suave">Revisa que estén bien. Al enviar confirmas que son correctos; si algo se leyó mal, corrígelo.</p>
          <dl>
            {leidos.map((d) => (
              <div key={d.id} className="kyc-leidos__fila">
                <dt>{d.etiqueta}</dt>
                <dd>
                  <span className="kyc-leidos__valor">{mostrarValor(d.valor)}</span>
                  <span className="kyc-leidos__fuente">De {d.fuente}</span>
                </dd>
                {d.paso >= 0 && (
                  <button type="button" className="kyc-btn kyc-btn--texto" onClick={() => irA(d.paso)}>
                    Corregir
                  </button>
                )}
              </div>
            ))}
          </dl>
        </div>
      )}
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
