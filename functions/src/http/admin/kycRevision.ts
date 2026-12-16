import { onCall, HttpsError } from "firebase-functions/v2/https";
import { z } from "zod";
import { assertAdmin } from "../../auth/adminGuard";
import { db, FieldValue, Timestamp } from "../../kyc/lib/db";
import { actorAdmin, porAdmin } from "../../kyc/actor";
import { logActivity } from "../../kyc/lib/activityLog";
import { cargarCatalogo } from "../../kyc/catalogo/catalog";
import { slotsAplicables } from "../../kyc/catalogo/requirements";
import { enviarYRegistrar, urlFormulario } from "../../kyc/correos/notify";
import { observaciones } from "../../kyc/correos/templates";
import { driveConfigurado } from "../../kyc/drive";
import { archivarEnDrive } from "../../kyc/archivo";
import { avisarPorWhatsapp } from "../../kyc/whatsapp";
import { reevaluarExpediente, cargarDocumentos } from "../../kyc/expedientes/evaluate";
import { expedientes, porId, venceEnDias } from "../../kyc/expedientes/repository";
import { tiendaParaConcesionario } from "../../kyc/expedientes/folio";
import type { DocumentoSubido } from "../../kyc/expedientes/types";

/**
 * La revisión de Legal: aprobar o rechazar cada documento (con un motivo que
 * lee el concesionario), devolver el expediente para corregir, o aprobarlo.
 * Aprobar guarda los documentos en la carpeta de la tienda en Drive y abre el
 * paso del convenio. Cualquier admin.
 */
const OPCIONES = {
  region: "us-central1",
  secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN", "HUBSPOT_PRIVATE_APP_TOKEN"],
};
const RevisarSchema = z.object({
  expedienteId: z.string(),
  slotId: z.string(),
  decision: z.enum(["aprobado", "rechazado", "pendiente"]),
  motivo: z.string().trim().max(1000).optional(),
});

export const adminKycRevisarDocumento = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, slotId, decision, motivo } = parse(RevisarSchema, request.data);
  const { exp } = await porId(expedienteId);
  const renovacion = exp.estado === "firmado" && !!exp.actualizacion?.slots?.includes(slotId);
  if (["contrato_enviado", "cancelado"].includes(exp.estado) || (exp.estado === "firmado" && !renovacion))
    throw new HttpsError("failed-precondition", "El expediente ya está cerrado.");
  if (decision === "rechazado" && !motivo)
    throw new HttpsError("invalid-argument", "Escribe el motivo: el concesionario lo leerá para corregirlo.");
  const ref = expedientes().doc(expedienteId).collection("documentos").doc(slotId);
  const doc = (await ref.get()).data() as DocumentoSubido | undefined;
  if (!doc) throw new HttpsError("not-found", "Ese documento no se ha subido.");
  if (decision === "pendiente") {
    await ref.update({ revision: null, estado: doc.ocr?.extraido ? "leido" : "lectura_manual" });
  } else {
    await ref.update({
      estado: decision,
      revision: { decision, motivo: motivo ?? "", por: porAdmin(user), el: Timestamp.now() },
    });
  }
  if (renovacion && decision === "aprobado") {
    const quedan = (exp.actualizacion?.slots ?? []).filter((x) => x !== slotId);
    await expedientes()
      .doc(expedienteId)
      .update({ actualizacion: quedan.length ? { ...exp.actualizacion, slots: quedan } : null });
  }
  await logActivity({
    expedienteId,
    tipo: `documento_${decision}`,
    nivel: decision === "rechazado" ? "aviso" : "info",
    mensaje: `${decision === "pendiente" ? "Se quitó la revisión de" : `Se marcó como ${decision}`} ${slotId}${motivo ? `: ${motivo}` : ""}`,
    actor: actorAdmin(user),
  });
  await reevaluarExpediente(expedienteId);
  return { ok: true };
});

export const adminKycDevolver = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, comentario, reabrirTodo } = parse(
    z.object({
      expedienteId: z.string(),
      comentario: z.string().trim().max(2000).default(""),
      reabrirTodo: z.boolean().default(false),
    }),
    request.data,
  );
  const { exp } = await porId(expedienteId);
  if (!["en_revision", "aprobado", "contrato_rechazado"].includes(exp.estado))
    throw new HttpsError("failed-precondition", "Solo se devuelve un expediente que está en revisión.");
  const docs = await cargarDocumentos(expedienteId);
  const catalogo = await cargarCatalogo();
  const defs = new Map(catalogo.documentos.map((d) => [d.id, d]));
  const rechazados = [...docs.values()].filter((d) => d.estado === "rechazado");
  if (!rechazados.length && !reabrirTodo)
    throw new HttpsError(
      "failed-precondition",
      "Rechaza al menos un documento (con su motivo) o reabre todo el expediente.",
    );
  await expedientes()
    .doc(expedienteId)
    .update({
      estado: reabrirTodo ? "en_captura" : "observado",
      comentarioLegal: comentario,
      slotsObservados: rechazados.map((d) => d.slotId),
      tokenVenceEl:
        exp.tokenVenceEl.toMillis() < Date.now() + 7 * 864e5 ? await venceEnDias() : exp.tokenVenceEl,
      actualizadoEl: FieldValue.serverTimestamp(),
    });
  const items = rechazados.map(
    (d) =>
      `${defs.get(d.documentoId)?.nombre ?? d.documentoId}${d.personaNombre ? ` (${d.personaNombre})` : ""}: ${d.revision?.motivo ?? ""}`,
  );
  const correo = await observaciones({
    nombre: exp.contacto.nombre.split(" ")[0],
    tienda: tiendaParaConcesionario(exp),
    url: urlFormulario(exp.formToken),
    items: items.length ? items : ["Revisa y completa tu expediente."],
    comentario: comentario || undefined,
  });
  const enviado = await enviarYRegistrar(expedienteId, "observaciones", correo, exp.contacto.email);
  const w = await avisarPorWhatsapp(expedienteId, exp, "observaciones", urlFormulario(exp.formToken));
  await logActivity({
    expedienteId,
    tipo: "expediente_devuelto",
    nivel: "aviso",
    mensaje: `Se devolvió el expediente con ${rechazados.length} documento(s) por corregir${comentario ? `: ${comentario}` : ""}`,
    actor: actorAdmin(user),
  });
  return { correoEnviado: enviado, whatsappEnviado: w.enviado, whatsappAviso: w.aviso, whatsappEnEspera: w.enEspera };
});

export const adminKycAprobar = onCall({ ...OPCIONES, timeoutSeconds: 300 }, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, comentario } = parse(
    z.object({ expedienteId: z.string(), comentario: z.string().trim().max(2000).optional() }),
    request.data,
  );
  const { exp } = await porId(expedienteId);
  if (exp.estado !== "en_revision")
    throw new HttpsError("failed-precondition", "Solo se aprueba un expediente en revisión.");
  const r = await reevaluarExpediente(expedienteId);
  if (r.faltanPreguntas.length || r.faltanDocumentos.length)
    throw new HttpsError(
      "failed-precondition",
      `Falta: ${[...r.faltanPreguntas, ...r.faltanDocumentos].slice(0, 8).join(", ")}`,
    );
  const docs = await cargarDocumentos(expedienteId);
  if ([...docs.values()].some((d) => d.estado === "procesando"))
    throw new HttpsError("failed-precondition", "Hay documentos que todavía se están leyendo.");
  const catalogo = await cargarCatalogo();
  const aplicables = new Set(
    slotsAplicables(catalogo, exp.tipoPersona!, exp.respuestas).map((s) => s.slotId),
  );
  const batch = db.batch();
  for (const d of docs.values()) {
    if (!aplicables.has(d.slotId) || d.estado === "aprobado") continue;
    if (d.estado === "rechazado")
      throw new HttpsError(
        "failed-precondition",
        "Hay documentos rechazados: devuelve el expediente para que los corrijan.",
      );
    batch.update(expedientes().doc(expedienteId).collection("documentos").doc(d.slotId), {
      estado: "aprobado",
      revision: { decision: "aprobado", motivo: "", por: porAdmin(user), el: Timestamp.now() },
    });
  }
  batch.update(expedientes().doc(expedienteId), {
    estado: "aprobado",
    aprobadoEl: FieldValue.serverTimestamp(),
    aprobadoPor: porAdmin(user),
    ...(comentario ? { comentarioLegal: comentario } : {}),
    actualizadoEl: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  await logActivity({
    expedienteId,
    tipo: "expediente_aprobado",
    nivel: "exito",
    mensaje: `Legal aprobó el expediente (${r.resumen.semaforo})${comentario ? `: ${comentario}` : ""}`,
    actor: actorAdmin(user),
  });
  await reevaluarExpediente(expedienteId);

  let drive: { carpetaUrl: string; archivos: number } | null = null;
  let driveError: string | null = null;
  if (driveConfigurado()) {
    try {
      drive = await archivarEnDrive(expedienteId);
      await logActivity({
        expedienteId,
        tipo: "drive_archivado",
        mensaje: `Se guardaron ${drive.archivos} documentos en Drive`,
        actor: actorAdmin(user),
        datos: { carpetaUrl: drive.carpetaUrl },
      });
    } catch (err) {
      driveError = err instanceof Error ? err.message : String(err);
      await logActivity({
        expedienteId,
        tipo: "drive_fallo",
        nivel: "error",
        mensaje: `No se pudieron guardar los documentos en Drive: ${driveError}`,
        actor: actorAdmin(user),
      });
    }
  }
  return { ok: true, drive, driveError };
});

export const adminKycReintentarDrive = onCall({ ...OPCIONES, timeoutSeconds: 300 }, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const r = await archivarEnDrive(expedienteId);
  await logActivity({
    expedienteId,
    tipo: "drive_archivado",
    mensaje: `Se guardaron ${r.archivos} documentos en Drive`,
    actor: actorAdmin(user),
  });
  return r;
});

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  return r.data;
}
