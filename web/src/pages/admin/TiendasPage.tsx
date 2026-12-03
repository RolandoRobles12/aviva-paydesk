import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  adminListConcesionariosCallable,
  adminGetRolloutCallable,
  adminSetRolloutCallable,
  adminSyncConstruramaCallable,
  adminLigaContrasenaCallable,
  adminUpdateConcesionarioCallable,
  enviarCorreoContrasena,
  ligaRestablecer,
  type CapacitacionAdmin,
} from "../../lib/firebase";
import { capacitacionDeTienda } from "../../capacitacion/progreso";
import { useEsSuperAdmin } from "../../lib/adminRol";
import type { AdminConcesionario } from "../../types/admin";
import { Modal } from "../../components/Modal";
import { StatTiles } from "../../components/StatTiles";
import {
  Badge,
  Card,
  Cargando,
  EmptyState,
  Field,
  MensajeInline,
  Notice,
  PageHeader,
} from "../../components/admin/ui";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Store catalog. Rows appear on their own as deals sync from HubSpot —
 * this screen is for giving each store a name its people recognize
 * (HubSpot's `#0046 - TEQ CR` means nothing to them) and inviting the
 * people who work there. A store can have more than one invited email, and
 * the same email can be invited to more than one store — someone with
 * several stores sees all of them in one combined list once they sign in.
 */
export function TiendasPage() {
  const esSuper = useEsSuperAdmin();
  const [tiendas, setTiendas] = useState<AdminConcesionario[] | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [soloSinUsuarios, setSoloSinUsuarios] = useState(false);
  const [soloSinCapacitar, setSoloSinCapacitar] = useState(false);
  /** Correo en minúsculas → avance en la capacitación de tiendas (pestaña "Aprende"). */
  const [capacitacion, setCapacitacion] = useState<Record<string, CapacitacionAdmin>>({});
  /** Cuál de las dos ligas de la capacitación se acaba de copiar. */
  const [ligaCopiada, setLigaCopiada] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<AdminConcesionario | null>(null);
  const [sincronizando, setSincronizando] = useState(false);
  const [resultadoSync, setResultadoSync] = useState<string | null>(null);
  /** What the last store edit actually did with the invited emails. */
  const [resultadoGuardado, setResultadoGuardado] = useState<string | null>(null);
  const [fechaRollout, setFechaRollout] = useState<string | null>(null);

  async function cargar() {
    try {
      const result = await adminListConcesionariosCallable();
      setTiendas(result.data.concesionarios);
      setCapacitacion(result.data.capacitacionPorCorreo ?? {});
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el catálogo.");
    }
  }

  useEffect(() => {
    void cargar();
    void (async () => {
      try {
        const r = await adminGetRolloutCallable();
        setFechaRollout(r.data.fechaRollout);
      } catch {
        // Non-fatal: the catalog is still usable without the rollout date.
      }
    })();
  }, []);

  const filtradas = useMemo(() => {
    if (!tiendas) return [];
    const q = busqueda.trim().toLowerCase();
    if (!q) return tiendas;
    return tiendas.filter(
      (t) =>
        t.nombre.toLowerCase().includes(q) ||
        t.kiosco.toLowerCase().includes(q) ||
        t.usuarios.some((u) => u.includes(q)) ||
        (t.vendedores ?? []).some((u) => u.includes(q)),
    );
  }, [tiendas, busqueda]);

  const visibles = filtradas
    .filter((t) => !soloSinUsuarios || t.usuarios.length === 0)
    // Con gente invitada y alguien que no ha terminado: a quién hay que
    // empujar antes de que empiece a llamar con dudas.
    .filter((t) => {
      if (!soloSinCapacitar) return true;
      const c = capacitacionDeTienda(t.usuarios, capacitacion);
      return c.personas > 0 && c.completas < c.personas;
    });

  const resumen = useMemo(() => {
    // Las tiendas de prueba no cuentan en estas cifras.
    const lista = (tiendas ?? []).filter((t) => !t.prueba);
    return {
      total: lista.length,
      sinUsuarios: lista.filter((t) => t.usuarios.length === 0).length,
      conVarios: lista.filter((t) => t.usuarios.length > 1).length,
      // Por persona, no por tienda: un correo en tres tiendas es una persona.
      sinCapacitar: [
        ...new Set(
          lista.flatMap((t) => [...t.usuarios, ...(t.vendedores ?? [])].map((u) => u.toLowerCase())),
        ),
      ].filter(
        (email) => {
          const a = capacitacion[email];
          return !a || a.completadas < a.total;
        },
      ).length,
    };
  }, [tiendas, capacitacion]);

  const ligaAyuda = `${window.location.origin}/ayuda`;
  const ligaAyudaVendedores = `${window.location.origin}/ayuda/asesores`;

  async function copiarLiga(liga: string) {
    try {
      await navigator.clipboard.writeText(liga);
      setLigaCopiada(liga);
      setTimeout(() => setLigaCopiada(null), 2000);
    } catch {
      // Sin permiso de portapapeles: la liga está a la vista para copiarla a mano.
    }
  }

  async function sincronizar() {
    setSincronizando(true);
    setResultadoSync(null);
    setError(null);
    try {
      const result = await adminSyncConstruramaCallable();
      const { totalFound, synced, newStores, skippedNoConcesionario, failed } = result.data;
      setResultadoSync(
        `${synced} de ${totalFound} deals sincronizados · ${newStores} tiendas nuevas` +
          (skippedNoConcesionario ? ` · ${skippedNoConcesionario} sin Kiosco` : "") +
          (failed ? ` · ${failed} con error` : ""),
      );
      await cargar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo sincronizar.");
    } finally {
      setSincronizando(false);
    }
  }

  const encabezado = (
    <PageHeader
      titulo="Tiendas"
      descripcion="Las tiendas aparecen solas conforme llegan solicitudes de HubSpot. Aquí les das nombre y decides quién de cada tienda puede entrar a Paydesk."
    />
  );

  if (error && !tiendas) {
    return (
      <>
        {encabezado}
        <Notice tono="error">{error}</Notice>
      </>
    );
  }

  if (!tiendas) {
    return (
      <>
        {encabezado}
        <Cargando texto="Cargando tiendas..." />
      </>
    );
  }

  return (
    <section>
      {encabezado}

      {resultadoSync && <Notice tono="ok">{resultadoSync}</Notice>}
      {resultadoGuardado && <Notice tono="ok">{resultadoGuardado}</Notice>}
      {error && <Notice tono="error">{error}</Notice>}

      <StatTiles
        stats={[
          { label: "Tiendas", value: resumen.total.toLocaleString("es-MX") },
          {
            label: "Sin nadie con acceso",
            value: resumen.sinUsuarios.toLocaleString("es-MX"),
            tone: resumen.sinUsuarios > 0 ? "accion" : "neutral",
          },
          {
            label: "Con más de una persona",
            value: resumen.conVarios.toLocaleString("es-MX"),
          },
          {
            label: "Personas sin terminar la capacitación",
            value: resumen.sinCapacitar.toLocaleString("es-MX"),
            tone: resumen.sinCapacitar > 0 ? "accion" : "neutral",
          },
        ]}
      />

      <Notice tono="info" titulo="Capacitación para tiendas">
        <p>
          Cada persona invitada ve la pestaña “Aprende” con su curso: el personal con
          acceso completo aprende documentos y caja; el asesor de ventas, etapas y seguimiento.
          Su avance aparece abajo, en “Quién tiene acceso”. Para mandarla antes de
          invitar a alguien, usa la versión abierta:
        </p>
        <p>
          Personal:{" "}
          <a href="/ayuda" target="_blank" rel="noopener noreferrer">
            {ligaAyuda}
          </a>{" "}
          <button
            type="button"
            className="adm-btn adm-btn--texto adm-btn--chico"
            onClick={() => copiarLiga(ligaAyuda)}
          >
            {ligaCopiada === ligaAyuda ? "Copiada" : "Copiar liga"}
          </button>
        </p>
        <p>
          Asesores de ventas:{" "}
          <a href="/ayuda/asesores" target="_blank" rel="noopener noreferrer">
            {ligaAyudaVendedores}
          </a>{" "}
          <button
            type="button"
            className="adm-btn adm-btn--texto adm-btn--chico"
            onClick={() => copiarLiga(ligaAyudaVendedores)}
          >
            {ligaCopiada === ligaAyudaVendedores ? "Copiada" : "Copiar liga"}
          </button>
        </p>
      </Notice>

      <div className="adm-filtros">
        <input
          type="search"
          aria-label="Buscar tienda"
          placeholder="Buscar por nombre, número o correo"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <label className={`adm-check${soloSinUsuarios ? " adm-check--on" : ""}`}>
          <input
            type="checkbox"
            checked={soloSinUsuarios}
            onChange={(e) => setSoloSinUsuarios(e.target.checked)}
          />
          Solo sin nadie con acceso
        </label>
        <label className={`adm-check${soloSinCapacitar ? " adm-check--on" : ""}`}>
          <input
            type="checkbox"
            checked={soloSinCapacitar}
            onChange={(e) => setSoloSinCapacitar(e.target.checked)}
          />
          Solo con capacitación pendiente
        </label>
      </div>

      <div className="adm-tabla-wrap">
        <table className="adm-tabla">
          <thead>
            <tr>
              <th>Tienda</th>
              <th>Quién tiene acceso</th>
              <th>Arranque</th>
              <th className="adm-oculto-movil"></th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((t) => (
              <tr key={t.concesionarioId}>
                <td>
                  <strong>{t.nombre}</strong>
                  {t.prueba && (
                    <>
                      {" "}
                      <Badge tono="neutro" title="Tienda de prueba: no cuenta en métricas, reportes ni pendientes">
                        Prueba
                      </Badge>
                    </>
                  )}
                  <div className="adm-field__ayuda adm-mono">{t.kiosco}</div>
                  <span className="adm-solo-movil adm-fila__acciones" style={{ marginLeft: 0, marginTop: "0.4rem" }}>
                    <button
                      type="button"
                      className="adm-btn adm-btn--secundario adm-btn--chico"
                      onClick={() => setEditando(t)}
                    >
                      {t.usuarios.length === 0 ? "Invitar" : "Editar"}
                    </button>
                    <Link to={`/admin/solicitudes?tienda=${encodeURIComponent(t.concesionarioId)}`} className="adm-btn adm-btn--texto adm-btn--chico">
                      Ver solicitudes
                    </Link>
                  </span>
                </td>
                <td>
                  {t.usuarios.length === 0 ? (
                    <Badge tono="warn">Nadie todavía</Badge>
                  ) : (
                    <>
                      <span title={t.usuarios.join(", ")}>
                        {t.usuarios.length === 1 ? t.usuarios[0] : `${t.usuarios.length} personas`}
                      </span>
                      <div>
                        <EstadoCapacitacion usuarios={t.usuarios} porCorreo={capacitacion} />
                      </div>
                    </>
                  )}
                  {(t.vendedores ?? []).length > 0 && (
                    <div className="adm-field__ayuda" title={(t.vendedores ?? []).join(", ")}>
                      +{" "}
                      {t.vendedores.length === 1 ? "1 asesor de ventas" : `${t.vendedores.length} asesores de ventas`}
                      {" · "}
                      {(() => {
                        const c = capacitacionDeTienda(t.vendedores, capacitacion);
                        return `${c.completas} de ${c.personas} con capacitación completa`;
                      })()}
                    </div>
                  )}
                </td>
                <td>{t.rolloutDesde ?? <span className="adm-field__ayuda">General</span>}</td>
                <td className="adm-oculto-movil">
                  <span className="adm-fila__acciones">
                    <button
                      type="button"
                      className="adm-btn adm-btn--secundario adm-btn--chico"
                      onClick={() => setEditando(t)}
                    >
                      {t.usuarios.length === 0 ? "Invitar" : "Editar"}
                    </button>
                    <Link to={`/admin/solicitudes?tienda=${encodeURIComponent(t.concesionarioId)}`} className="adm-btn adm-btn--texto adm-btn--chico">
                      Ver solicitudes
                    </Link>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {visibles.length === 0 && (
        <EmptyState icono="⌕" titulo="Ninguna tienda coincide">
          Prueba con otra búsqueda.
        </EmptyState>
      )}

      <h2 className="admin-title admin-title--secondary">Ajustes de todas las tiendas</h2>
      <RolloutCard
        editable={esSuper}
        fecha={fechaRollout}
        onSaved={setFechaRollout}
        onError={setError}
      />

      {esSuper && (
        <Card
          titulo="Traer todo de HubSpot"
          descripcion="Normalmente no hace falta: Paydesk se actualiza solo. Úsalo la primera vez o si sospechas que faltan solicitudes. Puede tardar varios minutos."
          pie={
            <button
              type="button"
              className="adm-btn adm-btn--secundario"
              onClick={sincronizar}
              disabled={sincronizando}
            >
              {sincronizando ? "Trayendo de HubSpot... no cierres esta pantalla" : "Sincronizar todo ahora"}
            </button>
          }
        />
      )}

      {editando && (
        <Modal onClose={() => setEditando(null)} className="modal-panel--tienda">
          <EditarTiendaForm
            tienda={editando}
            todasLasTiendas={tiendas}
            capacitacion={capacitacion}
            onCancel={() => setEditando(null)}
            onSaved={async (mensaje) => {
              setEditando(null);
              setResultadoGuardado(mensaje);
              await cargar();
            }}
          />
        </Modal>
      )}
    </section>
  );
}

/** Una línea por tienda: ¿su gente ya se capacitó? El detalle por correo está en "Editar". */
function EstadoCapacitacion({
  usuarios,
  porCorreo,
}: {
  usuarios: string[];
  porCorreo: Record<string, CapacitacionAdmin>;
}) {
  const c = capacitacionDeTienda(usuarios, porCorreo);
  const detalle = usuarios
    .map((u) => {
      const a = porCorreo[u.toLowerCase()];
      return `${u}: ${a ? `${a.completadas} de ${a.total} lecciones` : "sin empezar"}`;
    })
    .join("\n");
  if (c.completas === c.personas) {
    return (
      <Badge tono="ok" title={detalle}>
        Capacitación completa
      </Badge>
    );
  }
  if (c.completas === 0 && c.enCurso === 0) {
    return (
      <Badge tono="warn" title={detalle}>
        Sin capacitación
      </Badge>
    );
  }
  return (
    <Badge tono="warn" title={detalle}>
      {c.personas === 1
        ? "Capacitación a medias"
        : `${c.completas} de ${c.personas} capacitados`}
    </Badge>
  );
}

function AvanceCorreoBadge({ avance }: { avance: CapacitacionAdmin | undefined }) {
  if (!avance || avance.completadas === 0) {
    return (
      <Badge tono="warn" title="No ha pasado ninguna lección de la capacitación">
        Sin capacitación
      </Badge>
    );
  }
  if (avance.completadas >= avance.total) {
    return (
      <Badge
        tono="ok"
        title={
          avance.completaEn
            ? `Terminó la capacitación el ${new Date(avance.completaEn).toLocaleDateString("es-MX")}`
            : "Terminó la capacitación"
        }
      >
        ✓ Capacitado
      </Badge>
    );
  }
  return (
    <Badge tono="neutro" title="Lecciones de la capacitación que ya pasó">
      {avance.completadas}/{avance.total} lecciones
    </Badge>
  );
}

/** El correo de "restablecer contraseña" de una persona: enviando (ok null), enviado o con error. */
type EstadoRestablecer = { ok: boolean | null; texto: string };

/**
 * La liga para crear la contraseña, sacada desde el panel para mandarla por
 * otro medio: pidiéndola (cargando), lista para pegar, o con error.
 */
type EstadoLiga =
  | { estado: "cargando" }
  | { estado: "lista"; url: string; texto: string }
  | { estado: "error"; texto: string };

/** Lo que Firebase (o Gmail) responde al pedir el correo, en algo que el admin pueda usar. */
function mensajeErrorRestablecer(err: unknown): string {
  const code = (err as { code?: string })?.code;
  // Gmail falló de forma pasajera: el backend ya lo explica.
  if (code === "functions/unavailable" && err instanceof Error) return err.message;
  if (code === "auth/too-many-requests") {
    return "Se pidieron demasiados correos seguidos. Intenta de nuevo en unos minutos.";
  }
  if (code === "auth/network-request-failed") return "Sin conexión. Intenta de nuevo.";
  return "No se pudo enviar el correo. Intenta de nuevo.";
}

/**
 * Una persona con acceso a la tienda: su correo, cómo va en la
 * capacitación, en qué otras tiendas trabaja y lo que se puede hacer con
 * ella. "Reenviar correo" y "Copiar liga" solo aparecen para quien ya está
 * guardado: a un correo recién agregado le llega la invitación al guardar.
 */
function PersonaFila({
  email,
  avance,
  otras,
  esNuevo,
  restablecer,
  onRestablecer,
  liga,
  onLiga,
  onQuitar,
  bloqueado,
}: {
  email: string;
  avance: CapacitacionAdmin | undefined;
  otras?: string[];
  esNuevo: boolean;
  restablecer: EstadoRestablecer | undefined;
  onRestablecer: () => void;
  liga: EstadoLiga | undefined;
  onLiga: () => void;
  onQuitar: () => void;
  bloqueado: boolean;
}) {
  const enviando = restablecer?.ok === null;
  const sacandoLiga = liga?.estado === "cargando";
  return (
    <li className="adm-persona">
      <span className="adm-persona__info">
        <span className="adm-persona__correo">{email}</span>
        <span className="adm-persona__etiquetas">
          {esNuevo ? (
            <Badge tono="neutro" title="Se le manda la invitación por correo en cuanto guardes">
              Nuevo · se invita al guardar
            </Badge>
          ) : (
            <AvanceCorreoBadge avance={avance} />
          )}
          {otras && otras.length > 0 && (
            <Badge tono="neutro" title={`También trabaja en: ${otras.join(", ")}`}>
              +{otras.length} {otras.length === 1 ? "tienda" : "tiendas"}
            </Badge>
          )}
        </span>
      </span>
      <span className="adm-persona__acciones">
        {!esNuevo && (
          <>
            <button
              type="button"
              className="adm-btn adm-btn--secundario adm-btn--chico"
              onClick={onRestablecer}
              disabled={enviando || bloqueado}
              title="Le manda otra vez el correo con la liga para crear su contraseña. Sirve si no le llegó la invitación o si olvidó su contraseña."
            >
              {enviando ? "Enviando..." : "Reenviar correo"}
            </button>
            <button
              type="button"
              className="adm-btn adm-btn--secundario adm-btn--chico"
              onClick={onLiga}
              disabled={sacandoLiga || bloqueado}
              title="Si el correo no le llega: copia la liga para crear su contraseña y mándasela por WhatsApp."
            >
              {sacandoLiga ? "Generando..." : "Copiar liga"}
            </button>
          </>
        )}
        <button
          type="button"
          className="adm-btn adm-btn--texto adm-btn--chico adm-persona__quitar"
          onClick={onQuitar}
          disabled={bloqueado}
          aria-label={`Quitar a ${email}`}
        >
          Quitar
        </button>
      </span>
      {restablecer && restablecer.ok !== null && (
        <span className="adm-persona__msg">
          <MensajeInline ok={restablecer.ok}>{restablecer.texto}</MensajeInline>
        </span>
      )}
      {liga?.estado === "error" && (
        <span className="adm-persona__msg">
          <MensajeInline ok={false}>{liga.texto}</MensajeInline>
        </span>
      )}
      {liga?.estado === "lista" && (
        <span className="adm-persona__msg adm-persona__liga">
          <MensajeInline ok>{liga.texto}</MensajeInline>
          <input
            type="text"
            className="adm-mono"
            readOnly
            value={liga.url}
            aria-label={`Liga para crear la contraseña de ${email}`}
            onFocus={(e) => e.currentTarget.select()}
          />
        </span>
      )}
    </li>
  );
}

function EditarTiendaForm({
  tienda,
  todasLasTiendas,
  capacitacion,
  onCancel,
  onSaved,
}: {
  tienda: AdminConcesionario;
  /** The whole catalog, so the form can tell which emails already work at other stores. */
  todasLasTiendas: AdminConcesionario[];
  /** Avance de cada correo en la capacitación, para mostrarlo junto a cada uno. */
  capacitacion: Record<string, CapacitacionAdmin>;
  onCancel: () => void;
  onSaved: (mensaje: string | null) => void;
}) {
  const [nombre, setNombre] = useState(tienda.nombre);
  const [usuarios, setUsuarios] = useState<string[]>(tienda.usuarios);
  const [nuevoCorreo, setNuevoCorreo] = useState("");
  const [vendedores, setVendedores] = useState<string[]>(tienda.vendedores ?? []);
  const [nuevoVendedor, setNuevoVendedor] = useState("");
  const esSuper = useEsSuperAdmin();
  const [rolloutDesde, setRolloutDesde] = useState(tienda.rolloutDesde ?? "");
  const [prueba, setPrueba] = useState(tienda.prueba === true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invitando, setInvitando] = useState(false);
  // Emails whose store record saved fine but whose invite email failed to
  // send (throttling, a transient network error). Re-submitting the form
  // won't retry these on its own — usuarios already reflects them, so the
  // backend sees no diff to (re-)invite — so a dedicated retry is the only
  // way to actually resend.
  const [fallidos, setFallidos] = useState<string[]>([]);
  const [restablecer, setRestablecer] = useState<Record<string, EstadoRestablecer>>({});
  const [ligas, setLigas] = useState<Record<string, EstadoLiga>>({});
  // Solo a quien ya está guardado en la tienda se le puede mandar: un correo
  // recién agregado todavía no tiene cuenta, y recibe la invitación al guardar.
  const guardados = useMemo(
    () => new Set([...tienda.usuarios, ...(tienda.vendedores ?? [])]),
    [tienda.usuarios, tienda.vendedores],
  );

  async function enviarRestablecer(email: string) {
    setRestablecer((r) => ({ ...r, [email]: { ok: null, texto: "" } }));
    try {
      const r = await enviarCorreoContrasena(tienda.concesionarioId, email);
      const hora = new Date().toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
      setRestablecer((x) => ({
        ...x,
        [email]: {
          ok: true,
          texto:
            r.via === "paydesk"
              ? `Correo enviado desde ${r.remitente} (${hora}). Su liga dura 24 horas.`
              : `Correo enviado por Firebase (${hora}). Su liga vence en 1 hora.` +
                (r.aviso ? ` No salió de la cuenta de Paydesk: ${r.aviso}` : ""),
        },
      }));
    } catch (err) {
      setRestablecer((r) => ({ ...r, [email]: { ok: false, texto: mensajeErrorRestablecer(err) } }));
    }
  }

  /**
   * Para cuando el correo no llega (filtro del proveedor, spam): una liga
   * de Paydesk de 24 horas (la del correo de Firebase vence en una), copiada
   * para mandarla por WhatsApp. Si el
   * portapapeles no está disponible, la liga queda a la vista para copiarla
   * a mano.
   */
  async function sacarLiga(email: string) {
    setLigas((l) => ({ ...l, [email]: { estado: "cargando" } }));
    try {
      const { data } = await adminLigaContrasenaCallable({
        concesionarioId: tienda.concesionarioId,
        email,
      });
      const url = ligaRestablecer(data.liga);
      let copiada = false;
      try {
        await navigator.clipboard.writeText(url);
        copiada = true;
      } catch {
        // Sin permiso de portapapeles: la liga se muestra abajo para copiarla.
      }
      const partes = [
        copiada ? "Liga copiada." : "Copia esta liga.",
        "Mándasela por WhatsApp: sirve una sola vez, vence en 24 horas, y deja sin efecto las ligas que hayas sacado antes para este correo.",
      ];
      if (data.cuentaRecreada) {
        partes.push("Su cuenta no existía (por eso no le llegaba el correo) y se volvió a crear.");
      } else if (!data.tieneContrasena) {
        partes.push("Todavía no ha creado su contraseña.");
      }
      setLigas((l) => ({ ...l, [email]: { estado: "lista", url, texto: partes.join(" ") } }));
    } catch (err) {
      setLigas((l) => ({
        ...l,
        [email]: {
          estado: "error",
          texto: err instanceof Error ? err.message : "No se pudo generar la liga. Intenta de nuevo.",
        },
      }));
    }
  }

  // Which other stores each listed email already works at. Computed from
  // the catalog the page already loaded — no extra call. Reflects saved
  // state, so typing an email that exists elsewhere surfaces it right
  // away, before saving.
  const otrasTiendas = useMemo(() => {
    const mapa = new Map<string, string[]>();
    for (const email of usuarios) {
      const otras = todasLasTiendas
        .filter(
          (t) =>
            t.concesionarioId !== tienda.concesionarioId &&
            t.usuarios.includes(email),
        )
        .map((t) => t.nombre);
      if (otras.length > 0) mapa.set(email, otras);
    }
    return mapa;
  }, [usuarios, todasLasTiendas, tienda.concesionarioId]);

  async function enviarInvitaciones(emails: string[]) {
    setInvitando(true);
    const nuevosFallidos: string[] = [];
    await Promise.all(
      emails.map((email) =>
        enviarCorreoContrasena(tienda.concesionarioId, email).catch(() => {
          nuevosFallidos.push(email);
        }),
      ),
    );
    setInvitando(false);
    setFallidos(nuevosFallidos);
    return nuevosFallidos;
  }

  function agregarCorreo() {
    const email = nuevoCorreo.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL_RE.test(email)) {
      setError(`"${email}" no parece un correo válido.`);
      return;
    }
    if (usuarios.includes(email)) {
      setNuevoCorreo("");
      return;
    }
    if (vendedores.includes(email)) {
      setError(`${email} ya está como asesor de ventas en esta tienda. Quítalo de esa lista primero.`);
      return;
    }
    const comoVendedor = todasLasTiendas.find(
      (t) => t.concesionarioId !== tienda.concesionarioId && (t.vendedores ?? []).includes(email),
    );
    if (comoVendedor) {
      setError(
        `${email} es asesor de ventas en ${comoVendedor.nombre}. Cada persona tiene un solo perfil: acceso completo o asesor de ventas.`,
      );
      return;
    }
    setUsuarios([...usuarios, email]);
    setNuevoCorreo("");
    setError(null);
  }

  function quitarCorreo(email: string) {
    setUsuarios(usuarios.filter((u) => u !== email));
  }

  function agregarVendedor() {
    const email = nuevoVendedor.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL_RE.test(email)) {
      setError(`"${email}" no parece un correo válido.`);
      return;
    }
    if (usuarios.includes(email)) {
      setError(`${email} ya tiene acceso completo en esta tienda. Quítalo de esa lista primero.`);
      return;
    }
    const comoPersonal = todasLasTiendas.find(
      (t) => t.concesionarioId !== tienda.concesionarioId && t.usuarios.includes(email),
    );
    if (comoPersonal) {
      setError(
        `${email} ya tiene acceso completo en ${comoPersonal.nombre}. Cada persona tiene un solo perfil: acceso completo o asesor de ventas.`,
      );
      return;
    }
    if (!vendedores.includes(email)) setVendedores([...vendedores, email]);
    setNuevoVendedor("");
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setFallidos([]);

    let invitados: string[];
    let yaActivos: string[];
    try {
      const result = await adminUpdateConcesionarioCallable({
        concesionarioId: tienda.concesionarioId,
        nombre,
        usuarios,
        vendedores,
        rolloutDesde: rolloutDesde || null,
        prueba,
      });
      invitados = result.data.invitados;
      yaActivos = result.data.yaActivos;
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
      setSubmitting(false);
      return;
    }

    // The store record is already saved at this point — everything past
    // here is best-effort delivery of the invite email, not the save
    // itself, so a failure here must never be reported as "no se pudo
    // guardar" (it did) nor silently swallowed (the invite still needs to
    // reach that email somehow).
    if (invitados.length > 0) {
      const noEnviados = await enviarInvitaciones(invitados);
      if (noEnviados.length > 0) {
        setError(
          `La tienda se guardó, pero no se pudo enviar la invitación a: ${noEnviados.join(", ")}. Usa "Reintentar invitación" abajo.`,
        );
        setSubmitting(false);
        return;
      }
    }

    // Say plainly who got a mail and who didn't. Someone added to a second
    // store gets no email on purpose — without this line that silence
    // looks like the invite failed.
    const partes: string[] = [];
    if (invitados.length > 0) {
      partes.push(
        `Invitación enviada a ${invitados.join(", ")}`,
      );
    }
    if (yaActivos.length > 0) {
      partes.push(
        `${yaActivos.join(", ")} ya tenía contraseña, así que solo se le dio acceso a esta tienda (sin correo)`,
      );
    }
    onSaved(partes.join(" · ") || null);
  }

  const ocupado = submitting || invitando;

  return (
    <form className="adm-modal" onSubmit={handleSubmit}>
      <header className="adm-modal__cabeza">
        <h3>Editar tienda</h3>
        <p className="adm-field__ayuda">
          Kiosco en HubSpot: <span className="adm-mono">{tienda.kiosco}</span>
        </p>
      </header>

      <div className="adm-modal__cuerpo">
        <section className="adm-modal__seccion">
          <Field label="Nombre visible para la tienda" htmlFor="tienda-nombre">
            <input
              id="tienda-nombre"
              type="text"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
            />
          </Field>
        </section>

        <section className="adm-modal__seccion">
          <h4 className="adm-modal__titulo">Usuarios con acceso</h4>
          <p className="adm-field__ayuda">
            Cualquiera de estos correos puede entrar a esta tienda con su propia contraseña. Un
            correo puede tener acceso a más de una tienda. Si alguien olvidó su contraseña o no le
            llegó la invitación, usa “Reenviar correo”; si el correo sigue sin llegarle, usa
            “Copiar liga” y mándasela por WhatsApp.
          </p>
          {usuarios.length === 0 ? (
            <p className="adm-personas__vacio">Todavía nadie tiene acceso a esta tienda.</p>
          ) : (
            <ul className="adm-personas">
              {usuarios.map((email) => (
                <PersonaFila
                  key={email}
                  email={email}
                  avance={capacitacion[email.toLowerCase()]}
                  otras={otrasTiendas.get(email)}
                  esNuevo={!guardados.has(email)}
                  restablecer={restablecer[email]}
                  onRestablecer={() => enviarRestablecer(email)}
                  liga={ligas[email]}
                  onLiga={() => sacarLiga(email)}
                  onQuitar={() => quitarCorreo(email)}
                  bloqueado={ocupado}
                />
              ))}
            </ul>
          )}
          {otrasTiendas.size > 0 && (
            <ul className="adm-personas__notas">
              {[...otrasTiendas].map(([email, nombres]) => (
                <li key={email}>
                  <strong>{email}</strong> ya trabaja en {nombres.join(", ")}: al agregarlo aquí
                  solo se le suma esta tienda, no se le pide crear otra contraseña.
                </li>
              ))}
            </ul>
          )}
          <div className="adm-agregar">
            <input
              type="email"
              aria-label="Correo de la persona a agregar"
              placeholder="correo@ejemplo.com"
              value={nuevoCorreo}
              onChange={(e) => setNuevoCorreo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  agregarCorreo();
                }
              }}
            />
            <button type="button" className="adm-btn adm-btn--secundario" onClick={agregarCorreo}>
              Agregar
            </button>
          </div>
          <p className="adm-field__ayuda">
            Un correo nuevo recibe una liga por email para crear su contraseña en cuanto guardes.
          </p>
        </section>

        <section className="adm-modal__seccion">
          <h4 className="adm-modal__titulo">Asesores de ventas (solo consulta)</h4>
          <p className="adm-field__ayuda">
            Personal de la tienda que solo vende. Ven a los clientes aprobados de esta tienda, su
            monto aprobado y en qué etapa va cada uno, para darles seguimiento. No ven documentos, y
            no pueden subir nada ni validar códigos en caja. Cada persona tiene un solo perfil: quien
            ya tiene acceso completo en alguna tienda no puede ser asesor de ventas.
          </p>
          {vendedores.length > 0 && (
            <ul className="adm-personas">
              {vendedores.map((email) => (
                <PersonaFila
                  key={email}
                  email={email}
                  avance={capacitacion[email.toLowerCase()]}
                  esNuevo={!guardados.has(email)}
                  restablecer={restablecer[email]}
                  onRestablecer={() => enviarRestablecer(email)}
                  liga={ligas[email]}
                  onLiga={() => sacarLiga(email)}
                  onQuitar={() => setVendedores(vendedores.filter((v) => v !== email))}
                  bloqueado={ocupado}
                />
              ))}
            </ul>
          )}
          <div className="adm-agregar">
            <input
              type="email"
              aria-label="Correo del asesor a agregar"
              placeholder="asesor@ejemplo.com"
              value={nuevoVendedor}
              onChange={(e) => setNuevoVendedor(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  agregarVendedor();
                }
              }}
            />
            <button type="button" className="adm-btn adm-btn--secundario" onClick={agregarVendedor}>
              Agregar
            </button>
          </div>
        </section>

        <section className="adm-modal__seccion">
          <Field
            label="Arranque solo para esta tienda (opcional)"
            htmlFor="tienda-rollout"
            ayuda="Úsalo si esta tienda arrancó en otra fecha que el resto. Vacío = sigue la fecha general."
          >
            <input
              id="tienda-rollout"
              type="date"
              value={rolloutDesde}
              onChange={(e) => setRolloutDesde(e.target.value)}
              disabled={!esSuper}
            />
          </Field>
        </section>

        <section className="adm-modal__seccion">
          <label className={`adm-check${prueba ? " adm-check--on" : ""}`}>
            <input
              type="checkbox"
              checked={prueba}
              onChange={(e) => setPrueba(e.target.checked)}
              disabled={!esSuper}
            />
            Tienda de prueba
          </label>
          <p className="adm-field__ayuda">
            Para un kiosco de pruebas. Funciona igual que cualquier tienda, pero sus datos no cuentan en
            Métricas, Reporte de vales, Uso del portal, Documentos por tienda ni en los pendientes de
            Solicitudes e Inicio. Sus avisos de Slack salen marcados como PRUEBA.
            {!esSuper && " Solo un super admin puede cambiarlo."}
          </p>
        </section>

        {error && <Notice tono="error">{error}</Notice>}

        {fallidos.length > 0 && (
          <button
            type="button"
            className="adm-btn adm-btn--secundario"
            disabled={invitando}
            onClick={async () => {
              setError(null);
              const noEnviados = await enviarInvitaciones(fallidos);
              if (noEnviados.length > 0) {
                setError(
                  `Sigue sin poder enviarse a: ${noEnviados.join(", ")}. Intenta de nuevo en unos minutos.`,
                );
              } else {
                onSaved(`Invitación enviada a ${fallidos.join(", ")}`);
              }
            }}
          >
            {invitando ? "Reintentando..." : "Reintentar invitación"}
          </button>
        )}
      </div>

      <footer className="adm-modal__pie">
        <button
          type="button"
          className="adm-btn adm-btn--secundario"
          onClick={onCancel}
          disabled={ocupado}
        >
          Cancelar
        </button>
        <button type="submit" className="adm-btn adm-btn--primario" disabled={ocupado}>
          {invitando ? "Enviando invitaciones..." : submitting ? "Guardando..." : "Guardar"}
        </button>
      </footer>
    </form>
  );
}

/**
 * The date from which stores are actually asked for cotizaciones and
 * comprobantes. Deals approved before it are historical — visible, but
 * never counted as pending and never nagged about.
 *
 * Left unset (the default) every deal reads as historical, so no store is
 * chased for paperwork that doesn't exist. That is the safe state to sit
 * in while the rollout date is still undecided, which is why this card
 * says so plainly rather than looking like a missing setting.
 */
function RolloutCard({
  editable,
  fecha,
  onSaved,
  onError,
}: {
  /** Solo un super admin cambia la fecha de arranque; el operador la ve. */
  editable: boolean;
  fecha: string | null;
  onSaved: (f: string | null) => void;
  onError: (msg: string | null) => void;
}) {
  const [valor, setValor] = useState(fecha ?? "");
  const [guardando, setGuardando] = useState(false);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    setValor(fecha ?? "");
  }, [fecha]);

  async function guardar(nueva: string | null) {
    setGuardando(true);
    setOk(false);
    onError(null);
    try {
      await adminSetRolloutCallable({ fechaRollout: nueva });
      onSaved(nueva);
      setOk(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : "No se pudo guardar la fecha.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className={`rollout-card${fecha ? "" : " rollout-card--pendiente"}`}>
      <div className="rollout-card__texto">
        <strong>Fecha de arranque</strong>
        <p>
          {fecha ? (
            <>
              A las tiendas se les piden cotizaciones y comprobantes de los
              créditos aprobados <strong>desde el {fecha}</strong>. Los
              anteriores se ven en su tabla, pero marcados como "Anterior" y
              sin pedirles nada.
            </>
          ) : (
            <>
              Sin definir. Mientras no la pongas, ninguna tienda ve
              pendientes: todos sus créditos se tratan como anteriores a
              Paydesk. Defínela el día que arranques con ellas.
            </>
          )}
        </p>
      </div>
      {editable && (
      <div className="rollout-card__control">
        <input
          type="date"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          aria-label="Fecha de arranque"
        />
        <button
          type="button"
          className="upload-button"
          disabled={guardando || valor === (fecha ?? "")}
          onClick={() => guardar(valor || null)}
        >
          {guardando ? "Guardando..." : "Guardar"}
        </button>
        <button
          type="button"
          className="link-button"
          disabled={guardando}
          onClick={() => guardar(new Date().toISOString().slice(0, 10))}
        >
          Arrancar hoy
        </button>
        {fecha && (
          <button
            type="button"
            className="link-button link-button--muted"
            disabled={guardando}
            onClick={() => guardar(null)}
          >
            Quitar
          </button>
        )}
        {ok && <span className="form-success">Guardada.</span>}
      </div>
      )}
    </div>
  );
}
