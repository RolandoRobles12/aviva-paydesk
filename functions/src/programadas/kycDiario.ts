import { onSchedule } from "firebase-functions/v2/scheduler";
import { configRef, db, FieldValue, Timestamp } from "../kyc/lib/db";
import { COL, CONFIG } from "../kyc/config";
import { cargarCatalogo } from "../kyc/catalogo/catalog";
import { mexicoDateIso, fechaCorta } from "../kyc/lib/mexicoTime";
import { logActivity, SISTEMA } from "../kyc/lib/activityLog";
import { sumarDias } from "../kyc/reglas/dates";
import { enviarYRegistrar, urlFormulario } from "../kyc/correos/notify";
import { porVencer, recordatorio, venceAntesDeFirmar } from "../kyc/correos/templates";
import { cargarDocumentos, reevaluarExpediente } from "../kyc/expedientes/evaluate";
import { nombreTienda, nuevoToken, venceEnDias } from "../kyc/expedientes/repository";
import { tiendaParaConcesionario } from "../kyc/expedientes/folio";
import { clavesDeAviso, hayAvisoNuevo, lineaVencimiento, vencimientosHasta } from "../kyc/expedientes/vigencias";
import { avisarPorWhatsapp } from "../kyc/whatsapp";
import { EDITABLE_POR_CONCESIONARIO, type EstadoExpediente, type Expediente } from "../kyc/expedientes/types";

/**
 * Every morning (Mexico City):
 * 1. Expiry watch on open expedientes (not signed yet): a dated document (the SAT
 *    opinion, the CSF, the proof of address) or an ID that lapses within the notice
 *    window would stop the signing. The store hears once when it enters the window
 *    and once more if it lapses; Legal sees it on the expediente and in the log.
 * 2. Reminders to stores that have not sent their expediente (every N days).
 * 3. Expiry watch on signed stores: documents about to expire are listed on the
 *    expediente (vencimientos) and the store gets a fresh link to upload new versions.
 */
async function config() {
  const snap = await configRef(CONFIG.general).get();
  return {
    diasRecordatorio: Number(snap.data()?.diasRecordatorio ?? 5),
    diasAviso: Number(snap.data()?.diasAvisoVencimiento ?? 15),
  };
}

/** Not signed yet, not cancelled: a lapsed document would hold up (or invalidate) the signing. */
const ABIERTOS: EstadoExpediente[] = ["invitado", "en_captura", "observado", "en_revision", "aprobado", "contrato_enviado"];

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
    const limite = sumarDias(hoy, diasAviso);
    const catalogo = await cargarCatalogo();
    const defs = new Map(catalogo.documentos.map((d) => [d.id, d]));

    // 1. Open expedientes: documents that lapse before signing.
    const abiertos = await db.collection(COL.expedientes).where("estado", "in", ABIERTOS).get();
    for (const d of abiertos.docs) {
      const exp = d.data() as Expediente;
      // Expedientes from before `valido` existed get it on their first morning.
      if (exp.valido === undefined) await reevaluarExpediente(d.id, catalogo);
      const vencimientos = vencimientosHasta((await cargarDocumentos(d.id)).values(), defs, limite);
      const claves = clavesDeAviso(vencimientos, hoy);
      if (JSON.stringify(vencimientos) !== JSON.stringify(exp.vencimientos ?? []))
        await d.ref.update({ vencimientos });
      if (!hayAvisoNuevo(claves, exp.avisosVigencia)) {
        if (JSON.stringify(claves) !== JSON.stringify(exp.avisosVigencia ?? []))
          await d.ref.update({ avisosVigencia: claves });
        continue;
      }
      // Refresh the checks: the form and Legal see "vence el…" or "debe ser más reciente".
      await reevaluarExpediente(d.id, catalogo);
      const lineas = vencimientos.map((v) => lineaVencimiento(v, hoy, fechaCorta));
      const alConcesionario =
        EDITABLE_POR_CONCESIONARIO.includes(exp.estado) && exp.tokenVenceEl.toMillis() > Date.now();
      if (alConcesionario) {
        const url = urlFormulario(exp.formToken);
        const correo = await venceAntesDeFirmar({
          nombre: exp.contacto.nombre.split(" ")[0],
          tienda: tiendaParaConcesionario(exp),
          url,
          documentos: lineas,
          delSat: vencimientos.some((v) => !!defs.get(v.documentoId)?.comoObtener?.pasos.length),
        });
        await enviarYRegistrar(d.id, "vence_antes_de_firmar", correo, exp.contacto.email);
        await avisarPorWhatsapp(d.id, exp, "vence_antes_de_firmar", url);
      }
      await d.ref.update({
        avisosVigencia: claves,
        // The store just heard from us: no generic reminder today.
        ...(alConcesionario ? { ultimoRecordatorioEl: FieldValue.serverTimestamp() } : {}),
      });
      await logActivity({
        expedienteId: d.id,
        tipo: "vencimientos",
        nivel: "aviso",
        mensaje: alConcesionario
          ? `${vencimientos.length} documento(s) vencen antes de la firma; se avisó al concesionario`
          : `${vencimientos.length} documento(s) vencen antes de la firma: pide una versión reciente antes de firmar`,
        actor: SISTEMA,
        datos: { vencimientos },
      });
    }

    // 2. Reminders.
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

    // 3. Signed expedientes: keep them up to date.
    const firmados = await db.collection(COL.expedientes).where("estado", "==", "firmado").get();
    for (const d of firmados.docs) {
      const exp = d.data() as Expediente & { avisoVencimientoEl?: Timestamp };
      if (exp.valido === undefined) await reevaluarExpediente(d.id, catalogo);
      const vencimientos = vencimientosHasta((await cargarDocumentos(d.id)).values(), defs, limite);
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
        documentos: vencimientos.map((v) => lineaVencimiento(v, hoy, fechaCorta)),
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
