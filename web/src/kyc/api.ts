import { FirebaseError } from "firebase/app";
import { httpsCallable } from "firebase/functions";
import { auth, encabezadoAppCheck, functions } from "../lib/firebase";
import { FUNCTIONS_BASE_URL } from "../lib/uploads";
import type { VistaFormulario } from "./tipos";

/** Una función callable de KYC por nombre (ver functions/src/index.ts). */
export async function llamar<TRes = unknown>(nombre: string, datos?: unknown): Promise<TRes> {
  const fn = httpsCallable<unknown, TRes>(functions, nombre, { timeout: 300_000 });
  return (await fn(datos)).data;
}

/** El mensaje en español que mandó la función, o uno genérico. */
export function mensajeError(err: unknown): string {
  if (err instanceof FirebaseError) {
    if (err.code === "functions/internal") return "Algo falló de nuestro lado. Intenta de nuevo en un momento.";
    if (err.code === "functions/unavailable" || err.code === "functions/deadline-exceeded") {
      return "No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.";
    }
    return err.message || "Ocurrió un error.";
  }
  return err instanceof Error ? err.message : "Ocurrió un error.";
}

/** Los `details` de un HttpsError (por ejemplo, la lista de lo que falta). */
export function detallesError(err: unknown): Record<string, unknown> | null {
  const d = (err as { details?: unknown })?.details;
  return d && typeof d === "object" ? (d as Record<string, unknown>) : null;
}

/** POST multipart a una función onRequest; con `conSesion`, con el token del admin. */
export async function postMultipart<T>(funcion: string, form: FormData, conSesion: boolean): Promise<T> {
  const headers: Record<string, string> = { ...(await encabezadoAppCheck()) };
  if (conSesion) {
    const token = await auth.currentUser?.getIdToken();
    if (!token) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${FUNCTIONS_BASE_URL}/${funcion}`, { method: "POST", headers, body: form });
  const crudo = await res.text();
  let datos: (T & { error?: string }) | null = null;
  try {
    datos = JSON.parse(crudo);
  } catch {
    datos = null;
  }
  if (!res.ok || !datos) {
    throw new Error(datos?.error ?? `El servidor respondió ${res.status} sin un mensaje legible.`);
  }
  return datos;
}

/** El concesionario sube un documento (uno o varios archivos que el servidor une). */
export async function subirDocumentoKyc(token: string, slotId: string, archivos: File[]): Promise<VistaFormulario> {
  const form = new FormData();
  form.append("token", token);
  form.append("slotId", slotId);
  for (const a of archivos) form.append("file", a);
  return (await postMultipart<{ vista: VistaFormulario }>("kycSubirDocumento", form, false)).vista;
}

/** Un admin sube un documento en nombre del concesionario. */
export async function subirDocumentoKycAdmin(expedienteId: string, slotId: string, archivos: File[]): Promise<void> {
  const form = new FormData();
  form.append("expedienteId", expedienteId);
  form.append("slotId", slotId);
  for (const a of archivos) form.append("file", a);
  await postMultipart("adminKycSubirDocumento", form, true);
}
