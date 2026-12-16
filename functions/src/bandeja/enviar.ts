import { getFirestore } from "firebase-admin/firestore";
import { COL, type ConfigBandeja } from "./config";
import { enviarMensaje } from "./hubspot";
import { hiloRef, type HiloBandeja } from "./sync";
import { mensajeDe, vistaPrevia, type MensajeBandeja } from "./tipos";

/** Quién aparece como autor de lo que manda Paydesk solo (el asistente y los avisos del expediente). */
export const BOT = { email: "bot", nombre: "Asistente de Aviva" } as const;

/**
 * Manda un texto a una conversación de la bandeja (la ventana de 24 h debe estar
 * abierta) y lo deja en el espejo con su autor. No se reintenta: podría duplicarse.
 */
export async function enviarTexto(
  hilo: HiloBandeja,
  cfg: ConfigBandeja,
  texto: string,
  enviadoPor: { email: string; nombre: string | null } = { ...BOT },
): Promise<MensajeBandeja | null> {
  if (!texto.trim()) return null;
  const enviado = await enviarMensaje(hilo.id, {
    texto: texto.slice(0, 4000),
    remitenteActorId: cfg.remitenteActorId,
    canalId: hilo.canalId || cfg.canalId,
    cuentaCanalId: hilo.cuentaCanalId || cfg.cuentaCanalId,
  });
  const ahora = Date.now();
  const mensaje: MensajeBandeja = {
    ...(mensajeDe(enviado) ?? {
      id: String(enviado.id),
      direccion: "saliente" as const,
      texto,
      elMs: ahora,
      estado: "enviado" as const,
      error: null,
      remitente: null,
      telefono: null,
      adjuntos: [],
    }),
    enviadoPor,
  };
  const ref = hiloRef(hilo.id);
  await ref.collection("mensajes").doc(mensaje.id).set(mensaje, { merge: true });
  await ref.update({ ultimoMs: Math.max(hilo.ultimoMs, mensaje.elMs), ultimaDireccion: "saliente", vistaPrevia: vistaPrevia(mensaje) });
  return mensaje;
}

/**
 * La conversación de WhatsApp de un expediente: la de su contacto de HubSpot o la
 * ligada al expediente o a su tienda. Si hay varias, la más reciente.
 */
export async function conversacionDeExpediente(
  expedienteId: string,
  exp: { concesionarioId?: string | null; hubspotContactoId?: string | null },
): Promise<HiloBandeja | null> {
  const hilos = getFirestore().collection(COL.hilos);
  const consultas = [hilos.where("tienda.id", "in", [expedienteId, ...(exp.concesionarioId ? [exp.concesionarioId] : [])]).limit(20).get()];
  if (exp.hubspotContactoId) consultas.push(hilos.where("contactoId", "==", exp.hubspotContactoId).limit(20).get());
  const docs = (await Promise.all(consultas)).flatMap((q) => q.docs);
  return docs.map((d) => d.data() as HiloBandeja).sort((a, b) => b.ultimoMs - a.ultimoMs)[0] ?? null;
}
