import { HttpsError } from "firebase-functions/v2/https";
import * as crypto from "crypto";
import { bucket, FieldValue } from "../lib/db";
import { logActivity, type Actor } from "../lib/activityLog";
import { notificar } from "../../notificaciones/notificar";
import { cargarDocumentos } from "../expedientes/evaluate";
import { expedientes, nombreTienda, porId } from "../expedientes/repository";
import { prefijoArchivo } from "../expedientes/folio";
import type { DocumentoSubido, Expediente, FirmanteZapSign } from "../expedientes/types";
import type { Extraccion } from "../ocr/schemas";
import { enviarYRegistrar, urlFormulario } from "../correos/notify";
import { avisarPorWhatsapp } from "../whatsapp";
import { firma, firmado } from "../correos/templates";
import { asegurarCarpetas, driveConfigurado, subirArchivo } from "../drive";
import { cargarContratoConfig } from "./config";
import { calcularVariables, firmantesConcesionario, variablesFinales } from "./variables";
import { descargar, obtenerDocumento, type ZsDoc } from "./zapsign";

/**
 * The agreement step: Legal previews the Carátula values (computed from the answers and
 * from what the OCR read in the deed and the power of attorney), corrects any, and sends
 * it to ZapSign. Signing status comes back through the webhook; we always re-read the
 * document from the API instead of trusting the webhook body.
 */
export function extraccion<T extends "acta_constitutiva" | "poder" | "licencia_funcionamiento">(
  docs: Map<string, DocumentoSubido>,
  documentoId: string,
): Extraccion<T> | null {
  const d = docs.get(documentoId);
  return d && d.estado !== "rechazado" && d.ocr?.extraido ? (d.ocr.extraido as Extraccion<T>) : null;
}

export async function prepararContrato(expedienteId: string) {
  const { exp } = await porId(expedienteId);
  if (!exp.tipoPersona)
    throw new HttpsError("failed-precondition", "El expediente no tiene tipo de persona.");
  const [docs, cfg] = await Promise.all([cargarDocumentos(expedienteId), cargarContratoConfig()]);
  const calculadas = calcularVariables({
    tipoPersona: exp.tipoPersona,
    respuestas: exp.respuestas,
    numeroTienda: exp.numeroTienda,
    acta: extraccion<"acta_constitutiva">(docs, "acta_constitutiva"),
    poder: extraccion<"poder">(docs, "poder_representante"),
    licencia: extraccion<"licencia_funcionamiento">(docs, "licencia_funcionamiento"),
    lugarFirmaDefault: cfg.lugarFirmaDefault,
  });
  const { finales, faltantes } = variablesFinales(calculadas, exp.contrato?.variables);
  const firmantes = [
    ...firmantesConcesionario(exp.tipoPersona, exp.respuestas),
    ...cfg.firmantesAviva.map((f) => ({ ...f, rol: "aviva" as const })),
  ];
  const plantilla = cfg.plantillas[exp.modelo];
  return { exp, cfg, calculadas, finales, faltantes, firmantes, plantilla };
}

export async function mandarLinkFirma(expedienteId: string, exp: Expediente, f: FirmanteZapSign) {
  const correo = await firma({ nombre: f.nombre.split(" ")[0], tienda: nombreTienda(exp), url: f.signUrl });
  await enviarYRegistrar(expedienteId, "firma", correo, f.email);
  await expedientes()
    .doc(expedienteId)
    .update({ [`contrato.linksEnviados.${f.token}`]: new Date().toISOString() });
}

/**
 * Reads the ZapSign document and brings the expediente up to date: signer statuses,
 * Aviva's links once the store signed, and on completion the signed PDF (Storage, Drive
 * and email). Idempotent: the webhook can call it as many times as ZapSign retries.
 */
export async function sincronizar(
  expedienteId: string,
  actor: Actor,
  evento?: string,
  motivo?: string,
): Promise<string> {
  const { exp } = await porId(expedienteId);
  const zs = exp.contrato?.zapsign;
  if (!zs) return "sin_contrato";
  if (exp.estado === "firmado") return "firmado";
  const cfg = await cargarContratoConfig();
  const doc: ZsDoc = await obtenerDocumento(
    { ...cfg, ambiente: zs.ambiente as typeof cfg.ambiente },
    zs.docToken,
  );
  const porToken = new Map(doc.signers.map((s) => [s.token, s]));
  const firmantes = zs.firmantes.map((f) => ({
    ...f,
    estado: porToken.get(f.token)?.status ?? f.estado,
    firmadoEl: porToken.get(f.token)?.signed_at ?? f.firmadoEl ?? null,
  }));
  await expedientes()
    .doc(expedienteId)
    .update({ "contrato.zapsign.firmantes": firmantes, "contrato.zapsign.estado": doc.status });

  const rechazado =
    evento === "doc_refused" ||
    evento === "doc_expired" ||
    evento === "doc_deleted" ||
    /refus|recus|expir|cancel/i.test(doc.status);
  if (rechazado && doc.status !== "signed") {
    const razon =
      motivo ||
      {
        doc_refused: "Un firmante rechazó el convenio",
        doc_expired: "El documento venció sin firmarse",
        doc_deleted: "El documento se borró en ZapSign",
      }[evento ?? ""] ||
      `Estado ${doc.status}`;
    await expedientes()
      .doc(expedienteId)
      .update({
        estado: "contrato_rechazado",
        comentarioLegal: razon,
        actualizadoEl: FieldValue.serverTimestamp(),
      });
    await logActivity({ expedienteId, tipo: "contrato_rechazado", nivel: "error", mensaje: razon, actor });
    await notificar({
      evento: "kyc_firma_no_completada",
      expedienteId,
      tienda: nombreTienda(exp),
      motivo: razon,
    });
    return "rechazado";
  }

  // With signing order: when every store signer is done, send Aviva's signers their links.
  if (!cfg.correosZapSign && cfg.ordenFirmas) {
    const tiendaLista = firmantes
      .filter((f) => f.rol === "concesionario")
      .every((f) => f.estado === "signed");
    const enviados = ((exp.contrato as Record<string, unknown> | undefined)?.linksEnviados ?? {}) as Record<
      string,
      string
    >;
    if (tiendaLista)
      for (const f of firmantes.filter(
        (x) => x.rol === "aviva" && x.estado !== "signed" && !enviados[x.token],
      ))
        await mandarLinkFirma(expedienteId, exp, f);
  }

  if (doc.status !== "signed") return "pendiente";

  let archivo: string | undefined;
  let pdf: Buffer | null = null;
  let driveArchivoId: string | undefined;
  if (doc.signed_file) {
    pdf = await descargar(doc.signed_file);
    archivo = `expedientes/${expedienteId}/convenio/convenio-firmado.pdf`;
    await bucket().file(archivo).save(pdf, { contentType: "application/pdf" });
    if (driveConfigurado()) {
      try {
        const carpetas = await asegurarCarpetas(exp);
        driveArchivoId = await subirArchivo(
          carpetas.convenioId,
          `${prefijoArchivo(exp)} - Convenio Aviva Construrama firmado.pdf`,
          "application/pdf",
          pdf,
        );
      } catch (err) {
        await logActivity({
          expedienteId,
          tipo: "drive_fallo",
          nivel: "error",
          mensaje: `No se pudo guardar el convenio firmado en Drive: ${err instanceof Error ? err.message : err}`,
          actor,
        });
      }
    }
  }
  await expedientes()
    .doc(expedienteId)
    .update({
      estado: "firmado",
      "contrato.firmadoEl": FieldValue.serverTimestamp(),
      ...(archivo ? { "contrato.archivoFirmado": archivo } : {}),
      ...(driveArchivoId ? { "contrato.driveArchivoId": driveArchivoId } : {}),
      actualizadoEl: FieldValue.serverTimestamp(),
    });
  await logActivity({
    expedienteId,
    tipo: "contrato_firmado",
    nivel: "exito",
    mensaje: `Todas las partes firmaron el convenio${archivo ? "" : " (modo simulado: sin PDF)"}`,
    actor,
  });
  const destinatarios = [
    ...new Set([
      exp.contacto.email,
      ...firmantes.filter((f) => f.rol === "concesionario").map((f) => f.email),
    ]),
  ];
  const correo = await firmado({ nombre: exp.contacto.nombre.split(" ")[0], tienda: nombreTienda(exp) });
  if (pdf)
    correo.adjuntos = [
      { nombre: `Convenio Aviva - ${prefijoArchivo(exp)}.pdf`, tipo: "application/pdf", contenido: pdf },
    ];
  await enviarYRegistrar(expedienteId, "firmado", correo, destinatarios);
  await avisarPorWhatsapp(expedienteId, exp, "firmado", urlFormulario(exp.formToken));
  await notificar({ evento: "kyc_convenio_firmado", expedienteId, tienda: nombreTienda(exp) });
  return "firmado";
}

export function mismoSecreto(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
