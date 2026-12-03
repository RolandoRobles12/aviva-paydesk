import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { getAuth } from "firebase-admin/auth";
import { exigirAppCheck } from "../auth/appCheck";
import { limitar } from "../auth/rateLimit";
import { getRemitente } from "../firestore/correoRepository";
import { enviarCorreoContrasena } from "../correo/enviar";
import { yaTieneContrasena } from "../concesionario/userSync";
import {
  MENSAJE_LIGA,
  estadoLiga,
  getLigaContrasena,
  liberarLigaContrasena,
  tokenConFormato,
  tomarLigaContrasena,
} from "../firestore/ligasContrasenaRepository";

const MIN_CONTRASENA = 6;

function token(data: { liga?: unknown } | undefined): string {
  const t = typeof data?.liga === "string" ? data.liga.trim() : "";
  if (!tokenConFormato(t)) throw new HttpsError("not-found", MENSAJE_LIGA["no-existe"]);
  return t;
}

/**
 * Lo que /restablecer necesita para pintar el formulario de una liga de
 * Paydesk (ver firestore/ligasContrasenaRepository.ts): a qué correo es.
 *
 * Sin sesión, como `getVale`: lo protege el token (256 bits, no se puede
 * adivinar ni enumerar) y App Check. El correo solo se le enseña a quien
 * ya tiene la liga, que es a quien se la mandó Aviva.
 */
export const verLigaContrasena = onCall<{ liga?: string }>(
  { region: "us-central1" },
  async (request) => {
    exigirAppCheck(request);
    const liga = await getLigaContrasena(token(request.data));
    if (!liga) throw new HttpsError("not-found", MENSAJE_LIGA["no-existe"]);
    const estado = estadoLiga(liga, Date.now());
    if (estado !== "valida") throw new HttpsError("failed-precondition", MENSAJE_LIGA[estado]);
    return { email: liga.email, expira: liga.expira.toDate().toISOString() };
  },
);

/**
 * Guarda la contraseña con una liga de Paydesk. La liga se aparta primero
 * (queda usada) y, si Firebase no acepta la contraseña, vuelve a servir.
 * Igual que al restablecer por correo, las sesiones abiertas de la cuenta
 * se cierran.
 */
export const crearContrasenaConLiga = onCall<{ liga?: string; password?: string }>(
  { region: "us-central1" },
  async (request) => {
    exigirAppCheck(request);
    const t = token(request.data);
    const password = typeof request.data?.password === "string" ? request.data.password : "";
    if (password.length < MIN_CONTRASENA || password.length > 4096) {
      throw new HttpsError(
        "invalid-argument",
        `La contraseña debe tener al menos ${MIN_CONTRASENA} caracteres.`,
      );
    }

    const tomada = await tomarLigaContrasena(t);
    if (!tomada.ok) {
      throw new HttpsError(
        tomada.estado === "no-existe" ? "not-found" : "failed-precondition",
        MENSAJE_LIGA[tomada.estado],
      );
    }

    const auth = getAuth();
    try {
      await auth.updateUser(tomada.liga.uid, { password });
      await auth.revokeRefreshTokens(tomada.liga.uid);
    } catch (err) {
      await liberarLigaContrasena(t);
      const codigo = (err as { code?: string }).code;
      logger.warn(`crearContrasenaConLiga: no se guardó la de ${tomada.liga.email}`, err);
      if (codigo === "auth/user-not-found") {
        throw new HttpsError(
          "not-found",
          "Esta cuenta ya no existe en Paydesk. Pide a Aviva que te mande una liga nueva.",
        );
      }
      if (codigo === "auth/invalid-password") {
        throw new HttpsError("invalid-argument", "Esa contraseña no es válida. Prueba con otra.");
      }
      throw new HttpsError("internal", "No se pudo guardar la contraseña. Intenta de nuevo.");
    }

    logger.info(`crearContrasenaConLiga: ${tomada.liga.email} guardó su contraseña`);
    return { ok: true as const, email: tomada.liga.email };
  },
);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * "¿Olvidaste tu contraseña?" en la pantalla de entrar.
 *
 * Con una cuenta de Google conectada en /admin/correo, manda desde ahí una
 * liga de Paydesk de 24 horas y responde `via: "paydesk"`. Sin cuenta
 * conectada (o con su permiso roto) responde `via: "firebase"` y la
 * pantalla manda el correo de Firebase, como antes.
 *
 * La respuesta es la misma exista o no la cuenta: si no, esto serviría
 * para averiguar qué correos tienen acceso. Solo se manda a cuentas con
 * acceso a alguna tienda (los admins entran con Google, sin contraseña).
 * Límite por correo, para que nadie le llene el buzón a otra persona.
 */
export const pedirLigaContrasena = onCall<{ email?: string }>(
  { region: "us-central1", secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN"] },
  async (request) => {
    exigirAppCheck(request);
    const email = typeof request.data?.email === "string" ? request.data.email.trim().toLowerCase() : "";
    if (!EMAIL_RE.test(email) || email.length > 254) {
      throw new HttpsError("invalid-argument", "Escribe un correo válido.");
    }

    const remitente = await getRemitente();
    if (!remitente || remitente.error) return { via: "firebase" as const };

    await limitar("recuperar_contrasena", email, { max: 5, ventanaSeg: 3600 });

    let user;
    try {
      user = await getAuth().getUserByEmail(email);
    } catch (err) {
      if ((err as { code?: string }).code === "auth/user-not-found") return { via: "paydesk" as const };
      throw err;
    }
    const lleno = (v: unknown) => Array.isArray(v) && v.length > 0;
    const claims = user.customClaims ?? {};
    if (!lleno(claims.concesionarioIds) && !lleno(claims.vendedorIds)) return { via: "paydesk" as const };

    const r = await enviarCorreoContrasena({
      uid: user.uid,
      email,
      tieneContrasena: yaTieneContrasena(user),
      creadaPor: "la persona (¿Olvidaste tu contraseña?)",
    });
    // Si falla, la respuesta no cambia (diría que la cuenta existe); queda
    // en los logs y, si es el permiso, en Slack.
    if (!r.ok) logger.warn(`pedirLigaContrasena: no salió a ${email}: ${r.mensaje}`);
    return { via: "paydesk" as const };
  },
);
