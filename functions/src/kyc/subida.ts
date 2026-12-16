import { cargarCatalogo } from "./catalogo/catalog";
import { slotsAplicables } from "./catalogo/requirements";
import type { Catalogo } from "./catalogo/types";
import { COL } from "./config";
import { bucket, db, FieldValue, Timestamp } from "./lib/db";
import { logActivity, type Actor } from "./lib/activityLog";
import { nombreArchivoSeguro } from "./lib/text";
import { cargarOverrides, checksDeDocumento, reevaluarExpediente } from "./expedientes/evaluate";
import type { DocumentoSubido, Expediente } from "./expedientes/types";
import { aviso } from "./reglas/types";
import { cargarOcrConfig, extraerDocumento, LecturaNoDisponibleError } from "./ocr/extract";
import { alertar } from "../notificaciones/alertas";
import { autollenarDesdeDocumento } from "./expedientes/autollenar";

export class SlotInvalidoError extends Error {}

/**
 * Una subida ya validada (quién sube y que el expediente la acepta): se
 * guarda como el archivo vigente del documento (el anterior queda en el
 * historial), Claude la lee, corren las reglas y se recalcula el semáforo.
 * Todo en la misma llamada, como las subidas de cotización: el
 * concesionario ve el resultado en cuanto termina.
 *
 * Un archivo que no se puede leer en automático no se rechaza: queda para
 * que Legal lo revise a mano.
 */
export async function procesarSubida(p: {
  expedienteId: string;
  exp: Expediente;
  slotId: string;
  archivo: { fileName: string; mimeType: string; buffer: Buffer };
  actor: Actor;
  catalogo?: Catalogo;
}): Promise<DocumentoSubido & { datosLlenados: string[] }> {
  const catalogo = p.catalogo ?? (await cargarCatalogo());
  if (!p.exp.tipoPersona) throw new SlotInvalidoError("Primero elige el tipo de persona.");
  const slot = slotsAplicables(catalogo, p.exp.tipoPersona, p.exp.respuestas ?? {}).find(
    (s) => s.slotId === p.slotId,
  );
  if (!slot) throw new SlotInvalidoError("Ese documento no aplica a este expediente.");

  const expRef = db.collection(COL.expedientes).doc(p.expedienteId);
  const docRef = expRef.collection("documentos").doc(p.slotId);
  const nombre = nombreArchivoSeguro(p.archivo.fileName);
  const path = `paydesk_kyc/${p.expedienteId}/${p.slotId}/${Date.now()}-${nombre}`;
  await bucket()
    .file(path)
    .save(p.archivo.buffer, {
      contentType: p.archivo.mimeType || "application/octet-stream",
      resumable: false,
    });

  const prev = (await docRef.get()).data() as DocumentoSubido | undefined;
  const archivo = {
    path,
    nombre,
    mimeType: p.archivo.mimeType,
    tamano: p.archivo.buffer.length,
    subidoEl: Timestamp.now(),
  };
  const nuevo: DocumentoSubido = {
    slotId: p.slotId,
    documentoId: slot.documento.id,
    personaIndex: slot.personaIndex ?? null,
    personaNombre: slot.personaNombre ?? null,
    estado: "procesando",
    archivo,
    archivosAnteriores: prev
      ? [
          ...(prev.archivosAnteriores ?? []),
          { path: prev.archivo.path, nombre: prev.archivo.nombre, reemplazadoEl: Timestamp.now() },
        ].slice(-10)
      : [],
    checks: [],
    ocr: null,
    revision: null,
  };
  await docRef.set(nuevo);
  if (p.exp.estado === "invitado") await expRef.update({ estado: "en_captura" });
  await logActivity({
    expedienteId: p.expedienteId,
    tipo: "documento_subido",
    mensaje: `Se subió ${slot.documento.nombre}${slot.personaNombre ? ` (${slot.personaNombre})` : ""}: ${nombre}`,
    actor: p.actor,
  });

  let final: DocumentoSubido;
  try {
    const config = await cargarOcrConfig();
    const { extraido, modelo } = await extraerDocumento(
      slot.documento,
      { buffer: p.archivo.buffer, mimeType: p.archivo.mimeType, nombre },
      { personaNombre: slot.personaNombre, config },
    );
    final = { ...nuevo, estado: "leido", ocr: { modelo, extraido, error: null, leidoEl: Timestamp.now() } };
    final.checks = checksDeDocumento(slot.documento, final, p.exp, await cargarOverrides());
  } catch (err) {
    const esperado = err instanceof LecturaNoDisponibleError;
    const msg = err instanceof Error ? err.message : String(err);
    final = {
      ...nuevo,
      estado: "lectura_manual",
      ocr: { error: msg, leidoEl: Timestamp.now() },
      checks: [
        aviso(
          `${slot.documento.id}.lectura_manual`,
          esperado ? msg : "No pudimos leer el documento automáticamente. Legal lo revisará.",
          true,
        ),
      ],
    };
    if (!esperado) {
      await alertar("ocr", `Falló la lectura de un documento KYC (${slot.documento.nombre})`, err);
      await logActivity({
        expedienteId: p.expedienteId,
        tipo: "ocr_fallo",
        nivel: "error",
        mensaje: `Falló la lectura de ${slot.documento.nombre}: ${msg}`,
        actor: p.actor,
      });
    }
  }
  // Solo si esta subida sigue siendo la vigente (otra más reciente gana).
  const vigente = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(docRef)).data() as DocumentoSubido | undefined;
    if (cur?.archivo.path !== path) return false;
    tx.update(docRef, { estado: final.estado, ocr: final.ocr, checks: final.checks });
    return true;
  });
  // Lo leído llena las preguntas que le tocan (el concesionario solo corrige).
  let datosLlenados: string[] = [];
  if (vigente && final.estado === "leido" && !slot.personaNombre) {
    try {
      const ids = await autollenarDesdeDocumento({
        expedienteId: p.expedienteId,
        catalogo,
        documento: slot.documento,
        slotId: p.slotId,
        extraido: final.ocr?.extraido,
        actor: p.actor,
      });
      datosLlenados = ids.map((id) => catalogo.preguntas.find((q) => q.id === id)?.etiqueta ?? id);
    } catch (err) {
      // Sin autollenado el concesionario escribe el dato: no se pierde la subida.
      await alertar("ocr", "No se pudieron llenar las respuestas con un documento KYC", err);
    }
  }
  await reevaluarExpediente(p.expedienteId, catalogo);
  await expRef.update({ actualizadoEl: FieldValue.serverTimestamp() });
  return { ...final, datosLlenados };
}
