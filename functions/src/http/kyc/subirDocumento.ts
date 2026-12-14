import { onRequest, type Request } from "firebase-functions/v2/https";
import type { Response } from "express";
import { logger } from "firebase-functions/v2";
import { exigirAppCheckHttp, AppCheckError } from "../../auth/appCheck";
import { esLimiteExcedido, limitar, MENSAJE_LIMITE } from "../../auth/rateLimit";
import { verifyBearerToken } from "../../auth/requestAuth";
import { parseMultipart } from "../multipart";
import { ArchivosInvalidosError, unirArchivos } from "../unirArchivos";
import { alertar } from "../../notificaciones/alertas";
import { db } from "../../kyc/lib/db";
import { COL } from "../../kyc/config";
import { CONCESIONARIO } from "../../kyc/lib/activityLog";
import { editable, porId, porToken } from "../../kyc/expedientes/repository";
import type { DocumentoSubido, Expediente } from "../../kyc/expedientes/types";
import { procesarSubida, SlotInvalidoError } from "../../kyc/subida";
import { vistaFormulario } from "./publico";

const OPCIONES = {
  region: "us-central1",
  secrets: ["ANTHROPIC_API_KEY", "SLACK_BOT_TOKEN"],
  cors: true,
  // Un acta de 40 páginas puede tardar en leerse; se suma a Storage y Firestore.
  timeoutSeconds: 540,
  memory: "1GiB" as const,
};
const SLOT = /^[a-z0-9_]+(__\d+)?$/;
const MAX_BYTES = 30 * 1024 * 1024;

async function responderError(res: Response, err: unknown, funcion: string): Promise<void> {
  if (err instanceof AppCheckError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (esLimiteExcedido(err)) {
    res.status(429).json({ error: MENSAJE_LIMITE });
    return;
  }
  if (err instanceof ArchivosInvalidosError || err instanceof SlotInvalidoError) {
    res.status(400).json({ error: err.message });
    return;
  }
  const status = (err as { httpErrorCode?: { status?: number } })?.httpErrorCode?.status;
  if (status && status < 500) {
    res.status(status).json({ error: (err as Error).message });
    return;
  }
  logger.error(`${funcion}: failed`, err);
  await alertar("subida", "Falló la subida de un documento KYC", err);
  res.status(500).json({ error: "No pudimos guardar el documento. Intenta de nuevo en unos minutos." });
}

async function leerArchivo(req: Request) {
  const { fields, files } = await parseMultipart(req);
  if (!files.length) throw new ArchivosInvalidosError("Selecciona al menos un archivo.");
  const archivo = await unirArchivos(files);
  if (archivo.buffer.length > MAX_BYTES) throw new ArchivosInvalidosError("El archivo pesa más de 30 MB.");
  if (!SLOT.test(fields.slotId ?? "")) throw new ArchivosInvalidosError("Falta el documento.");
  return {
    fields,
    archivo: {
      fileName: archivo.fileName,
      mimeType: archivo.mimeType ?? "application/octet-stream",
      buffer: archivo.buffer,
    },
  };
}

/**
 * Subida del concesionario: multipart con `token`, `slotId` y uno o varios
 * archivos (los dos lados de la INE se unen en un PDF, como en las
 * cotizaciones). Responde con el formulario actualizado.
 */
export const kycSubirDocumento = onRequest(OPCIONES, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("Method Not Allowed");
    return;
  }
  try {
    await exigirAppCheckHttp(req);
    const { fields, archivo } = await leerArchivo(req);
    // Cada subida es una llamada a Claude: 40 por hora por expediente sobra para uno real.
    await limitar("kyc_subida", fields.token ?? "sin-token", { max: 40, ventanaSeg: 3600 });
    const { id, exp } = await porToken(fields.token);
    if (!editable(exp, fields.slotId)) {
      res.status(409).json({ error: "El expediente ya no acepta cambios." });
      return;
    }
    if (exp.estado === "observado") {
      const actual = (
        await db.collection(COL.expedientes).doc(id).collection("documentos").doc(fields.slotId).get()
      ).data() as DocumentoSubido | undefined;
      const observado = (exp.slotsObservados ?? []).includes(fields.slotId) || actual?.estado === "rechazado";
      if (actual && !observado) {
        res.status(409).json({ error: "Solo puedes reemplazar los documentos que Legal te pidió corregir." });
        return;
      }
    }
    await procesarSubida({ expedienteId: id, exp, slotId: fields.slotId, archivo, actor: CONCESIONARIO });
    const fresco = (await db.collection(COL.expedientes).doc(id).get()).data() as Expediente;
    res.status(200).json({ ok: true, vista: await vistaFormulario(id, fresco) });
  } catch (err) {
    await responderError(res, err, "kycSubirDocumento");
  }
});

/** Subida de un admin en nombre del concesionario (un documento que llegó por correo). */
export const adminKycSubirDocumento = onRequest(OPCIONES, async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).send("Method Not Allowed");
    return;
  }
  try {
    const auth = await verifyBearerToken(req);
    if (!auth?.admin) {
      res.status(401).json({ error: "Esta operación requiere una cuenta de administrador de Aviva." });
      return;
    }
    const { fields, archivo } = await leerArchivo(req);
    const { id, exp } = await porId(fields.expedienteId);
    if (
      ["contrato_enviado", "cancelado"].includes(exp.estado) ||
      (exp.estado === "firmado" && !editable(exp, fields.slotId))
    ) {
      res.status(409).json({ error: "El expediente ya no acepta documentos." });
      return;
    }
    const doc = await procesarSubida({
      expedienteId: id,
      exp,
      slotId: fields.slotId,
      archivo,
      actor: { tipo: "usuario", uid: auth.uid, email: auth.email ?? "" },
    });
    res.status(200).json({ ok: true, estado: doc.estado });
  } catch (err) {
    await responderError(res, err, "adminKycSubirDocumento");
  }
});
