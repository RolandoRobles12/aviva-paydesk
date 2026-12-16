import { getFirestore } from "firebase-admin/firestore";
import { CANAL_WHATSAPP } from "./tipos";

/**
 * Configuración de la bandeja (paydesk_config/bandeja), editable por un super
 * admin en Configuración → Bandeja de WhatsApp, con bitácora.
 */
export interface ConfigBandeja {
  /** La bandeja (inbox) de HubSpot donde cae el WhatsApp de las tiendas. */
  inboxId: string;
  /** El canal: WhatsApp es 1007 en HubSpot. */
  canalId: string;
  /**
   * La cuenta del canal (el número de WhatsApp). Opcional: vacía, se muestran todos
   * los hilos de WhatsApp de la bandeja y cada respuesta sale por el número de su hilo.
   */
  cuentaCanalId: string;
  /**
   * El usuario de HubSpot a cuyo nombre salen todos los mensajes («A-12345»).
   * Paydesk guarda aparte quién de Aviva escribió cada uno.
   */
  remitenteActorId: string;
  /**
   * Propiedad del contacto que Paydesk llena (con la fecha) para pedir la
   * plantilla cuando la ventana de 24 h está cerrada; un workflow de HubSpot la
   * escucha y manda la plantilla. Vacía: no se ofrece.
   */
  propiedadPlantilla: string;
  /** Agregar «*Nombre:*» al inicio de cada mensaje, para que la tienda sepa quién le escribe. */
  firmar: boolean;
  /** La primera vez, cuántos días hacia atrás se traen conversaciones. */
  diasIniciales: number;
  /**
   * El asistente de expedientes (bot.ts): contesta con IA a los concesionarios con
   * expediente en curso. Apagado, la bandeja no se revisa cada minuto.
   */
  botActivo: boolean;
  /** Desde cuándo está prendido (ms): los mensajes de antes no se contestan. */
  botActivoDesdeMs: number;
}

export const CONFIG_DEFECTO: ConfigBandeja = {
  /** La bandeja de WhatsApp de tiendas en HubSpot. */
  inboxId: "425667072",
  canalId: CANAL_WHATSAPP,
  cuentaCanalId: "",
  /** El mismo usuario de HubSpot que usa el bot de redirección del número viejo. */
  remitenteActorId: "A-69489777",
  propiedadPlantilla: "paydesk_reabrir_whatsapp",
  firmar: false,
  diasIniciales: 7,
  botActivo: false,
  botActivoDesdeMs: 0,
};

export const COL = {
  hilos: "paydesk_bandeja_hilos",
  /** El paso del bot de expedientes en cada conversación (aparte: el espejo del hilo se reescribe completo). */
  bot: "paydesk_bandeja_bot",
  /** Ligas a mano de un contacto de HubSpot con su tienda: valen para todos sus hilos. */
  contactos: "paydesk_bandeja_contactos",
} as const;

export const configRef = () => getFirestore().collection("paydesk_config").doc("bandeja");
/** Cursor y candado de la sincronización: no es configuración, no va a la bitácora. */
export const estadoRef = () => getFirestore().collection("paydesk_config").doc("bandeja_estado");

export async function leerConfig(): Promise<ConfigBandeja> {
  const d = (await configRef().get()).data() ?? {};
  const texto = (k: keyof ConfigBandeja) =>
    typeof d[k] === "string" ? (d[k] as string).trim() : (CONFIG_DEFECTO[k] as string);
  const dias = Number(d.diasIniciales);
  return {
    inboxId: texto("inboxId"),
    canalId: texto("canalId") || CANAL_WHATSAPP,
    cuentaCanalId: texto("cuentaCanalId"),
    remitenteActorId: texto("remitenteActorId"),
    propiedadPlantilla: texto("propiedadPlantilla"),
    firmar: d.firmar === true,
    diasIniciales: Number.isFinite(dias) && dias >= 1 && dias <= 90 ? Math.round(dias) : CONFIG_DEFECTO.diasIniciales,
    botActivo: d.botActivo === true,
    botActivoDesdeMs: Number(d.botActivoDesdeMs) || 0,
  };
}

/** Lo mínimo para leer y contestar. */
export function faltantes(c: ConfigBandeja): string[] {
  const f: string[] = [];
  if (!c.inboxId) f.push("la bandeja de HubSpot");
  if (!c.remitenteActorId) f.push("el usuario de HubSpot que envía");
  return f;
}
