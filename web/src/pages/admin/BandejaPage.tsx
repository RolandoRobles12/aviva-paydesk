import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Modal } from "../../components/Modal";
import { llamar, mensajeError, postMultipart } from "../../kyc/api";
import { adminListConcesionariosCallable } from "../../lib/firebase";
import {
  ACEPTA_ARCHIVOS,
  MAX_PIE,
  MAX_TEXTO,
  revisarArchivo,
  claveDia,
  colorAvatar,
  cuandoCorto,
  duracion,
  etiquetaDia,
  hora,
  iniciales,
  telefonoBonito,
  type Adjunto,
  type Hilo,
  type MensajeBandeja,
  type RespuestaHilo,
  type RespuestaHilos,
} from "../../bandeja/tipos";
import { nombreTienda } from "../../kyc/folio";
import "../../styles/bandeja.css";

/**
 * Bandeja de WhatsApp (/admin/bandeja/:threadId?): la conversación con las
 * tiendas, leída de la bandeja de HubSpot y mostrada como WhatsApp Web. La
 * pantalla pregunta cada pocos segundos mientras está visible; el servidor
 * decide cuándo ir a HubSpot (ver functions/src/bandeja/sync.ts).
 */

const CADA_LISTA_MS = 10_000;
const CADA_CHAT_MS = 4_000;

/** Corre `fn` ahora y luego cada `ms` después de que termine, solo con la pestaña visible. */
function usePeriodico(fn: () => Promise<void>, ms: number, deps: unknown[]) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let vivo = true;
    let timer: number | undefined;
    const correr = async () => {
      window.clearTimeout(timer);
      if (!vivo) return;
      if (document.visibilityState === "visible") {
        try {
          await ref.current();
        } catch {
          // cada pantalla muestra su propio error
        }
      }
      if (vivo) timer = window.setTimeout(correr, ms);
    };
    const alVolver = () => document.visibilityState === "visible" && void correr();
    void correr();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [ms, ...deps]);
}

type Filtro = "todas" | "no_leidas" | "abiertas" | "cerradas";
const FILTROS: { id: Filtro; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "no_leidas", label: "No leídas" },
  { id: "abiertas", label: "Abiertas" },
  { id: "cerradas", label: "Cerradas" },
];

export function BandejaPage() {
  const { threadId } = useParams<{ threadId?: string }>();
  const navigate = useNavigate();
  const [datos, setDatos] = useState<RespuestaHilos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [q, setQ] = useState("");

  usePeriodico(
    async () => {
      try {
        setDatos(await llamar<RespuestaHilos>("adminBandejaHilos"));
        setError(null);
      } catch (e) {
        setError(mensajeError(e));
      }
    },
    CADA_LISTA_MS,
    [],
  );

  /** Lo que el chat abierto sabe del hilo (leído, último mensaje) se refleja en la lista sin esperar. */
  const actualizarHilo = useCallback((h: Hilo) => {
    setDatos((d) => (d ? { ...d, hilos: d.hilos.map((x) => (x.id === h.id ? { ...x, ...h } : x)) } : d));
  }, []);

  const visibles = useMemo(() => {
    const term = q.trim().toLowerCase();
    const digitos = term.replace(/\D/g, "");
    return (datos?.hilos ?? []).filter((h) => {
      if (filtro === "no_leidas" && !(h.noLeidos > 0 && h.id !== threadId)) return false;
      if (filtro === "abiertas" && h.estado !== "OPEN") return false;
      if (filtro === "cerradas" && h.estado !== "CLOSED") return false;
      if (!term) return true;
      return (
        `${h.nombre} ${h.tienda?.nombre ?? ""} ${h.vistaPrevia} ${h.email ?? ""}`.toLowerCase().includes(term) ||
        (digitos.length >= 3 && (h.telefono ?? "").replace(/\D/g, "").includes(digitos))
      );
    });
  }, [datos, filtro, q, threadId]);

  const noLeidas = (datos?.hilos ?? []).filter((h) => h.noLeidos > 0 && h.id !== threadId).length;
  const seleccionado = datos?.hilos.find((h) => h.id === threadId) ?? null;

  return (
    <div className={`wa${threadId ? " wa--chat" : ""}`}>
      <section className="wa-lista" aria-label="Conversaciones">
        <header className="wa-lista__cabeza">
          <h1>Bandeja de WhatsApp</h1>
          <EstadoSync datos={datos} />
        </header>
        <div className="wa-lista__buscar">
          <input type="search" placeholder="Buscar nombre, tienda o teléfono" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conversación" />
        </div>
        <div className="wa-filtros" role="group" aria-label="Filtrar">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" className={`wa-filtro${filtro === f.id ? " wa-filtro--on" : ""}`} aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
              {f.label}
              {f.id === "no_leidas" && noLeidas > 0 ? ` ${noLeidas}` : ""}
            </button>
          ))}
        </div>
        {error && <p className="wa-aviso wa-aviso--error">{error}</p>}
        {datos && !datos.configurada ? (
          <div className="wa-vacio-lista">
            <p>
              La bandeja todavía no está configurada: falta {datos.faltantes.join(", ")}.
            </p>
            <p>
              Un super admin la configura en <Link to="/admin/bandeja-config">Configuración → Bandeja de WhatsApp</Link>.
            </p>
          </div>
        ) : !datos && !error ? (
          <p className="wa-vacio-lista">Cargando conversaciones…</p>
        ) : visibles.length === 0 ? (
          <p className="wa-vacio-lista">{q || filtro !== "todas" ? "Ninguna conversación coincide." : "Todavía no hay conversaciones."}</p>
        ) : (
          <ul className="wa-hilos">
            {visibles.map((h) => (
              <li key={h.id}>
                <FilaHilo hilo={h} activo={h.id === threadId} onAbrir={() => navigate(`/admin/bandeja/${h.id}`)} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="wa-chat" aria-label="Conversación">
        {threadId ? (
          <Conversacion key={threadId} threadId={threadId} inicial={seleccionado} onHilo={actualizarHilo} onVolver={() => navigate("/admin/bandeja")} />
        ) : (
          <div className="wa-chat__nada">
            <div className="wa-chat__nada-icono" aria-hidden>
              <IconoChat />
            </div>
            <h2>Conversaciones con las tiendas</h2>
            <p>Elige una conversación para leerla y contestar. Los mensajes salen por el WhatsApp de Aviva a través de HubSpot.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function EstadoSync({ datos }: { datos: RespuestaHilos | null }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const s = datos?.sync;
  if (!s) return null;
  if (s.error) return <span className="wa-sync wa-sync--error" title={s.error}>Sin conexión con HubSpot</span>;
  if (!s.ultimaMs) return null;
  const hace = Date.now() - s.ultimaMs;
  return <span className="wa-sync">{hace < 60_000 ? "Al día" : `Actualizado hace ${duracion(hace)}`}</span>;
}

/** Sin nombre en HubSpot, el nombre es el teléfono: se muestra con espacios. */
const esTelefono = (s: string) => /^\+?[\d\s-]{8,}$/.test(s);
const nombreVisible = (h: Hilo) => (esTelefono(h.nombre) ? telefonoBonito(h.nombre) : h.nombre);

function Avatar({ nombre, semilla, chico }: { nombre: string; semilla: string; chico?: boolean }) {
  return (
    <span className={`wa-avatar${chico ? " wa-avatar--chico" : ""}`} style={{ background: esTelefono(nombre) ? "#a5b0b7" : colorAvatar(semilla) }} aria-hidden>
      {esTelefono(nombre) ? (
        <svg viewBox="0 0 24 24" width="60%" height="60%" aria-hidden>
          <circle cx="12" cy="8" r="4.2" fill="currentColor" />
          <path d="M3.5 21c.6-4.4 4.2-7 8.5-7s7.9 2.6 8.5 7z" fill="currentColor" />
        </svg>
      ) : (
        iniciales(nombre)
      )}
    </span>
  );
}

function FilaHilo({ hilo, activo, onAbrir }: { hilo: Hilo; activo: boolean; onAbrir: () => void }) {
  const sinLeer = hilo.noLeidos > 0 && !activo;
  return (
    <button type="button" className={`wa-hilo${activo ? " wa-hilo--activo" : ""}${hilo.estado === "CLOSED" ? " wa-hilo--cerrado" : ""}`} onClick={onAbrir} aria-current={activo ? "true" : undefined}>
      <Avatar nombre={hilo.nombre} semilla={hilo.contactoId ?? hilo.id} />
      <span className="wa-hilo__cuerpo">
        <span className="wa-hilo__fila">
          <span className="wa-hilo__nombre">{nombreVisible(hilo)}</span>
          <span className={`wa-hilo__hora${sinLeer ? " wa-hilo__hora--nuevo" : ""}`}>{cuandoCorto(hilo.ultimoMs)}</span>
        </span>
        {hilo.tienda && <span className="wa-hilo__tienda">{hilo.tienda.nombre}</span>}
        <span className="wa-hilo__fila">
          <span className="wa-hilo__previa">
            {hilo.ultimaDireccion === "saliente" && <Palomitas estado="enviado" />}
            {hilo.vistaPrevia || " "}
          </span>
          {sinLeer && <span className="wa-hilo__badge" aria-label={`${hilo.noLeidos} sin leer`}>{hilo.noLeidos}</span>}
          {!sinLeer && hilo.estado === "CLOSED" && <span className="wa-hilo__etiqueta">Cerrada</span>}
        </span>
      </span>
    </button>
  );
}

// --- La conversación ---

/** Un mensaje que se está mandando; guarda el archivo para poder reintentar. */
type MensajeLocal = MensajeBandeja & { local?: "enviando" | "error"; errorLocal?: string; archivoLocal?: File | null };

function Conversacion({
  threadId,
  inicial,
  onHilo,
  onVolver,
}: {
  threadId: string;
  inicial: Hilo | null;
  onHilo: (h: Hilo) => void;
  onVolver: () => void;
}) {
  const [datos, setDatos] = useState<RespuestaHilo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locales, setLocales] = useState<MensajeLocal[]>([]);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [ligar, setLigar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [menu, setMenu] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const pegadoAbajo = useRef(true);

  const cargar = useCallback(async () => {
    try {
      const r = await llamar<RespuestaHilo>("adminBandejaHilo", { threadId, marcarLeido: document.hasFocus() });
      setDatos(r);
      setError(null);
      onHilo(r.hilo);
      // Los que ya regresaron de HubSpot dejan de ser locales.
      setLocales((ls) => ls.filter((l) => l.local === "error" || !r.mensajes.some((m) => m.id === l.id)));
    } catch (e) {
      setError(mensajeError(e));
    }
  }, [threadId, onHilo]);
  usePeriodico(cargar, CADA_CHAT_MS, [cargar]);

  const hilo = datos?.hilo ?? inicial;
  const mensajes: MensajeLocal[] = useMemo(() => {
    const ids = new Set((datos?.mensajes ?? []).map((m) => m.id));
    return [...(datos?.mensajes ?? []), ...locales.filter((l) => !ids.has(l.id))].sort((a, b) => a.elMs - b.elMs);
  }, [datos, locales]);

  // Bajar al último mensaje al abrir y cuando llega uno nuevo, salvo si la persona subió a leer algo anterior.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pegadoAbajo.current) el.scrollTop = el.scrollHeight;
  }, [mensajes.length, datos?.hilo.id]);
  // Las fotos terminan de cargar después: si la persona estaba abajo, se queda abajo.
  const carril = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = carril.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const s = scroller.current;
      if (s && pegadoAbajo.current) s.scrollTop = s.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!hilo]);
  const alDesplazar = () => {
    const el = scroller.current;
    if (el) pegadoAbajo.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  async function enviar(texto: string, archivo: File | null) {
    const revisado = archivo ? revisarArchivo(archivo.name, archivo.type, archivo.size) : null;
    const tmp: MensajeLocal = {
      id: `local-${Date.now()}`,
      direccion: "saliente",
      texto,
      elMs: Date.now(),
      estado: null,
      error: null,
      remitente: null,
      telefono: null,
      // Mientras sube, se ve el archivo local; al terminar lo reemplaza el que guardó el servidor.
      adjuntos:
        archivo && revisado?.ok
          ? [{ tipo: revisado.tipo, nombre: archivo.name, fileId: null, url: URL.createObjectURL(archivo) }]
          : [],
      local: "enviando",
      archivoLocal: archivo,
    };
    pegadoAbajo.current = true;
    setLocales((ls) => [...ls, tmp]);
    try {
      let r: { mensaje: MensajeBandeja };
      if (archivo) {
        const form = new FormData();
        form.append("threadId", threadId);
        form.append("texto", texto);
        form.append("file", archivo);
        r = await postMultipart<{ mensaje: MensajeBandeja }>("adminBandejaEnviarArchivo", form, true);
      } else {
        r = await llamar<{ mensaje: MensajeBandeja }>("adminBandejaEnviar", { threadId, texto });
      }
      setLocales((ls) => ls.map((l) => (l.id === tmp.id ? r.mensaje : l)));
      void cargar();
      return true;
    } catch (e) {
      setLocales((ls) => ls.map((l) => (l.id === tmp.id ? { ...l, local: "error", errorLocal: mensajeError(e) } : l)));
      void cargar();
      return false;
    }
  }

  async function accion(fn: string, d: object, ok: string) {
    setOcupado(true);
    setAviso(null);
    try {
      await llamar(fn, { threadId, ...d });
      setAviso({ ok: true, texto: ok });
      await cargar();
    } catch (e) {
      setAviso({ ok: false, texto: mensajeError(e) });
    } finally {
      setOcupado(false);
    }
  }

  if (!hilo) {
    return (
      <div className="wa-chat__nada">
        {error ? <p className="wa-aviso wa-aviso--error">{error}</p> : <p>Cargando conversación…</p>}
        <button type="button" className="wa-boton-texto" onClick={onVolver}>
          Volver a la lista
        </button>
      </div>
    );
  }

  const sinCerrar = !!hilo.cerrarDesdeMs && hilo.cerrarDesdeMs > Date.now();
  const avisoBot = textoAvisoBot(datos?.bot ?? null, !!hilo.tienda);
  const cierraPronto = hilo.ventanaAbierta && hilo.cierreVentanaMs && hilo.cierreVentanaMs - Date.now() < 3 * 3600 * 1000;
  let anterior: MensajeLocal | null = null;

  return (
    <>
      <header className="wa-chat__cabeza">
        <button type="button" className="wa-chat__volver" onClick={onVolver} aria-label="Volver a la lista">
          ←
        </button>
        <Avatar nombre={hilo.nombre} semilla={hilo.contactoId ?? hilo.id} chico />
        <div className="wa-chat__quien">
          <strong>{nombreVisible(hilo)}</strong>
          <span>
            {[esTelefono(hilo.nombre) ? "" : telefonoBonito(hilo.telefono), hilo.tienda ? `${hilo.tienda.tipo === "expediente" ? "Expediente KYC · " : ""}${hilo.tienda.nombre}` : "Sin tienda ligada"]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <button type="button" className="wa-chat__mas" aria-label="Más opciones" aria-expanded={menu} onClick={() => setMenu((x) => !x)}>
          ⋮
        </button>
        <div className={`wa-chat__acciones${menu ? " wa-chat__acciones--abierto" : ""}`} onClick={() => setMenu(false)}>
          <button type="button" className="wa-boton-texto" onClick={() => setLigar(true)}>
            {hilo.tienda ? "Cambiar tienda" : "Ligar tienda"}
          </button>
          {hilo.tienda?.tipo === "expediente" && (
            <Link className="wa-boton-texto" to={`/admin/expedientes/${hilo.tienda.id}`}>
              Ver expediente
            </Link>
          )}
          {datos?.urlHubspot && (
            <a className="wa-boton-texto" href={datos.urlHubspot} target="_blank" rel="noreferrer">
              Abrir en HubSpot
            </a>
          )}
          {datos?.bot && (datos.bot.atiende || datos.bot.pausado) && (
            <button
              type="button"
              className="wa-boton-texto"
              disabled={ocupado}
              title={
                datos.bot.pausado
                  ? datos.bot.pausadoPor
                    ? `Lo pausó ${datos.bot.pausadoPor}.`
                    : "La tienda pidió hablar con una persona."
                  : "El asistente contesta con IA, solo sobre el expediente. También se calla 12 horas cuando alguien de Aviva escribe aquí."
              }
              onClick={() =>
                accion("adminBandejaBot", { pausar: !datos.bot!.pausado }, datos.bot!.pausado ? "El asistente vuelve a contestar en esta conversación." : "El asistente ya no contesta en esta conversación.")
              }
            >
              {datos.bot.pausado ? "Reactivar asistente" : "Pausar asistente"}
            </button>
          )}
          <button
            type="button"
            className="wa-boton-texto"
            disabled={ocupado || (hilo.estado === "OPEN" && sinCerrar)}
            title={
              hilo.estado === "OPEN" && sinCerrar
                ? `La tienda escribió en los últimos 2 días. Se puede cerrar en ${duracion(hilo.cerrarDesdeMs! - Date.now())}.`
                : undefined
            }
            onClick={() =>
              hilo.estado === "OPEN"
                ? accion("adminBandejaEstado", { estado: "CLOSED" }, "Conversación cerrada en HubSpot.")
                : accion("adminBandejaEstado", { estado: "OPEN" }, "Conversación reabierta en HubSpot.")
            }
          >
            {hilo.estado === "OPEN" ? "Cerrar conversación" : "Reabrir conversación"}
          </button>
        </div>
      </header>

      {(error || datos?.syncError || aviso || avisoBot) && (
        <div className="wa-chat__avisos">
          {error && <p className="wa-aviso wa-aviso--error">{error}</p>}
          {!error && datos?.syncError && <p className="wa-aviso">{datos.syncError}</p>}
          {!error && avisoBot && <p className="wa-aviso">{avisoBot}</p>}
          {aviso && <p className={`wa-aviso${aviso.ok ? " wa-aviso--ok" : " wa-aviso--error"}`}>{aviso.texto}</p>}
        </div>
      )}

      <div className="wa-chat__mensajes" ref={scroller} onScroll={alDesplazar}>
        <div className="wa-chat__carril" ref={carril}>
          {datos && mensajes.length === 0 && <p className="wa-dia">Sin mensajes todavía</p>}
          {mensajes.map((m) => {
            const nuevoDia = !anterior || claveDia(anterior.elMs) !== claveDia(m.elMs);
            const autor = autorDe(m);
            const mostrarAutor = m.direccion === "saliente" && !!autor && (nuevoDia || anterior?.direccion !== "saliente" || autorDe(anterior) !== autor);
            const seguido = !nuevoDia && anterior?.direccion === m.direccion && !mostrarAutor;
            anterior = m;
            return (
              <Fragment key={m.id}>
                {nuevoDia && <p className="wa-dia">{etiquetaDia(m.elMs)}</p>}
                <Burbuja mensaje={m} threadId={threadId} autor={mostrarAutor ? autor : null} seguido={seguido} onReintentar={() => {
                  setLocales((ls) => ls.filter((l) => l.id !== m.id));
                  void enviar(m.texto, m.archivoLocal ?? null);
                }} onDescartar={() => setLocales((ls) => ls.filter((l) => l.id !== m.id))} />
              </Fragment>
            );
          })}
        </div>
      </div>

      <footer className="wa-chat__pie">
        {hilo.ventanaAbierta ? (
          <>
            {cierraPronto && <p className="wa-ventana">La ventana de WhatsApp se cierra en {duracion(hilo.cierreVentanaMs! - Date.now())}: después solo se puede mandar una plantilla.</p>}
            <Compositor key={threadId} onEnviar={enviar} />
          </>
        ) : (
          <VentanaCerrada hilo={hilo} plantillaDisponible={!!datos?.plantillaDisponible} ocupado={ocupado} onPlantilla={() => accion("adminBandejaPlantilla", {}, "Se pidió la plantilla. HubSpot la envía en unos momentos.")} />
        )}
      </footer>

      {ligar && <LigarTienda hilo={hilo} onClose={() => setLigar(false)} onGuardar={async (tienda) => {
        await accion("adminBandejaLigarTienda", { tienda }, tienda ? "Tienda ligada a la conversación." : "Se quitó la tienda.");
        setLigar(false);
      }} />}
    </>
  );
}

const autorDe = (m: MensajeBandeja | null) => (m ? m.enviadoPor?.nombre || m.enviadoPor?.email || m.remitente || null : null);

function Palomitas({ estado }: { estado: MensajeBandeja["estado"] }) {
  if (estado === "fallido") return <span className="wa-tick wa-tick--error" title="No se entregó">!</span>;
  const doble = estado === "entregado" || estado === "leido";
  return (
    <svg className={`wa-tick${estado === "leido" ? " wa-tick--leido" : ""}`} viewBox="0 0 18 11" width="16" height="11" aria-label={estado === "leido" ? "Leído" : doble ? "Entregado" : "Enviado"} role="img">
      <path d="M1 6l3.2 3.2L11 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {doble && <path d="M7.5 9.2L14.5 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

function Burbuja({
  mensaje: m,
  threadId,
  autor,
  seguido,
  onReintentar,
  onDescartar,
}: {
  mensaje: MensajeLocal;
  threadId: string;
  autor: string | null;
  seguido: boolean;
  onReintentar: () => void;
  onDescartar: () => void;
}) {
  const sale = m.direccion === "saliente";
  return (
    <div className={`wa-fila${sale ? " wa-fila--sale" : ""}${seguido ? " wa-fila--seguido" : ""}`}>
      <div className={`wa-burbuja${sale ? " wa-burbuja--sale" : ""}${m.local === "error" || m.estado === "fallido" ? " wa-burbuja--error" : ""}`}>
        {autor && <span className="wa-burbuja__autor">{autor}</span>}
        {m.adjuntos.map((a, i) => (
          <AdjuntoVista key={`${a.fileId ?? a.url}-${i}`} adjunto={a} threadId={threadId} mensajeId={m.id} />
        ))}
        {m.texto && <span className="wa-burbuja__texto">{formatear(m.texto)}</span>}
        <span className="wa-burbuja__meta">
          {hora(m.elMs)}
          {sale && (m.local === "enviando" ? <span className="wa-reloj" aria-label="Enviando">🕓</span> : m.local !== "error" && <Palomitas estado={m.estado} />)}
        </span>
      </div>
      {(m.local === "error" || (m.estado === "fallido" && m.error)) && (
        <p className="wa-fila__error">
          {m.errorLocal ?? m.error ?? "WhatsApp no entregó este mensaje."}{" "}
          {m.local === "error" && (
            <>
              <button type="button" className="wa-boton-texto" onClick={onReintentar}>
                Reintentar
              </button>
              <button type="button" className="wa-boton-texto" onClick={onDescartar}>
                Descartar
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Ligas clicables y el formato de WhatsApp: *negritas*, _cursivas_ y ~tachado~. */
function formatear(texto: string): ReactNode[] {
  const partes: ReactNode[] = [];
  const re = /(https?:\/\/[^\s]+)|\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~/g;
  let ultimo = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    if (m[1]) partes.push(<a key={k++} href={m[1]} target="_blank" rel="noreferrer">{m[1]}</a>);
    else if (m[2]) partes.push(<strong key={k++}>{m[2]}</strong>);
    else if (m[3]) partes.push(<em key={k++}>{m[3]}</em>);
    else if (m[4]) partes.push(<s key={k++}>{m[4]}</s>);
    ultimo = re.lastIndex;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return partes;
}

/** Las ligas de los archivos de HubSpot vencen: se piden al mostrarlos y se guardan unos minutos. */
const ligas = new Map<string, { url: string; el: number }>();
async function ligaDe(threadId: string, mensajeId: string, a: Adjunto): Promise<string> {
  if (a.url) return a.url;
  const clave = `${threadId}/${a.fileId}`;
  const c = ligas.get(clave);
  if (c && Date.now() - c.el < 8 * 60 * 1000) return c.url;
  const r = await llamar<{ url: string }>("adminBandejaAdjunto", { threadId, mensajeId, fileId: a.fileId });
  ligas.set(clave, { url: r.url, el: Date.now() });
  return r.url;
}

function AdjuntoVista({ adjunto: a, threadId, mensajeId }: { adjunto: Adjunto; threadId: string; mensajeId: string }) {
  const [url, setUrl] = useState<string | null>(a.url);
  const [error, setError] = useState(false);
  const cargar = useCallback(async () => {
    try {
      setUrl(await ligaDe(threadId, mensajeId, a));
      setError(false);
    } catch {
      setError(true);
    }
  }, [threadId, mensajeId, a]);
  useEffect(() => {
    if (a.tipo === "imagen" && !url) void cargar();
  }, [a.tipo, url, cargar]);

  if (a.tipo === "ubicacion")
    return (
      <a className="wa-adjunto" href={a.url ?? "#"} target="_blank" rel="noreferrer">
        📍 {a.nombre}
      </a>
    );
  if (a.tipo === "imagen")
    return url ? (
      <a href={url} target="_blank" rel="noreferrer" className="wa-imagen">
        <img src={url} alt={a.nombre} loading="lazy" onError={() => setError(true)} />
      </a>
    ) : (
      <button type="button" className="wa-adjunto" onClick={cargar}>
        📷 {error ? "No se pudo cargar la foto. Reintentar" : "Cargando foto…"}
      </button>
    );
  if ((a.tipo === "audio" || a.tipo === "video") && url)
    return a.tipo === "audio" ? <audio className="wa-audio" controls autoPlay src={url} /> : <video className="wa-video" controls src={url} />;
  return (
    <button
      type="button"
      className="wa-adjunto"
      onClick={async () => {
        if (a.tipo === "archivo") {
          // La ventana se abre en el clic (si no, el navegador la bloquea) y luego se le pone la liga.
          const w = window.open("", "_blank");
          try {
            const u = await ligaDe(threadId, mensajeId, a);
            if (w) w.location.href = u;
            else window.location.href = u;
          } catch {
            w?.close();
            setError(true);
          }
        } else void cargar();
      }}
    >
      {a.tipo === "audio" ? "🎤 Escuchar nota de voz" : a.tipo === "video" ? "🎥 Ver video" : `📎 ${a.nombre}`}
      {error && " · no se pudo abrir"}
    </button>
  );
}

function Compositor({ onEnviar }: { onEnviar: (texto: string, archivo: File | null) => Promise<boolean> }) {
  const [texto, setTexto] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const selector = useRef<HTMLInputElement>(null);
  const vista = useMemo(() => (archivo && archivo.type.startsWith("image/") ? URL.createObjectURL(archivo) : null), [archivo]);
  useEffect(() => () => {
    if (vista) URL.revokeObjectURL(vista);
  }, [vista]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [texto]);
  useEffect(() => area.current?.focus(), []);

  const elegir = (f: File | null | undefined) => {
    if (!f) return;
    const r = revisarArchivo(f.name, f.type, f.size);
    if (!r.ok) {
      setErrorArchivo(r.error);
      return;
    }
    setErrorArchivo(null);
    setArchivo(f);
    area.current?.focus();
  };

  const limpio = texto.trim();
  // Con archivo, el texto es el pie (opcional, y más corto); sin archivo, el mensaje.
  const maximo = archivo ? MAX_PIE : MAX_TEXTO;
  const listo = (archivo || limpio) && limpio.length <= maximo;
  const mandar = () => {
    if (!listo) return;
    setTexto("");
    setArchivo(null);
    setErrorArchivo(null);
    void onEnviar(limpio, archivo);
    area.current?.focus();
  };
  return (
    <form
      className="wa-compositor-caja"
      onSubmit={(e) => {
        e.preventDefault();
        mandar();
      }}
    >
      {(archivo || errorArchivo) && (
        <div className={`wa-adjuntando${errorArchivo ? " wa-adjuntando--error" : ""}`}>
          {archivo ? (
            <>
              {vista ? <img src={vista} alt="" className="wa-adjuntando__img" /> : <span className="wa-adjuntando__icono">{archivo.type.startsWith("video/") ? "🎥" : "📎"}</span>}
              <span className="wa-adjuntando__nombre">
                {archivo.name}
                <small>{(archivo.size / 1024 / 1024).toFixed(1)} MB · el texto que escribas va como pie</small>
              </span>
            </>
          ) : (
            <span className="wa-adjuntando__nombre">{errorArchivo}</span>
          )}
          <button
            type="button"
            className="wa-adjuntando__quitar"
            aria-label="Quitar archivo"
            onClick={() => {
              setArchivo(null);
              setErrorArchivo(null);
            }}
          >
            ✕
          </button>
        </div>
      )}
      <div className="wa-compositor">
        <button type="button" className="wa-adjuntar" aria-label="Adjuntar foto o archivo" title="Adjuntar foto o archivo" onClick={() => selector.current?.click()}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
            <path
              d="M16.5 6.5v10.1a4.5 4.5 0 0 1-9 0V5.5a3 3 0 0 1 6 0v10.4a1.5 1.5 0 0 1-3 0V6.5H9v9.4a3 3 0 0 0 6 0V5.5a4.5 4.5 0 0 0-9 0v11.1a6 6 0 0 0 12 0V6.5z"
              fill="currentColor"
            />
          </svg>
        </button>
        <input
          ref={selector}
          type="file"
          hidden
          accept={ACEPTA_ARCHIVOS}
          onChange={(e) => {
            elegir(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <textarea
          ref={area}
          rows={1}
          placeholder={archivo ? "Agrega un comentario (opcional)" : "Escribe un mensaje"}
          value={texto}
          maxLength={maximo}
          onChange={(e) => setTexto(e.target.value)}
          onPaste={(e) => {
            // Pegar una captura de pantalla la adjunta, como en WhatsApp Web.
            const f = Array.from(e.clipboardData.files)[0];
            if (f) {
              e.preventDefault();
              elegir(f);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              mandar();
            }
          }}
          aria-label="Mensaje"
        />
        <button type="submit" className="wa-enviar" disabled={!listo} aria-label="Enviar">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
            <path d="M3.4 20.4 21 12 3.4 3.6l.1 6.5L15 12 3.5 13.9z" fill="currentColor" />
          </svg>
        </button>
      </div>
    </form>
  );
}

function VentanaCerrada({ hilo, plantillaDisponible, ocupado, onPlantilla }: { hilo: Hilo; plantillaDisponible: boolean; ocupado: boolean; onPlantilla: () => void }) {
  const pedida = hilo.plantilla && hilo.plantilla.solicitadaMs > (hilo.ultimoEntranteMs ?? 0);
  return (
    <div className="wa-cerrada">
      <p>
        <strong>{hilo.ultimoEntranteMs ? "Pasaron más de 24 horas desde el último mensaje de la tienda." : "La tienda todavía no ha escrito."}</strong>{" "}
        WhatsApp solo permite mandar una plantilla aprobada; cuando la tienda conteste, podrás escribir normal.
      </p>
      <div className="wa-cerrada__pie">
        <span className="wa-cerrada__pedida">
          {!plantillaDisponible
            ? "No hay plantilla configurada (Configuración → Bandeja de WhatsApp)."
            : pedida
              ? `Plantilla pedida ${cuandoCorto(hilo.plantilla!.solicitadaMs)} a las ${hora(hilo.plantilla!.solicitadaMs)} por ${hilo.plantilla!.por}.`
              : !hilo.contactoId
                ? "La conversación no tiene contacto de HubSpot: la plantilla se manda desde HubSpot."
                : ""}
        </span>
        {plantillaDisponible && (
          <button type="button" className="wa-boton" disabled={ocupado || !hilo.contactoId} onClick={onPlantilla}>
            {pedida ? "Volver a enviar plantilla" : "Enviar plantilla"}
          </button>
        )}
      </div>
    </div>
  );
}

function LigarTienda({ hilo, onClose, onGuardar }: { hilo: Hilo; onClose: () => void; onGuardar: (t: { tipo: "tienda" | "expediente"; id: string } | null) => Promise<void> }) {
  const [tiendas, setTiendas] = useState<{ id: string; nombre: string }[]>([]);
  const [expedientes, setExpedientes] = useState<{ id: string; nombre: string }[]>([]);
  const [valor, setValor] = useState(hilo.tienda ? `${hilo.tienda.tipo}:${hilo.tienda.id}` : "");
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    adminListConcesionariosCallable()
      .then((r) => setTiendas(r.data.concesionarios.filter((t) => !t.prueba).map((t) => ({ id: t.concesionarioId, nombre: `${t.numero ? `${t.numero} · ` : ""}${t.nombre}` }))))
      .catch(() => setTiendas([]));
    llamar<{ expedientes: Array<{ id: string; numeroTienda: string | null; nombreTienda: string; estado: string; concesionarioId: string | null; contacto?: { nombre?: string } }> }>("adminKycListar")
      .then((r) => setExpedientes(r.expedientes.filter((e) => e.estado !== "cancelado" && !e.concesionarioId).map((e) => ({ id: e.id, nombre: nombreTienda(e) }))))
      .catch(() => setExpedientes([]));
  }, []);
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          setGuardando(true);
          const [tipo, ...id] = valor.split(":");
          await onGuardar(valor ? { tipo: tipo as "tienda" | "expediente", id: id.join(":") } : null);
          setGuardando(false);
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>¿De qué tienda es esta conversación?</h3>
          <p className="adm-field__ayuda">
            Se liga el contacto de HubSpot ({hilo.nombre}{hilo.telefono ? `, ${telefonoBonito(hilo.telefono)}` : ""}): vale para todas sus conversaciones.
          </p>
        </header>
        <div className="adm-modal__cuerpo">
          <label className="adm-field">
            <span className="adm-field__label">Tienda</span>
            <select value={valor} onChange={(e) => setValor(e.target.value)}>
              <option value="">Sin tienda</option>
              {tiendas.length > 0 && (
                <optgroup label="Tiendas en Paydesk">
                  {tiendas.map((t) => (
                    <option key={t.id} value={`tienda:${t.id}`}>
                      {t.nombre}
                    </option>
                  ))}
                </optgroup>
              )}
              {expedientes.length > 0 && (
                <optgroup label="En alta (expediente KYC)">
                  {expedientes.map((x) => (
                    <option key={x.id} value={`expediente:${x.id}`}>
                      {x.nombre}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--primario" disabled={guardando}>
            {guardando ? "Guardando..." : "Guardar"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function IconoChat() {
  return (
    <svg viewBox="0 0 48 48" width="56" height="56" aria-hidden>
      <path
        d="M24 6C13.5 6 5 13.6 5 23c0 4.3 1.8 8.3 4.8 11.3L8 42l8.4-3.6c2.4.9 4.9 1.4 7.6 1.4 10.5 0 19-7.6 19-17S34.5 6 24 6z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="23" r="2" fill="currentColor" />
      <circle cx="24" cy="23" r="2" fill="currentColor" />
      <circle cx="32" cy="23" r="2" fill="currentColor" />
    </svg>
  );
}

/**
 * El aviso del asistente en la conversación: por qué no contesta aquí, si está
 * pausado o si falló la última vez. Apagado, solo se avisa en conversaciones ligadas.
 */
function textoAvisoBot(bot: RespuestaHilo["bot"], ligada: boolean): string | null {
  if (!bot) return null;
  const ultima = bot.ultimaRevision
    ? ` Última revisión (${new Date(bot.ultimaRevision.ms).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}): ${bot.ultimaRevision.texto}.`
    : "";
  if (!bot.activo) return ligada ? bot.motivo : null;
  if (!bot.atiende) return bot.motivo + ultima;
  if (bot.pausado)
    return `Asistente pausado${bot.pausadoPor ? ` por ${bot.pausadoPor}` : ": la tienda pidió hablar con una persona"}${
      bot.pausadoHastaMs && bot.pausadoHastaMs - Date.now() < 30 * 864e5 ? ` (vuelve a contestar en ${duracion(bot.pausadoHastaMs - Date.now())})` : ""
    }.`;
  return bot.ultimaRevision && bot.ultimaRevision.texto !== "contestó" ? `Asistente activo.${ultima}` : null;
}
