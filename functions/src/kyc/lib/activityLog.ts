import { db, FieldValue } from "./db";
import { COL } from "../config";

export type Actor =
  | { tipo: "usuario"; uid: string; email: string; nombre?: string }
  | { tipo: "concesionario" }
  | { tipo: "sistema" };

export const SISTEMA: Actor = { tipo: "sistema" };
export const CONCESIONARIO: Actor = { tipo: "concesionario" };

/**
 * Bitácora: every action that matters (who, what, when, and why it failed). It is
 * the audit trail of each expediente, so it is append-only (no client writes).
 */
export async function logActivity(entry: {
  expedienteId: string | null;
  tipo: string;
  mensaje: string;
  nivel?: "info" | "exito" | "aviso" | "error";
  actor: Actor;
  datos?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.collection(COL.bitacora).add({
      expedienteId: entry.expedienteId,
      tipo: entry.tipo,
      mensaje: entry.mensaje,
      nivel: entry.nivel ?? "info",
      actor: entry.actor,
      datos: entry.datos ?? null,
      el: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    // The log must never break the action it records.
    console.error("[bitacora] no se pudo registrar", entry.tipo, err);
  }
}
