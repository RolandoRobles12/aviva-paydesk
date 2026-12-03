import { env } from "../config/env";

/**
 * Lo mínimo de Google para mandar correo desde la cuenta conectada en
 * /admin/correo: cambiar el código de autorización por un permiso
 * permanente (refresh token), renovar el permiso de corto plazo y mandar
 * con la API de Gmail. Sin dependencias: son tres llamadas HTTP.
 *
 * El permiso que se pide es `gmail.send`: mandar correo, nada más. Paydesk
 * no puede leer el buzón.
 */
export const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"];

export class GoogleError extends Error {
  constructor(
    public readonly codigo: string,
    mensaje?: string,
  ) {
    super(mensaje ?? `Google respondió: ${codigo}`);
  }
}

async function token(params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.googleOauthClientId,
      client_secret: env.googleOauthClientSecret,
      ...params,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new GoogleError(String(data.error ?? `http_${res.status}`), String(data.error_description ?? ""));
  }
  return data;
}

/** El correo que viene en el id_token. Llega directo de Google por TLS, así que no hace falta verificar la firma. */
function correoDelIdToken(idToken: unknown): { email: string; verificado: boolean } | null {
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    if (typeof payload.email !== "string") return null;
    return { email: payload.email.toLowerCase(), verificado: payload.email_verified === true };
  } catch {
    return null;
  }
}

export async function canjearCodigo(
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string; email: string }> {
  const data = await token({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  const scopes = String(data.scope ?? "").split(" ");
  if (!scopes.includes("https://www.googleapis.com/auth/gmail.send")) {
    throw new GoogleError("sin_permiso_envio", "No se dio permiso para mandar correo.");
  }
  if (typeof data.refresh_token !== "string") {
    throw new GoogleError("sin_refresh_token", "Google no dio un permiso permanente.");
  }
  const correo = correoDelIdToken(data.id_token);
  if (!correo?.verificado) throw new GoogleError("sin_correo", "Google no dijo de qué cuenta es.");
  return { refreshToken: data.refresh_token, email: correo.email };
}

export async function accessToken(refreshToken: string): Promise<string> {
  const data = await token({ refresh_token: refreshToken, grant_type: "refresh_token" });
  if (typeof data.access_token !== "string") throw new GoogleError("sin_access_token");
  return data.access_token;
}

/** Quita el permiso en Google. Si ya no servía, no importa. */
export async function revocar(refreshToken: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

export async function enviarGmail(access: string, mimeCrudo: string): Promise<void> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(mimeCrudo, "utf8").toString("base64url") }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      error?: { status?: string; message?: string; errors?: { reason?: string }[] };
    };
    const razon = data.error?.errors?.[0]?.reason ?? data.error?.status ?? `http_${res.status}`;
    throw new GoogleError(razon, data.error?.message);
  }
}

/** Errores de Google en algo que un administrador pueda corregir. */
export function explicarErrorGoogle(err: unknown): string {
  const codigo = err instanceof GoogleError ? err.codigo : "";
  switch (codigo) {
    case "invalid_grant":
      return "Google ya no acepta el permiso de la cuenta conectada (se quitó el acceso, cambió la contraseña o venció). Vuelve a conectarla en Correo de Paydesk.";
    case "invalid_client":
    case "unauthorized_client":
      return "El cliente de OAuth de Google está mal configurado (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).";
    case "redirect_uri_mismatch":
      return "La dirección de regreso no está registrada en el cliente de OAuth de Google. Agrégala en Google Cloud.";
    case "sin_permiso_envio":
      return "No se marcó el permiso para mandar correo. Vuelve a conectar y acepta todos los permisos.";
    case "sin_refresh_token":
      return "Google no dio un permiso permanente. Quita el acceso de Paydesk en myaccount.google.com/permissions y vuelve a conectar.";
    case "accessNotConfigured":
    case "SERVICE_DISABLED":
      return "La API de Gmail no está activada en el proyecto de Google Cloud.";
    case "dailyLimitExceeded":
    case "userRateLimitExceeded":
    case "rateLimitExceeded":
      return "Gmail llegó a su límite de envíos por hoy. Intenta más tarde.";
    case "invalidArgument":
      return "Gmail rechazó el correo: revisa que la dirección del destinatario exista.";
    default:
      if (err instanceof Error && err.message.includes("GOOGLE_OAUTH")) {
        return "Falta configurar el cliente de OAuth de Google (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET).";
      }
      return "No se pudo mandar el correo con Gmail.";
  }
}
