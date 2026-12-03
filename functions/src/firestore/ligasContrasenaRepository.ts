import { createHash, randomBytes } from "crypto";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

/**
 * Ligas para crear o restablecer la contraseña de alguien de una tienda,
 * hechas por Paydesk y no por Firebase, para que duren 24 horas.
 *
 * Las de Firebase (`generatePasswordResetLink`, y las que trae su correo)
 * vencen en una hora y no hay forma de cambiarlo. Eso no alcanza para la
 * liga que un admin copia y manda por WhatsApp: muchas veces la persona la
 * abre hasta el día siguiente. Esta liga lleva un token propio y la
 * contraseña la guarda el servidor (`crearContrasenaConLiga`).
 *
 * Reglas: sirve una sola vez, vence en `HORAS_LIGA` horas, y generar una
 * nueva para la misma cuenta invalida las anteriores (la que vale es la
 * última que mandó Aviva). En Firestore solo se guarda el hash del token:
 * quien lea la colección no puede armar una liga válida.
 */
const COLLECTION = "paydesk_ligas_contrasena";

export const HORAS_LIGA = 24;

export interface LigaContrasena {
  uid: string;
  email: string;
  creadaPor: string;
  creadaEn: Timestamp;
  expira: Timestamp;
  usadaEn: Timestamp | null;
  reemplazadaEn: Timestamp | null;
}

export type EstadoLiga = "valida" | "vencida" | "usada" | "reemplazada";

/** La decisión, sin Firestore, para poder probarla. */
export function estadoLiga(
  liga: Pick<LigaContrasena, "expira" | "usadaEn" | "reemplazadaEn">,
  ahoraMs: number,
): EstadoLiga {
  if (liga.usadaEn) return "usada";
  if (liga.reemplazadaEn) return "reemplazada";
  if (liga.expira.toMillis() <= ahoraMs) return "vencida";
  return "valida";
}

export const MENSAJE_LIGA: Record<Exclude<EstadoLiga, "valida"> | "no-existe", string> = {
  "no-existe": "Esta liga no es válida. Pide a Aviva que te mande una nueva.",
  vencida: `Esta liga ya venció (duran ${HORAS_LIGA} horas). Pide a Aviva que te mande una nueva.`,
  usada:
    "Esta liga ya se usó para guardar una contraseña. Entra con ella, o usa \"¿Olvidaste tu contraseña?\" en la pantalla de entrar.",
  reemplazada: "Aviva te mandó una liga más nueva: usa la última que recibiste.",
};

/** 256 bits en base64url: imposible de adivinar. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function tokenConFormato(token: string): boolean {
  return TOKEN_RE.test(token);
}

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function coleccion() {
  return getFirestore().collection(COLLECTION);
}

/** Crea una liga nueva para la cuenta y deja sin efecto las anteriores. Devuelve el token. */
export async function crearLigaContrasena(params: {
  uid: string;
  email: string;
  creadaPor: string;
}): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const ahora = Timestamp.now();
  const anteriores = await coleccion().where("uid", "==", params.uid).get();
  const batch = getFirestore().batch();
  for (const d of anteriores.docs) {
    const l = d.data() as LigaContrasena;
    if (estadoLiga(l, ahora.toMillis()) === "valida") batch.update(d.ref, { reemplazadaEn: ahora });
  }
  const liga: LigaContrasena = {
    ...params,
    creadaEn: ahora,
    expira: Timestamp.fromMillis(ahora.toMillis() + HORAS_LIGA * 3_600_000),
    usadaEn: null,
    reemplazadaEn: null,
  };
  batch.set(coleccion().doc(hash(token)), liga);
  await batch.commit();
  return token;
}

export async function getLigaContrasena(token: string): Promise<LigaContrasena | null> {
  const snap = await coleccion().doc(hash(token)).get();
  return snap.exists ? (snap.data() as LigaContrasena) : null;
}

/**
 * Aparta la liga para guardar la contraseña: la marca como usada en una
 * transacción, así dos envíos al mismo tiempo no la usan dos veces.
 * Devuelve la liga si estaba válida, o por qué no.
 */
export async function tomarLigaContrasena(
  token: string,
): Promise<{ ok: true; liga: LigaContrasena } | { ok: false; estado: Exclude<EstadoLiga, "valida"> | "no-existe" }> {
  const db = getFirestore();
  const ref = coleccion().doc(hash(token));
  return db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) return { ok: false as const, estado: "no-existe" as const };
    const liga = snap.data() as LigaContrasena;
    const estado = estadoLiga(liga, Date.now());
    if (estado !== "valida") return { ok: false as const, estado };
    t.update(ref, { usadaEn: Timestamp.now() });
    return { ok: true as const, liga };
  });
}

/** Si guardar la contraseña falló, la liga vuelve a servir. */
export async function liberarLigaContrasena(token: string): Promise<void> {
  await coleccion().doc(hash(token)).update({ usadaEn: null });
}
