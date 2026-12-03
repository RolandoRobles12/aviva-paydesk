import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { env } from "../config/env";
import { conBitacora } from "./bitacoraConfig";

/**
 * La única cuenta de Google desde la que Paydesk manda correos (invitaciones
 * y restablecer contraseña). La conecta un super admin en /admin/correo.
 *
 * Son dos documentos a propósito:
 * - `paydesk_config/correo`: lo que se puede enseñar (qué cuenta, quién la
 *   conectó, si está fallando). Sus cambios quedan en la bitácora.
 * - `paydesk_correo_token/remitente`: el permiso de Google, cifrado con
 *   AES-256-GCM. La llave sale del secreto del cliente de OAuth, que vive
 *   en Secret Manager: quien lea Firestore no puede usar el permiso. Si se
 *   cambia ese secreto, el permiso deja de leerse y hay que reconectar.
 */
export interface RemitenteCorreo {
  email: string;
  conectadoPor: string;
  conectadoEn: string;
  /** El último envío falló por el permiso: los correos salen por Firebase hasta reconectar. */
  error: string | null;
  errorEn: string | null;
  ultimoEnvio: string | null;
}

const configRef = () => getFirestore().collection("paydesk_config").doc("correo");
const tokenRef = () => getFirestore().collection("paydesk_correo_token").doc("remitente");

function llave(): Buffer {
  return Buffer.from(
    hkdfSync("sha256", env.googleOauthClientSecret, "paydesk-correo", "refresh-token", 32),
  );
}

export function cifrar(texto: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), datos].map((b) => b.toString("base64")).join(".");
}

export function descifrar(guardado: string, key: Buffer): string {
  const [iv, tag, datos] = guardado.split(".").map((p) => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(datos), d.final()]).toString("utf8");
}

export async function getRemitente(): Promise<RemitenteCorreo | null> {
  const snap = await configRef().get();
  if (!snap.exists) return null;
  const d = snap.data()!;
  if (typeof d.email !== "string" || !d.email) return null;
  return {
    email: d.email,
    conectadoPor: d.conectadoPor ?? "",
    conectadoEn: d.conectadoEn ?? "",
    error: d.error ?? null,
    errorEn: d.errorEn ?? null,
    ultimoEnvio: d.ultimoEnvio ?? null,
  };
}

/** El permiso de Google de la cuenta conectada, ya descifrado. */
export async function getRefreshToken(): Promise<string | null> {
  const snap = await tokenRef().get();
  const guardado = snap.get("token");
  return typeof guardado === "string" ? descifrar(guardado, llave()) : null;
}

/** Conecta una cuenta. Solo hay una: reemplaza la anterior. */
export async function guardarRemitente(email: string, refreshToken: string, por: string): Promise<void> {
  await tokenRef().set({ token: cifrar(refreshToken, llave()), guardadoEn: Timestamp.now() });
  await conBitacora(configRef(), por, (ref) =>
    ref.set({
      email,
      conectadoPor: por,
      conectadoEn: new Date().toISOString(),
      error: null,
      errorEn: null,
      ultimoEnvio: null,
      actualizadoPor: por,
      actualizadoEn: FieldValue.serverTimestamp(),
    }),
  );
}

export async function borrarRemitente(por: string): Promise<void> {
  await tokenRef().delete();
  await conBitacora(configRef(), por, (ref) => ref.delete());
}

export async function marcarEnvio(resultado: { ok: true } | { ok: false; error: string }): Promise<void> {
  const ahora = new Date().toISOString();
  await configRef().set(
    resultado.ok
      ? { ultimoEnvio: ahora, error: null, errorEn: null }
      : { error: resultado.error, errorEn: ahora },
    { merge: true },
  );
}
