import { logger } from "firebase-functions/v2";
import { env } from "../config/env";
import { getHubspotClient } from "../hubspot/client";
import type { HiloHs, MensajeHs } from "./tipos";

/**
 * La API de Conversaciones de HubSpot (v3), con el token del private app de
 * Paydesk. Necesita los permisos conversations.read y conversations.write (y
 * crm.objects.contacts.read/write para el nombre del contacto y la plantilla, y
 * files para mandar fotos y documentos).
 *
 * Como el bot de redirección: solo las lecturas (GET) se reintentan ante un 5xx
 * o un corte de red; un POST repetido podría mandarle dos veces el mensaje a la
 * tienda. Un 429 sí se reintenta siempre: HubSpot no procesó la solicitud.
 */
const BASE = "/conversations/v3/conversations";

export class ErrorHubspot extends Error {
  constructor(
    readonly status: number,
    mensaje: string,
  ) {
    super(mensaje);
  }
}

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function hs<T>(metodo: string, path: string, opts: { qs?: Record<string, unknown>; body?: unknown } = {}): Promise<T> {
  const idempotente = metodo === "GET";
  for (let intento = 0; ; intento++) {
    let r: Awaited<ReturnType<ReturnType<typeof getHubspotClient>["apiRequest"]>>;
    try {
      r = await getHubspotClient().apiRequest({ method: metodo, path, qs: opts.qs, body: opts.body });
    } catch (err) {
      if (!idempotente || intento >= 3) throw err;
      await dormir(1000 * 2 ** intento);
      continue;
    }
    const reintentable = r.status === 429 || (idempotente && r.status >= 500);
    if (reintentable && intento < 3) {
      const espera = Number(r.headers.get("retry-after"));
      await dormir(Number.isFinite(espera) && espera > 0 ? espera * 1000 : 1000 * 2 ** intento);
      continue;
    }
    const texto = await r.text();
    let datos: unknown = null;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      datos = null;
    }
    if (r.status < 200 || r.status >= 300) {
      const msg = (datos as { message?: string } | null)?.message ?? texto.slice(0, 300);
      throw new ErrorHubspot(r.status, `HubSpot respondió ${r.status} en ${metodo} ${path}: ${msg}`);
    }
    return datos as T;
  }
}

type Pagina<T> = { results?: T[]; paging?: { next?: { after?: string } } };
const siguiente = (p: Pagina<unknown>) => p.paging?.next?.after;

let filtroServidor = true;

/** Los hilos de la bandeja con actividad desde `desdeMs` (mensajes entrantes o salientes). */
export async function hilosConActividad(inboxId: string, desdeMs: number): Promise<HiloHs[]> {
  const desdeIso = new Date(desdeMs).toISOString();
  const qs: Record<string, unknown> = { inboxId, limit: 100 };
  if (filtroServidor) {
    qs.sort = "latestMessageTimestamp";
    qs.latestMessageTimestampAfter = desdeIso;
  }
  const hilos = new Map<string, HiloHs>();
  for (let pagina = 0; pagina < 100; pagina++) {
    let datos: Pagina<HiloHs>;
    try {
      datos = await hs<Pagina<HiloHs>>("GET", `${BASE}/threads`, { qs });
    } catch (err) {
      if (err instanceof ErrorHubspot && err.status === 400 && filtroServidor) {
        logger.warn("bandeja: la API rechazó el filtro por fecha; se usa el listado completo", err.message);
        filtroServidor = false;
        return hilosConActividad(inboxId, desdeMs);
      }
      throw err;
    }
    for (const h of datos.results ?? []) {
      const ultimo = h.latestMessageTimestamp ? Date.parse(h.latestMessageTimestamp) : NaN;
      if (Number.isFinite(ultimo) && ultimo < desdeMs) continue;
      hilos.set(String(h.id), h);
    }
    const after = siguiente(datos);
    if (!after) break;
    qs.after = after;
  }
  return [...hilos.values()];
}

export const leerHilo = (threadId: string) => hs<HiloHs>("GET", `${BASE}/threads/${encodeURIComponent(threadId)}`);

/** Todos los mensajes del hilo (hasta 2,000), en el orden en que los da HubSpot. */
export async function mensajesDelHilo(threadId: string): Promise<MensajeHs[]> {
  const qs: Record<string, unknown> = { limit: 100 };
  const todos: MensajeHs[] = [];
  for (let pagina = 0; pagina < 20; pagina++) {
    const datos = await hs<Pagina<MensajeHs>>("GET", `${BASE}/threads/${encodeURIComponent(threadId)}/messages`, { qs });
    todos.push(...(datos.results ?? []));
    const after = siguiente(datos);
    if (!after) break;
    qs.after = after;
  }
  return todos;
}

export const enviarMensaje = (
  threadId: string,
  p: { texto: string; remitenteActorId: string; canalId: string; cuentaCanalId: string; fileId?: string },
) =>
  hs<MensajeHs>("POST", `${BASE}/threads/${encodeURIComponent(threadId)}/messages`, {
    body: {
      type: "MESSAGE",
      text: p.texto,
      senderActorId: p.remitenteActorId,
      channelId: p.canalId,
      channelAccountId: p.cuentaCanalId,
      ...(p.fileId ? { attachments: [{ type: "FILE", fileId: p.fileId }] } : {}),
    },
  });

/** Carpeta del administrador de archivos de HubSpot donde quedan las fotos y documentos que manda Paydesk. */
const CARPETA_ARCHIVOS = "/paydesk-bandeja";

/**
 * Sube un archivo al administrador de archivos de HubSpot (privado: solo se abre
 * con liga firmada) para mandarlo en un mensaje. Necesita el permiso `files` del
 * private app. Multipart, así que va con fetch y no con el cliente de HubSpot;
 * no se reintenta para no dejar copias.
 */
export async function subirArchivo(a: { nombre: string; mime: string; contenido: Buffer }): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(a.contenido)], { type: a.mime }), a.nombre);
  form.append("fileName", a.nombre.replace(/\.[^.]+$/, ""));
  form.append("folderPath", CARPETA_ARCHIVOS);
  form.append("options", JSON.stringify({ access: "PRIVATE", overwrite: false, duplicateValidationStrategy: "NONE" }));
  const r = await fetch("https://api.hubapi.com/files/v3/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.hubspotPrivateAppToken}` },
    body: form,
  });
  const texto = await r.text();
  let datos: { id?: string | number; message?: string } | null = null;
  try {
    datos = texto ? JSON.parse(texto) : null;
  } catch {
    datos = null;
  }
  if (!r.ok || !datos?.id) {
    throw new ErrorHubspot(r.status, `HubSpot respondió ${r.status} al subir el archivo: ${datos?.message ?? texto.slice(0, 300)}`);
  }
  return String(datos.id);
}

export const cambiarEstadoHilo = (threadId: string, status: "OPEN" | "CLOSED") =>
  hs<HiloHs>("PATCH", `${BASE}/threads/${encodeURIComponent(threadId)}`, { body: { status } });

/** Una liga temporal para abrir un archivo de HubSpot (fotos y notas de voz que manda la tienda). */
export async function urlArchivo(fileId: string): Promise<string> {
  const r = await hs<{ url?: string }>("GET", `/files/v3/files/${encodeURIComponent(fileId)}/signed-url`);
  if (!r.url) throw new Error("HubSpot no devolvió la liga del archivo.");
  return r.url;
}

// --- Configuración: para elegir la bandeja y el número sin copiar ids a mano ---

export async function listarBandejas(): Promise<Array<{ id: string; name: string }>> {
  const r = await hs<Pagina<{ id: string | number; name?: string }>>("GET", `${BASE}/inboxes`, { qs: { limit: 100 } });
  return (r.results ?? []).map((b) => ({ id: String(b.id), name: b.name ?? String(b.id) }));
}

export async function listarCuentasWhatsapp(canalId: string): Promise<
  Array<{ id: string; name: string; inboxId: string | null; numero: string | null; activa: boolean }>
> {
  const r = await hs<
    Pagina<{
      id: string | number;
      name?: string;
      inboxId?: string | number;
      active?: boolean;
      deliveryIdentifier?: { value?: string };
    }>
  >("GET", `${BASE}/channel-accounts`, { qs: { channelId: canalId, limit: 100 } });
  return (r.results ?? []).map((c) => ({
    id: String(c.id),
    name: c.name ?? String(c.id),
    inboxId: c.inboxId !== undefined ? String(c.inboxId) : null,
    numero: c.deliveryIdentifier?.value ?? null,
    activa: c.active !== false,
  }));
}

/** El usuario de HubSpot detrás de un actor («A-12345»): para mostrar a nombre de quién salen los mensajes. */
export const leerActor = (actorId: string) =>
  hs<{ id: string; name?: string; email?: string; type?: string }>(
    "GET",
    `${BASE}/actors/${encodeURIComponent(actorId)}`,
  );

// --- Contactos (CRM) ---

export async function leerContacto(contactoId: string): Promise<Record<string, string | null>> {
  const r = await hs<{ properties?: Record<string, string | null> }>(
    "GET",
    `/crm/v3/objects/contacts/${encodeURIComponent(contactoId)}`,
    { qs: { properties: "firstname,lastname,email,phone,mobilephone,hs_whatsapp_phone_number" } },
  );
  return r.properties ?? {};
}

export const actualizarContacto = (contactoId: string, properties: Record<string, string>) =>
  hs("PATCH", `/crm/v3/objects/contacts/${encodeURIComponent(contactoId)}`, { body: { properties } });
