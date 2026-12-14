import { Timestamp } from "firebase-admin/firestore";

/**
 * Lo que sale de Firestore, listo para mandar al navegador: cada Timestamp
 * se vuelve milisegundos (las funciones callable no saben serializarlos).
 */
export function aJson<T>(v: T): unknown {
  if (v instanceof Timestamp) return v.toMillis();
  if (Array.isArray(v)) return v.map(aJson);
  if (v && typeof v === "object" && !(v instanceof Buffer)) {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, aJson(x)]));
  }
  return v;
}
