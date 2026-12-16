import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { exigirAppCheck } from "../../auth/appCheck";
import { limitar } from "../../auth/rateLimit";
import { notificar } from "../../notificaciones/notificar";
import { db, FieldValue } from "../../kyc/lib/db";
import { COL } from "../../kyc/config";
import { cargarCatalogo } from "../../kyc/catalogo/catalog";
import { CONCESIONARIO, logActivity } from "../../kyc/lib/activityLog";
import { reevaluarExpediente, cargarDocumentos } from "../../kyc/expedientes/evaluate";
import { editable, nombreTienda, porToken } from "../../kyc/expedientes/repository";
import { limpiarRespuestas, tipoPersonaValido } from "../../kyc/expedientes/sanitize";
import { asegurarAutollenado, quitarAutollenado } from "../../kyc/expedientes/autollenar";
import { protegerAutollenado } from "../../kyc/catalogo/autollenado";
import type { DocumentoSubido, Expediente } from "../../kyc/expedientes/types";

const OPCIONES = { region: "us-central1", secrets: ["SLACK_BOT_TOKEN"] };

/**
 * Antes de tocar nada: que venga del sitio (App Check) y sin abusar. La
 * clave del límite es el token, así que un concesionario no estorba a otro.
 */
async function entrada(
  request: CallableRequest<unknown>,
): Promise<{ id: string; exp: Expediente; token: string }> {
  exigirAppCheck(request);
  const token = (request.data as { token?: unknown })?.token;
  await limitar("kyc_formulario", typeof token === "string" ? token : "sin-token", {
    max: 120,
    ventanaSeg: 600,
  });
  const r = await porToken(token);
  return { ...r, token: token as string };
}

/**
 * El formulario del concesionario (/expediente/:token). Sin sesión: cada
 * llamada trae el token del enlace, y el concesionario nunca lee Firestore
 * ni Storage. Lo que recibe es solo su propio expediente y solo los mensajes
 * de las reglas pensados para él. Los archivos entran por kycSubirDocumento.
 */

function vistaDocumento(d: DocumentoSubido) {
  return {
    slotId: d.slotId,
    documentoId: d.documentoId,
    estado: d.estado,
    archivo: { nombre: d.archivo.nombre, subidoEl: d.archivo.subidoEl.toMillis() },
    checks: (d.checks ?? [])
      .filter((c) => c.paraConcesionario)
      .map(({ nivel, mensaje }) => ({ nivel, mensaje })),
    motivoRechazo: d.revision?.decision === "rechazado" ? (d.revision.motivo ?? "") : null,
  };
}

export async function vistaFormulario(id: string, exp: Expediente) {
  const [catalogo, docs] = await Promise.all([cargarCatalogo(), cargarDocumentos(id)]);
  return {
    expedienteId: id,
    tienda: nombreTienda(exp),
    contactoNombre: exp.contacto.nombre,
    tipoPersona: exp.tipoPersona,
    estado: exp.estado,
    editable: editable(exp) || !!exp.actualizacion?.slots?.length,
    actualizacionSlots: exp.estado === "firmado" ? (exp.actualizacion?.slots ?? []) : [],
    respuestasEditables: exp.estado === "invitado" || exp.estado === "en_captura",
    respuestas: exp.respuestas ?? {},
    autollenado: Object.fromEntries(
      Object.entries(exp.autollenado ?? {}).map(([k, d]) => [k, { valor: d.valor, documento: d.documento }]),
    ),
    declaraciones: exp.declaraciones
      ? { veracidad: exp.declaraciones.veracidad, privacidad: exp.declaraciones.privacidad }
      : null,
    comentarioLegal: exp.estado === "observado" ? (exp.comentarioLegal ?? "") : "",
    slotsObservados: exp.estado === "observado" ? (exp.slotsObservados ?? []) : [],
    tokenVenceEl: exp.tokenVenceEl.toMillis(),
    catalogo,
    documentos: [...docs.values()].map(vistaDocumento),
    checks: (exp.checks ?? [])
      .filter((c) => c.paraConcesionario)
      .map(({ nivel, mensaje }) => ({ nivel, mensaje })),
  };
}

export const kycObtenerFormulario = onCall(OPCIONES, async (request) => {
  const { id, exp } = await entrada(request);
  if (exp.autollenado === undefined && exp.tipoPersona) {
    await asegurarAutollenado(id, await cargarCatalogo());
    return vistaFormulario(id, (await db.collection(COL.expedientes).doc(id).get()).data() as Expediente);
  }
  return vistaFormulario(id, exp);
});

const GuardarSchema = z.object({
  token: z.string(),
  tipoPersona: z.string().optional(),
  respuestas: z.record(z.string(), z.unknown()).optional(),
  declaraciones: z.object({ veracidad: z.boolean(), privacidad: z.boolean() }).optional(),
});

export const kycGuardarFormulario = onCall(OPCIONES, async (request) => {
  const { id, exp } = await entrada(request);
  const data = parse(GuardarSchema, request.data);
  if (!(exp.estado === "invitado" || exp.estado === "en_captura")) {
    throw new HttpsError(
      "failed-precondition",
      "El expediente ya se envió; solo puedes corregir los documentos que te indicó Legal.",
    );
  }
  const catalogo = await cargarCatalogo();
  const update: Record<string, unknown> = { actualizadoEl: FieldValue.serverTimestamp() };
  if (data.tipoPersona !== undefined) {
    const t = tipoPersonaValido(data.tipoPersona);
    if (!t) throw new HttpsError("invalid-argument", "Tipo de persona no válido.");
    update.tipoPersona = t;
  }
  if (data.respuestas) {
    const entrantes = protegerAutollenado(limpiarRespuestas(catalogo, data.respuestas), exp.respuestas ?? {}, exp.autollenado ?? {});
    const respuestas = { ...(exp.respuestas ?? {}), ...entrantes };
    update.respuestas = respuestas;
    // El nombre de la tienda lo escribe el concesionario: es el que se ve en el panel, Slack y Drive.
    const nombre = typeof respuestas.tienda_nombre === "string" ? respuestas.tienda_nombre.trim().slice(0, 120) : "";
    if (nombre && nombre !== exp.nombreTienda) update.nombreTienda = nombre;
  }
  if (data.declaraciones)
    update.declaraciones = { ...data.declaraciones, aceptadoEl: FieldValue.serverTimestamp() };
  if (exp.estado === "invitado") update.estado = "en_captura";
  await db.collection(COL.expedientes).doc(id).update(update);
  if (exp.autollenado === undefined) await asegurarAutollenado(id, catalogo);
  await reevaluarExpediente(id, catalogo);
  const fresh = (await db.collection(COL.expedientes).doc(id).get()).data() as Expediente;
  return vistaFormulario(id, fresh);
});

export const kycEliminarDocumento = onCall(OPCIONES, async (request) => {
  const { id, exp } = await entrada(request);
  const { slotId } = parse(z.object({ token: z.string(), slotId: z.string() }), request.data);
  if (!(exp.estado === "invitado" || exp.estado === "en_captura"))
    throw new HttpsError("failed-precondition", "El expediente ya no acepta cambios.");
  await db.collection(COL.expedientes).doc(id).collection("documentos").doc(slotId).delete();
  await quitarAutollenado(id, slotId);
  await logActivity({
    expedienteId: id,
    tipo: "documento_eliminado",
    mensaje: `El concesionario quitó el documento ${slotId}`,
    actor: CONCESIONARIO,
  });
  await reevaluarExpediente(id);
  return vistaFormulario(id, (await db.collection(COL.expedientes).doc(id).get()).data() as Expediente);
});

const EnviarSchema = z.object({
  token: z.string(),
  comentario: z.string().max(2000).optional(),
  aceptaObservaciones: z.boolean().optional(),
});

/**
 * Sends the expediente to Legal. Everything required must be there and both
 * declarations accepted. Errors the rules found in documents do not block (the OCR can
 * misread), but the store must acknowledge them so Legal decides.
 */
export const kycEnviarExpediente = onCall(OPCIONES, async (request) => {
  const { id, exp } = await entrada(request);
  const data = parse(EnviarSchema, request.data);
  if (!editable(exp)) throw new HttpsError("failed-precondition", "El expediente ya se envió.");
  if (!exp.declaraciones?.veracidad || !exp.declaraciones?.privacidad) {
    throw new HttpsError(
      "failed-precondition",
      "Acepta la declaración de veracidad y el aviso de privacidad para enviar.",
    );
  }
  const r = await reevaluarExpediente(id);
  if (r.resumen.enProceso > 0)
    throw new HttpsError(
      "failed-precondition",
      "Espera a que terminemos de revisar los documentos que acabas de subir.",
    );
  if (r.faltanPreguntas.length || r.faltanDocumentos.length) {
    throw new HttpsError(
      "failed-precondition",
      `Falta: ${[...r.faltanPreguntas, ...r.faltanDocumentos].slice(0, 8).join(", ")}.`,
      { faltan: [...r.faltanPreguntas, ...r.faltanDocumentos] },
    );
  }
  const bloqueantes = [
    ...(r.exp.checks ?? []),
    ...[...(await cargarDocumentos(id)).values()].flatMap((d) => d.checks ?? []),
  ].filter((c) => c.nivel === "error" && c.paraConcesionario);
  if (bloqueantes.length && !data.aceptaObservaciones) {
    throw new HttpsError(
      "failed-precondition",
      "Hay observaciones sin resolver. Corrígelas o confirma que quieres enviarlo así para que Legal las revise.",
      { observaciones: bloqueantes.map((c) => c.mensaje) },
    );
  }
  await db
    .collection(COL.expedientes)
    .doc(id)
    .update({
      estado: "en_revision",
      enviadoEl: FieldValue.serverTimestamp(),
      comentarioConcesionario: data.comentario?.trim() ?? "",
      actualizadoEl: FieldValue.serverTimestamp(),
    });
  await logActivity({
    expedienteId: id,
    tipo: "expediente_enviado",
    nivel: "exito",
    mensaje: `El concesionario envió el expediente (${r.resumen.semaforo})`,
    actor: CONCESIONARIO,
  });
  await notificar({
    evento: "kyc_expediente_enviado",
    expedienteId: id,
    tienda: nombreTienda(exp),
    semaforo: r.resumen.semaforo,
    errores: r.resumen.errores,
    avisos: r.resumen.avisos,
    comentario: data.comentario?.trim() ?? "",
  });
  return vistaFormulario(id, (await db.collection(COL.expedientes).doc(id).get()).data() as Expediente);
});

/** Datos mal formados: 400 con un mensaje que se entiende, no un 500. */
function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", "Datos inválidos.");
  return r.data;
}
