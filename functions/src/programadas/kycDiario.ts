import { onSchedule } from "firebase-functions/v2/scheduler";
import { configRef, db, FieldValue, Timestamp } from "../kyc/lib/db";
import { COL, CONFIG } from "../kyc/config";
import { cargarCatalogo } from "../kyc/catalogo/catalog";
import { mexicoDateIso, fechaCorta } from "../kyc/lib/mexicoTime";
import { logActivity, SISTEMA } from "../kyc/lib/activityLog";
import { finDeVigencia, sumarDias, venceEl, fechaIso } from "../kyc/reglas/dates";
import { enviarYRegistrar, urlFormulario } from "../kyc/correos/notify";
import { porVencer, recordatorio } from "../kyc/correos/templates";
import { cargarDocumentos, reevaluarExpediente } from "../kyc/expedientes/evaluate";
import { nombreTienda, nuevoToken, venceEnDias } from "../kyc/expedientes/repository";
import { tiendaParaConcesionario } from "../kyc/expedientes/folio";
import { avisarPorWhatsapp } from "../kyc/whatsapp";
import type { DocumentoSubido, Expediente } from "../kyc/expedientes/types";
import type { ExtraccionCualquiera } from "../kyc/ocr/schemas";

/**
 * Every morning (Mexico City):
 * 1. Reminders to stores that have not sent their expediente (every N days).
 * 2. Expiry watch on signed stores: the SAT opinion and other dated documents, and IDs.
 *    Documents about to expire are listed on the expediente (vencimientos) and the
 *    store gets a fresh link to upload new versions.
 */
async function config() {
  const snap = await configRef(CONFIG.general).get();
  return {
    diasRecordatorio: Number(snap.data()?.diasRecordatorio ?? 5),
    diasAviso: Number(snap.data()?.diasAvisoVencimiento ?? 15),
  };
}

function fechaDe(ex: ExtraccionCualquiera): string | null {
  const x = ex as Record<string, unknown>;
  return fechaIso(x.fechaEmision) ?? fechaIso(x.fechaDocumento) ?? null;
}

export const kycDiario = onSchedule(
  {
    schedule: "17 8 * * *",
    timeZone: "America/Mexico_City",
    timeoutSeconds: 540,
    region: "us-central1",
    secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN", "HUBSPOT_PRIVATE_APP_TOKEN"],
  },
  async () => {
    const { diasRecordatorio, diasAviso } = await config();
    const hoy = mexicoDateIso();
    const catalogo = await cargarCatalogo();
    const defs = new Map(catalogo.documentos.map((d) => [d.id, d]));

    if (diasRecordatorio > 0) {
      const pendientes = await db
        .collection(COL.expedientes)
        .where("estado", "in", ["invitado", "en_captura", "observado"])
        .get();
      for (const d of pendientes.docs) {
        const exp = d.data() as Expediente & { ultimoRecordatorioEl?: Timestamp };
        const ultimo = (exp.ultimoRecordatorioEl ?? exp.actualizadoEl ?? exp.creadoEl)?.toMillis?.() ?? 0;
        if (Date.now() - ultimo < diasRecordatorio * 864e5 || exp.tokenVenceEl.toMillis() < Date.now())
          continue;
        const r = await reevaluarExpediente(d.id, catalogo);
        const correo = await recordatorio({
          nombre: exp.contacto.nombre.split(" ")[0],
          tienda: tiendaParaConcesionario(exp),
          url: urlFormulario(exp.formToken),
          faltantes: [...r.faltanPreguntas, ...r.faltanDocumentos],
        });
        await enviarYRegistrar(d.id, "recordatorio_auto", correo, exp.contacto.email);
        await avisarPorWhatsapp(d.id, exp, "recordatorio", urlFormulario(exp.formToken));
        await d.ref.update({ ultimoRecordatorioEl: FieldValue.serverTimestamp() });
      }
    }

    const firmados = await db.collection(COL.expedientes).where("estado", "==", "firmado").get();
    const limite = sumarDias(hoy, diasAviso);
    for (const d of firmados.docs) {
      const exp = d.data() as Expediente & { avisoVencimientoEl?: Timestamp };
      const docs = await cargarDocumentos(d.id);
      const vencimientos: Array<{ slotId: string; documento: string; venceEl: string }> = [];
      for (const doc of docs.values() as Iterable<DocumentoSubido>) {
        const def = defs.get(doc.documentoId);
        const ex = doc.ocr?.extraido;
        if (!def || !ex) continue;
        let vence: string | null = null;
        if (def.vigenciaMeses) {
          const f = fechaDe(ex);
          if (f) vence = venceEl(f, def.vigenciaMeses);
        } else if (def.ocr === "identificacion") {
          vence = finDeVigencia((ex as { vigenciaHasta?: string | null }).vigenciaHasta);
        }
        if (vence && vence <= limite)
          vencimientos.push({
            slotId: doc.slotId,
            documento: `${def.nombre}${doc.personaNombre ? ` (${doc.personaNombre})` : ""}`,
            venceEl: vence,
          });
      }
      await d.ref.update({ vencimientos });
      const yaAvisado = exp.avisoVencimientoEl && Date.now() - exp.avisoVencimientoEl.toMillis() < 7 * 864e5;
      if (!vencimientos.length || yaAvisado) continue;
      // A fresh link for the update: the original one may have expired long ago.
      const token = exp.tokenVenceEl.toMillis() > Date.now() ? exp.formToken : nuevoToken();
      await d.ref.update({
        formToken: token,
        tokenVenceEl: await venceEnDias(),
        avisoVencimientoEl: FieldValue.serverTimestamp(),
        actualizacion: { slots: vencimientos.map((v) => v.slotId), abiertaEl: FieldValue.serverTimestamp() },
      });
      const correo = await porVencer({
        nombre: exp.contacto.nombre.split(" ")[0],
        tienda: nombreTienda(exp),
        url: urlFormulario(token),
        documentos: vencimientos.map(
          (v) => `${v.documento}: ${v.venceEl < hoy ? "venció" : "vence"} el ${fechaCorta(v.venceEl)}`,
        ),
      });
      await enviarYRegistrar(d.id, "por_vencer", correo, exp.contacto.email);
      await avisarPorWhatsapp(d.id, exp, "por_vencer", urlFormulario(token));
      await logActivity({
        expedienteId: d.id,
        tipo: "vencimientos",
        nivel: "aviso",
        mensaje: `${vencimientos.length} documento(s) por vencer`,
        actor: SISTEMA,
        datos: { vencimientos },
      });
    }
  },
);
