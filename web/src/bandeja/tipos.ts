/**
 * Bandeja de WhatsApp: los mismos tipos y reglas que el servidor (importados, no
 * copiados), y la forma en que las funciones adminBandeja* devuelven los hilos.
 */
import type { MensajeBandeja } from "../../../functions/src/bandeja/tipos";

export {
  ventanaAbierta,
  MAX_TEXTO,
  MAX_PIE,
  ACEPTA_ARCHIVOS,
  revisarArchivo,
  vistaPrevia,
  type Adjunto,
  type EstadoMensaje,
  type MensajeBandeja,
} from "../../../functions/src/bandeja/tipos";

export interface TiendaLigada {
  tipo: "tienda" | "expediente";
  id: string;
  nombre: string;
  manual: boolean;
}

export interface Hilo {
  id: string;
  contactoId: string | null;
  nombre: string;
  telefono: string | null;
  email: string | null;
  tienda: TiendaLigada | null;
  estado: "OPEN" | "CLOSED";
  ultimoMs: number;
  ultimoEntranteMs: number | null;
  ultimaDireccion: "entrante" | "saliente" | null;
  vistaPrevia: string;
  leidoMs: number;
  noLeidos: number;
  plantilla: { solicitadaMs: number; por: string } | null;
  ventanaAbierta: boolean;
  cierreVentanaMs: number | null;
  /** Desde cuándo se puede cerrar (la tienda lleva 2 días sin escribir), o null si ya se puede. */
  cerrarDesdeMs: number | null;
}

export interface RespuestaHilos {
  configurada: boolean;
  faltantes: string[];
  hilos: Hilo[];
  sync: { ultimaMs: number | null; error: string | null } | null;
}

export interface RespuestaHilo {
  hilo: Hilo;
  mensajes: MensajeBandeja[];
  urlHubspot: string | null;
  plantillaDisponible: boolean;
  syncError: string | null;
  /** El asistente de expedientes en esta conversación: si contesta aquí y, si no, por qué. */
  bot?: {
    activo: boolean;
    atiende: boolean;
    motivo: string | null;
    pausado: boolean;
    pausadoPor: string | null;
    pausadoHastaMs: number | null;
    ultimaRevision: { ms: number; texto: string } | null;
  } | null;
}

export interface ConfigBandeja {
  inboxId: string;
  canalId: string;
  cuentaCanalId: string;
  remitenteActorId: string;
  propiedadPlantilla: string;
  firmar: boolean;
  diasIniciales: number;
  botActivo: boolean;
  botActivoDesdeMs?: number;
}

type Intento<T> = { datos: T | null; error: string | null };

export interface RespuestaConfig {
  config: ConfigBandeja;
  faltantes: string[];
  sync: { ultimaMs: number | null; error: string | null; pendientes: number };
  hubspot: {
    bandejas: Intento<Array<{ id: string; name: string }>>;
    cuentas: Intento<Array<{ id: string; name: string; inboxId: string | null; numero: string | null; activa: boolean }>>;
    actor: Intento<{ id: string; name?: string; email?: string }>;
  };
}

// --- Formato, como en WhatsApp ---

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

const mismoDia = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const hora = (ms: number) => new Date(ms).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

/** En la lista: la hora si es de hoy, «Ayer», el día de la semana o la fecha corta. */
export function cuandoCorto(ms: number, ahora = new Date()): string {
  if (!ms) return "";
  const d = new Date(ms);
  if (mismoDia(d, ahora)) return hora(ms);
  const ayer = new Date(ahora);
  ayer.setDate(ahora.getDate() - 1);
  if (mismoDia(d, ayer)) return "Ayer";
  if (ahora.getTime() - ms < 6 * 864e5) return DIAS[d.getDay()];
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)}`;
}

/** El separador de días dentro del chat. */
export function etiquetaDia(ms: number, ahora = new Date()): string {
  const d = new Date(ms);
  if (mismoDia(d, ahora)) return "Hoy";
  const ayer = new Date(ahora);
  ayer.setDate(ahora.getDate() - 1);
  if (mismoDia(d, ayer)) return "Ayer";
  const dia = `${d.getDate()} ${MESES[d.getMonth()]}`;
  return d.getFullYear() === ahora.getFullYear() ? `${DIAS[d.getDay()]}, ${dia}` : `${dia} ${d.getFullYear()}`;
}

export function claveDia(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** «2 h 15 min», «40 min». */
export function duracion(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(min / 60);
  return h ? `${h} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
}

export function iniciales(nombre: string): string {
  const p = nombre.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "#";
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

/** Un color estable por persona para el avatar (tonos de la marca). */
const COLORES = ["#026149", "#0a845b", "#16b877", "#1d4f91", "#7a4f9b", "#b5651d", "#2a7f8f", "#8a3b54"];
export function colorAvatar(semilla: string): string {
  let h = 0;
  for (const c of semilla) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORES[h % COLORES.length];
}

/** +5213312345678 → +52 1 33 1234 5678 (lo que no reconoce lo deja igual). */
export function telefonoBonito(t: string | null): string {
  if (!t) return "";
  const d = t.replace(/\D/g, "");
  const m = d.match(/^(52)(1?)(\d{2})(\d{4})(\d{4})$/);
  return m ? `+${m[1]}${m[2] ? ` ${m[2]}` : ""} ${m[3]} ${m[4]} ${m[5]}` : t;
}
