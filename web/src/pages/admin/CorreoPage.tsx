import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  adminConectarCorreoCallable,
  adminDesconectarCorreoCallable,
  adminGetCorreoCallable,
  adminProbarCorreoCallable,
  auth,
  type RemitenteCorreo,
} from "../../lib/firebase";
import { Card, Cargando, Detalles, MensajeInline, Notice, PageHeader } from "../../components/admin/ui";

const LLAVE_ESTADO = "paydesk_oauth_correo";

interface Datos {
  remitente: RemitenteCorreo | null;
  clientId: string | null;
  scopes: string[];
}

function redirectUri(): string {
  return `${window.location.origin}/admin/correo`;
}

function fecha(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function guardarEstado(valor: string | null) {
  try {
    if (valor) sessionStorage.setItem(LLAVE_ESTADO, valor);
    else sessionStorage.removeItem(LLAVE_ESTADO);
  } catch {
    // Sin sessionStorage la conexión no se puede comprobar; se avisa al regresar.
  }
}

function leerEstado(): string | null {
  try {
    return sessionStorage.getItem(LLAVE_ESTADO);
  } catch {
    return null;
  }
}

/**
 * La cuenta de Google desde la que salen las invitaciones y los correos
 * para restablecer contraseña. Solo puede haber una.
 *
 * Conectar lleva a Google (permiso de mandar correo, nada más) y Google
 * regresa a esta misma pantalla con un código, que el servidor cambia por
 * un permiso permanente y guarda cifrado. `state` comprueba que el regreso
 * viene de un "Conectar" que se pulsó aquí.
 */
export function CorreoPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conectando, setConectando] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [probando, setProbando] = useState(false);
  const [prueba, setPrueba] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [desconectando, setDesconectando] = useState(false);
  const canjeado = useRef(false);

  async function cargar() {
    try {
      setDatos((await adminGetCorreoCallable()).data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar.");
    }
  }

  // El regreso de Google: ?code=…&state=… (o ?error=… si se canceló).
  useEffect(() => {
    const code = params.get("code");
    const state = params.get("state");
    const errorGoogle = params.get("error");
    if (!code && !errorGoogle) {
      void cargar();
      return;
    }
    if (canjeado.current) return;
    canjeado.current = true;
    const esperado = leerEstado();
    guardarEstado(null);
    navigate("/admin/correo", { replace: true });

    if (errorGoogle) {
      setAviso({
        ok: false,
        texto:
          errorGoogle === "access_denied"
            ? "Se canceló en Google: no se conectó ninguna cuenta."
            : `Google respondió: ${errorGoogle}`,
      });
      void cargar();
      return;
    }
    if (!state || state !== esperado) {
      setAviso({ ok: false, texto: "No se pudo comprobar el regreso de Google. Vuelve a pulsar “Conectar”." });
      void cargar();
      return;
    }
    setConectando(true);
    adminConectarCorreoCallable({ code: code!, redirectUri: redirectUri() })
      .then(({ data }) =>
        setAviso({ ok: true, texto: `Listo: los correos de Paydesk ahora salen de ${data.email}.` }),
      )
      .catch((err) =>
        setAviso({ ok: false, texto: err instanceof Error ? err.message : "No se pudo conectar la cuenta." }),
      )
      .finally(() => {
        setConectando(false);
        void cargar();
      });
    // Solo al llegar a la pantalla.
  }, []);

  function conectar() {
    if (!datos?.clientId) return;
    const state = crypto.randomUUID();
    guardarEstado(state);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: datos.clientId,
      redirect_uri: redirectUri(),
      response_type: "code",
      scope: datos.scopes.join(" "),
      // Permiso permanente, y que Google lo vuelva a dar aunque ya se haya
      // conectado esta cuenta antes.
      access_type: "offline",
      prompt: "consent select_account",
      state,
      ...(auth.currentUser?.email ? { login_hint: auth.currentUser.email } : {}),
    }).toString();
    window.location.assign(url.toString());
  }

  async function probar() {
    setProbando(true);
    setPrueba(null);
    try {
      setPrueba((await adminProbarCorreoCallable()).data);
      await cargar();
    } catch (err) {
      setPrueba({ ok: false, mensaje: err instanceof Error ? err.message : "No se pudo probar." });
    } finally {
      setProbando(false);
    }
  }

  async function desconectar() {
    if (!window.confirm("¿Desconectar la cuenta? Los correos volverán a salir de Firebase, con ligas de 1 hora.")) {
      return;
    }
    setDesconectando(true);
    try {
      await adminDesconectarCorreoCallable();
      setAviso({ ok: true, texto: "Cuenta desconectada. Los correos salen de Firebase otra vez." });
      setPrueba(null);
      await cargar();
    } catch (err) {
      setAviso({ ok: false, texto: err instanceof Error ? err.message : "No se pudo desconectar." });
    } finally {
      setDesconectando(false);
    }
  }

  const r = datos?.remitente ?? null;

  return (
    <section>
      <PageHeader
        titulo="Correo de Paydesk"
        descripcion="La cuenta de Google desde la que salen las invitaciones a las tiendas y los correos para restablecer contraseña. Solo puede haber una."
      />
      {error && <Notice tono="error">{error}</Notice>}
      {aviso && <Notice tono={aviso.ok ? "ok" : "error"}>{aviso.texto}</Notice>}
      {(conectando || (!datos && !error)) && <Cargando texto={conectando ? "Conectando la cuenta..." : "Cargando..."} />}

      {datos && !conectando && (
        <>
          {!datos.clientId ? (
            <Notice tono="warn">
              <p>
                Falta configurar el cliente de OAuth de Google (<code>GOOGLE_OAUTH_CLIENT_ID</code> y{" "}
                <code>GOOGLE_OAUTH_CLIENT_SECRET</code> en las funciones). Mientras tanto los correos salen de
                Firebase.
              </p>
            </Notice>
          ) : r ? (
            <Card
              titulo={`Conectada: ${r.email}`}
              descripcion={`La conectó ${r.conectadoPor} el ${fecha(r.conectadoEn)} · Último correo enviado: ${fecha(r.ultimoEnvio)}`}
              pie={
                <div className="adm-fila__acciones">
                  <button type="button" className="adm-btn adm-btn--secundario" onClick={probar} disabled={probando}>
                    {probando ? "Enviando..." : "Enviarme un correo de prueba"}
                  </button>
                  <button type="button" className="adm-btn adm-btn--secundario" onClick={conectar}>
                    Cambiar de cuenta
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn--peligro"
                    onClick={desconectar}
                    disabled={desconectando}
                  >
                    {desconectando ? "Desconectando..." : "Desconectar"}
                  </button>
                  {prueba && <MensajeInline ok={prueba.ok}>{prueba.mensaje}</MensajeInline>}
                </div>
              }
            >
              {r.error ? (
                <Notice tono="error">
                  <p>
                    <strong>Los correos no están saliendo de esta cuenta</strong> (desde el {fecha(r.errorEn)}). {r.error}{" "}
                    Mientras tanto salen de Firebase. Vuelve a conectarla con “Cambiar de cuenta”.
                  </p>
                </Notice>
              ) : (
                <Notice tono="ok">
                  <p>
                    Las invitaciones y los correos para restablecer contraseña salen de esta cuenta, con una liga
                    de Paydesk que dura 24 horas.
                  </p>
                </Notice>
              )}
            </Card>
          ) : (
            <Card
              titulo="Ninguna cuenta conectada"
              descripcion="Hoy los correos salen de Firebase (noreply@…firebaseapp.com): su liga vence en 1 hora y a algunas tiendas no les llega."
              pie={
                <button type="button" className="adm-btn adm-btn--primario" onClick={conectar}>
                  Conectar cuenta de Google
                </button>
              }
            >
              <p className="adm-field__ayuda">
                Al conectar, Google te pide permiso para que Paydesk mande correos desde tu cuenta. Paydesk no puede
                leer tu buzón. Los correos que mande aparecen en tus “Enviados”, y si una tienda contesta, la respuesta
                te llega a ti.
              </p>
            </Card>
          )}

          <Card
            titulo="Configuración en Google Cloud"
            descripcion="En el cliente de OAuth (APIs y servicios → Credenciales), esta dirección tiene que estar en “URIs de redireccionamiento autorizados”, exactamente así. Si Paydesk se abre desde otra dirección, agrega también la de esa."
          >
            <p className="adm-mono" style={{ wordBreak: "break-all" }}>
              {redirectUri()}
            </p>
          </Card>

          <Detalles resumen="Qué correos manda Paydesk">
            <ul>
              <li>La invitación, al agregar un correo nuevo a una tienda.</li>
              <li>“Reenviar correo” desde Editar tienda.</li>
              <li>“¿Olvidaste tu contraseña?” desde la pantalla de entrar.</li>
            </ul>
            <p>
              Si la cuenta se desconecta o Google deja de aceptar su permiso, los correos vuelven a salir de Firebase
              solos y llega un aviso a Slack.
            </p>
          </Detalles>
        </>
      )}
    </section>
  );
}
