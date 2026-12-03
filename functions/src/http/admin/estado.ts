import { onCall } from "firebase-functions/v2/https";
import { assertSuperAdmin } from "../../auth/adminGuard";
import { getFieldDictionaryFresh } from "../../firestore/fieldDictionaryRepository";
import { getSyncEstado } from "../../firestore/syncEstadoRepository";
import { getNotificacionesConfigFresh } from "../../firestore/notificacionesRepository";
import { getOcrConfigFresh } from "../../firestore/ocrConfigRepository";
import { getDealsConRevisionPendiente } from "../../firestore/dealsRepository";
import { camposSinMapear } from "../../programadas/revisionDiaria";
import { getRemitente } from "../../firestore/correoRepository";

/**
 * Lo que un super admin necesita para saber si Paydesk está sano, en un
 * solo lugar: campos sin mapear, cómo va la sincronización periódica, la
 * bandeja de revisión y si los avisos están prendidos.
 */
export const adminEstadoSistema = onCall({ region: "us-central1" }, async (request) => {
  assertSuperAdmin(request);

  const [diccionario, sync, notif, ocr, cot, comp, remitente] = await Promise.all([
    getFieldDictionaryFresh(),
    getSyncEstado(),
    getNotificacionesConfigFresh(),
    getOcrConfigFresh(),
    getDealsConRevisionPendiente("cotizacion"),
    getDealsConRevisionPendiente("comprobante"),
    getRemitente(),
  ]);

  const subidas = [
    ...cot.map((d) => d.cotizacionRevision?.subidoEn),
    ...comp.map((d) => d.comprobanteRevision?.subidoEn),
  ].filter((v): v is string => Boolean(v));
  const masAntigua = subidas.length ? Math.min(...subidas.map((s) => Date.parse(s))) : null;

  return {
    camposSinMapear: camposSinMapear(diccionario),
    sync,
    revisiones: {
      pendientes: subidas.length,
      masAntiguaHoras: masAntigua === null ? null : Math.floor((Date.now() - masAntigua) / 3_600_000),
    },
    notificaciones: {
      activo: notif.activo,
      destinos: notif.destinos.length,
      recordatorioHoras: notif.recordatorioHoras,
    },
    verificacion: ocr,
    correo: remitente ? { email: remitente.email, error: remitente.error } : null,
  };
});
