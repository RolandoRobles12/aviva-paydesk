import { aplicarDocumento, CONTACTO, DOCUMENTOS_QUE_LLENAN, quitarDocumento, type Autollenado } from "../catalogo/autollenado";
import { preguntasAplicables } from "../catalogo/requirements";
import type { Catalogo, DocumentoDef } from "../catalogo/types";
import { COL } from "../config";
import { db, FieldValue } from "../lib/db";
import { logActivity, type Actor } from "../lib/activityLog";
import { limpiarRespuestas } from "./sanitize";
import type { DocumentoSubido, Expediente } from "./types";

/** Solo mientras el concesionario captura: en revisión, las respuestas ya las ve Legal. */
const CAPTURANDO = new Set(["invitado", "en_captura"]);

/**
 * Llena las preguntas con lo que se leyó de un documento (ver
 * catalogo/autollenado.ts). En una transacción, para no pisar lo que el
 * concesionario esté guardando al mismo tiempo. Devuelve las preguntas que
 * cambiaron.
 */
export async function autollenarDesdeDocumento(p: {
  expedienteId: string;
  catalogo: Catalogo;
  documento: DocumentoDef;
  slotId: string;
  extraido: unknown;
  actor: Actor;
}): Promise<string[]> {
  const ref = db.collection(COL.expedientes).doc(p.expedienteId);
  const llenadas = await db.runTransaction(async (tx) => {
    const exp = (await tx.get(ref)).data() as Expediente | undefined;
    if (!exp?.tipoPersona || !CAPTURANDO.has(exp.estado)) return [];
    const respuestas = exp.respuestas ?? {};
    const r = aplicarDocumento({
      respuestas,
      autollenado: exp.autollenado ?? {},
      documentoId: p.documento.id,
      slotId: p.slotId,
      extraido: p.extraido as Record<string, unknown>,
      tipoPersona: exp.tipoPersona,
      aplicables: new Set(preguntasAplicables(p.catalogo, exp.tipoPersona, respuestas).map((q) => q.id)),
      limpiar: (pregunta, valor) => limpiarRespuestas(p.catalogo, { [pregunta]: valor })[pregunta],
    });
    if (!r.llenadas.length && JSON.stringify(r.autollenado) === JSON.stringify(exp.autollenado ?? {})) return [];
    tx.update(ref, { respuestas: r.respuestas, autollenado: r.autollenado, actualizadoEl: FieldValue.serverTimestamp() });
    return r.llenadas;
  });
  if (llenadas.length) {
    const etiquetas = llenadas.map((id) => p.catalogo.preguntas.find((q) => q.id === id)?.etiqueta ?? id);
    await logActivity({
      expedienteId: p.expedienteId,
      tipo: "datos_autollenados",
      mensaje: `Con ${p.documento.nombre} se llenó: ${etiquetas.join(", ")}`,
      actor: p.actor,
    });
  }
  return llenadas;
}

/** Al quitar un documento, se borra lo que llenó y nadie cambió. */
export async function quitarAutollenado(expedienteId: string, slotId: string): Promise<void> {
  const ref = db.collection(COL.expedientes).doc(expedienteId);
  await db.runTransaction(async (tx) => {
    const exp = (await tx.get(ref)).data() as Expediente | undefined;
    const auto: Autollenado = exp?.autollenado ?? {};
    if (!exp || !Object.values(auto).some((d) => d.slotId === slotId)) return;
    const r = quitarDocumento(exp.respuestas ?? {}, auto, slotId);
    tx.update(ref, { respuestas: r.respuestas, autollenado: r.autollenado });
  });
}

/**
 * La primera vez que se abre un expediente con tipo de persona (o uno que ya
 * tenía documentos leídos antes de que existiera el autollenado): llena con el
 * contacto que capturó Aviva y con los documentos ya leídos. Después, cada
 * subida llena lo suyo.
 */
export async function asegurarAutollenado(expedienteId: string, catalogo: Catalogo): Promise<void> {
  const ref = db.collection(COL.expedientes).doc(expedienteId);
  const docs = await ref.collection("documentos").where("estado", "in", ["leido", "aprobado"]).get();
  await db.runTransaction(async (tx) => {
    const exp = (await tx.get(ref)).data() as Expediente | undefined;
    if (!exp?.tipoPersona || exp.autollenado !== undefined || !CAPTURANDO.has(exp.estado)) return;
    const tipoPersona = exp.tipoPersona;
    let respuestas = exp.respuestas ?? {};
    let autollenado: Autollenado = {};
    const fuentes: { documentoId: string; slotId: string; extraido: unknown }[] = [
      { documentoId: CONTACTO, slotId: CONTACTO, extraido: exp.contacto },
      ...docs.docs
        .map((d) => d.data() as DocumentoSubido)
        .filter((d) => DOCUMENTOS_QUE_LLENAN.has(d.documentoId) && d.slotId === d.documentoId)
        .map((d) => ({ documentoId: d.documentoId, slotId: d.slotId, extraido: d.ocr?.extraido })),
    ];
    for (const f of fuentes) {
      const r = aplicarDocumento({
        respuestas,
        autollenado,
        documentoId: f.documentoId,
        slotId: f.slotId,
        extraido: f.extraido as Record<string, unknown>,
        tipoPersona,
        aplicables: new Set(preguntasAplicables(catalogo, tipoPersona, respuestas).map((q) => q.id)),
        limpiar: (pregunta, valor) => limpiarRespuestas(catalogo, { [pregunta]: valor })[pregunta],
      });
      respuestas = r.respuestas;
      autollenado = r.autollenado;
    }
    tx.update(ref, { respuestas, autollenado });
  });
}
