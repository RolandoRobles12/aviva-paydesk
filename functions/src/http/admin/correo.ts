import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { assertSuperAdmin } from "../../auth/adminGuard";
import { env } from "../../config/env";
import {
  borrarRemitente,
  getRefreshToken,
  getRemitente,
  guardarRemitente,
} from "../../firestore/correoRepository";
import { canjearCodigo, explicarErrorGoogle, revocar, SCOPES } from "../../correo/google";
import { enviarCorreo } from "../../correo/enviar";
import { correoPrueba } from "../../correo/plantillas";

const SECRETOS = ["GOOGLE_OAUTH_CLIENT_SECRET"];

function clientId(): string | null {
  try {
    return env.googleOauthClientId;
  } catch {
    return null;
  }
}

/**
 * /admin/correo: qué cuenta de Google manda los correos de Paydesk. El ID
 * del cliente de OAuth sale de aquí (no es secreto) para que el panel arme
 * la liga de Google sin otra variable en el frontend.
 */
export const adminGetCorreo = onCall({ region: "us-central1" }, async (request) => {
  assertSuperAdmin(request);
  return { remitente: await getRemitente(), clientId: clientId(), scopes: SCOPES };
});

/**
 * Conecta la cuenta: cambia el código que regresó Google por un permiso
 * permanente y lo guarda cifrado. Solo hay una cuenta; la anterior se
 * desconecta (y se le quita el permiso en Google).
 */
export const adminConectarCorreo = onCall<{ code?: string; redirectUri?: string }>(
  { region: "us-central1", secrets: SECRETOS },
  async (request) => {
    const admin = assertSuperAdmin(request);
    const code = request.data?.code;
    const redirectUri = request.data?.redirectUri;
    if (typeof code !== "string" || !code || typeof redirectUri !== "string" || !redirectUri) {
      throw new HttpsError("invalid-argument", "Falta el código de Google.");
    }
    const por = admin.email ?? admin.uid;
    let conectado;
    try {
      conectado = await canjearCodigo(code, redirectUri);
    } catch (err) {
      logger.warn("adminConectarCorreo: Google no aceptó el código", err);
      throw new HttpsError("failed-precondition", explicarErrorGoogle(err));
    }
    const anterior = await getRefreshToken().catch(() => null);
    await guardarRemitente(conectado.email, conectado.refreshToken, por);
    if (anterior && anterior !== conectado.refreshToken) await revocar(anterior);
    logger.info(`adminConectarCorreo: ${conectado.email} conectada por ${por}`);
    return { email: conectado.email };
  },
);

export const adminDesconectarCorreo = onCall(
  { region: "us-central1", secrets: SECRETOS },
  async (request) => {
    const admin = assertSuperAdmin(request);
    const por = admin.email ?? admin.uid;
    const refresh = await getRefreshToken().catch(() => null);
    await borrarRemitente(por);
    if (refresh) await revocar(refresh);
    logger.info(`adminDesconectarCorreo: desconectada por ${por}`);
    return { ok: true as const };
  },
);

/** Manda una prueba al correo de quien la pide, con el error real si falla. */
export const adminProbarCorreo = onCall(
  { region: "us-central1", secrets: [...SECRETOS, "SLACK_BOT_TOKEN"] },
  async (request) => {
    const admin = assertSuperAdmin(request);
    if (!admin.email) throw new HttpsError("failed-precondition", "Tu cuenta no tiene correo.");
    const r = await enviarCorreo(admin.email, correoPrueba(admin.email), { forzar: true });
    return r.ok
      ? { ok: true as const, mensaje: `Te mandamos un correo de prueba a ${admin.email}.` }
      : { ok: false as const, mensaje: r.mensaje };
  },
);
