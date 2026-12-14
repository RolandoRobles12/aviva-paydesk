import * as crypto from "crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { configRef, db, Timestamp } from "../lib/db";
import { COL, CONFIG } from "../config";
import { EDITABLE_POR_CONCESIONARIO, type Expediente } from "./types";

export const expedientes = () => db.collection(COL.expedientes);

export const nuevoToken = () => crypto.randomBytes(32).toString("hex");
const TOKEN = /^[0-9a-f]{64}$/;

export async function diasVigenciaLink(): Promise<number> {
  const snap = await configRef(CONFIG.general).get();
  const d = Number(snap.exists ? snap.data()?.diasVigenciaLink : NaN);
  return Number.isFinite(d) && d > 0 ? d : 30;
}

export async function venceEnDias(dias?: number): Promise<Timestamp> {
  const d = dias ?? (await diasVigenciaLink());
  return Timestamp.fromMillis(Date.now() + d * 24 * 3600 * 1000);
}

/**
 * The expediente a store link opens. The token goes in the callable's body, never in a
 * URL the server logs. An expired link or a cancelled expediente answers like an
 * unknown one, so a token cannot be probed.
 */
export async function porToken(token: unknown): Promise<{ id: string; exp: Expediente }> {
  if (typeof token !== "string" || !TOKEN.test(token))
    throw new HttpsError("invalid-argument", "El enlace no es válido.");
  const snap = await expedientes().where("formToken", "==", token).limit(1).get();
  const doc = snap.docs[0];
  if (!doc)
    throw new HttpsError(
      "not-found",
      "El enlace no es válido o ya venció. Pide uno nuevo a tu contacto de Aviva.",
    );
  const exp = doc.data() as Expediente;
  if (exp.estado === "cancelado" || exp.tokenVenceEl.toMillis() < Date.now()) {
    throw new HttpsError(
      "not-found",
      "El enlace no es válido o ya venció. Pide uno nuevo a tu contacto de Aviva.",
    );
  }
  return { id: doc.id, exp };
}

/**
 * Whether the store can upload. A signed expediente reopens only the documents the
 * daily expiry check asked to renew (actualizacion.slots).
 */
export function editable(exp: Expediente, slotId?: string): boolean {
  if (EDITABLE_POR_CONCESIONARIO.includes(exp.estado)) return true;
  return !!slotId && exp.estado === "firmado" && !!exp.actualizacion?.slots?.includes(slotId);
}

export async function porId(id: unknown): Promise<{ id: string; exp: Expediente }> {
  if (typeof id !== "string" || !id) throw new HttpsError("invalid-argument", "Falta el expediente.");
  const snap = await expedientes().doc(id).get();
  if (!snap.exists) throw new HttpsError("not-found", "No existe ese expediente.");
  return { id, exp: snap.data() as Expediente };
}

export const nombreTienda = (exp: Pick<Expediente, "numeroTienda" | "nombreTienda">) =>
  `${exp.numeroTienda} ${exp.nombreTienda}`.trim();
