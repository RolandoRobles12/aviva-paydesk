import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { assertAdmin, assertSuperAdmin } from "../../auth/adminGuard";
import {
  EVENTOS_NOTIFICACION,
  esEvento,
  getNotificacionesConfigFresh,
  setNotificacionesConfig,
  type DestinoNotificacion,
  type NotificacionesConfig,
} from "../../firestore/notificacionesRepository";
import { enviarPrueba, reenviarAvisoDesembolso } from "../../notificaciones/notificar";
import { explicarErrorSlack } from "../../notificaciones/slack";

export const adminGetNotificaciones = onCall({ region: "us-central1" }, async (request) => {
  assertSuperAdmin(request);
  return { config: await getNotificacionesConfigFresh(), eventos: EVENTOS_NOTIFICACION };
});

const CANAL_RE = /^(#[a-z0-9_-]{1,80}|[CG][A-Z0-9]{6,})$/;
const USUARIO_RE = /^([^\s@]+@[^\s@]+\.[^\s@]+|[UW][A-Z0-9]{6,})$/;

export function validarDestino(d: Partial<DestinoNotificacion>): DestinoNotificacion {
  const valor = typeof d.valor === "string" ? d.valor.trim() : "";
  if (typeof d.id !== "string" || !d.id) {
    throw new HttpsError("invalid-argument", "Destino sin id.");
  }
  if (d.tipo === "canal") {
    if (!CANAL_RE.test(valor)) {
      throw new HttpsError(
        "invalid-argument",
        `"${valor}" no es un canal válido. Usa #nombre-del-canal o su ID (C0123ABC).`,
      );
    }
  } else if (d.tipo === "usuario") {
    if (!USUARIO_RE.test(valor)) {
      throw new HttpsError(
        "invalid-argument",
        `"${valor}" no es un usuario válido. Usa su correo de Slack o su ID (U0123ABC).`,
      );
    }
  } else {
    throw new HttpsError("invalid-argument", "Tipo de destino inválido.");
  }
  const eventos = Array.isArray(d.eventos) ? [...new Set(d.eventos.filter(esEvento))] : [];
  // Solo el correo se normaliza: los IDs de Slack (U0123ABC) distinguen
  // mayúsculas y en minúsculas ya no existen.
  const normalizado = d.tipo === "usuario" && valor.includes("@") ? valor.toLowerCase() : valor;
  return { id: d.id, tipo: d.tipo, valor: normalizado, eventos };
}

export const adminSetNotificaciones = onCall<{ config?: Partial<NotificacionesConfig> }>(
  { region: "us-central1" },
  async (request) => {
    const admin = assertSuperAdmin(request);
    const config = request.data?.config;
    if (!config || !Array.isArray(config.destinos)) {
      throw new HttpsError("invalid-argument", "config es requerido.");
    }
    if (config.destinos.length > 30) {
      throw new HttpsError("invalid-argument", "Máximo 30 destinos.");
    }
    const horas = Number(config.recordatorioHoras ?? 4);
    if (!Number.isFinite(horas) || horas < 0 || horas > 168) {
      throw new HttpsError("invalid-argument", "El recordatorio debe ser de 0 a 168 horas.");
    }
    const limpio: NotificacionesConfig = {
      activo: config.activo === true,
      destinos: config.destinos.map(validarDestino),
      recordatorioHoras: horas,
    };
    await setNotificacionesConfig(limpio, admin.email ?? admin.uid);
    logger.info(`adminSetNotificaciones: actualizado por ${admin.email ?? admin.uid}`);
    return { ok: true };
  },
);

export const adminProbarNotificacion = onCall<{ destino?: Partial<DestinoNotificacion> }>(
  { region: "us-central1", secrets: ["SLACK_BOT_TOKEN"] },
  async (request) => {
    const admin = assertSuperAdmin(request);
    const destino = validarDestino({ ...request.data?.destino, id: "prueba", eventos: [] });
    try {
      await enviarPrueba(destino, admin.email ?? admin.uid);
      return { ok: true as const, mensaje: "Mensaje de prueba enviado." };
    } catch (err) {
      logger.warn("adminProbarNotificacion: falló", err);
      return { ok: false as const, mensaje: explicarErrorSlack(err) };
    }
  },
);

/**
 * Reenvía a Slack el aviso de "listo para desembolso" de una solicitud,
 * desde la vista de solicitudes de una tienda. Para cuando el aviso
 * automático no llegó; cualquier administrador puede, porque es parte del
 * día a día y no cambia ninguna configuración.
 */
export const adminReenviarAvisoDesembolso = onCall<{ dealId?: string }>(
  { region: "us-central1", secrets: ["SLACK_BOT_TOKEN", "HUBSPOT_PRIVATE_APP_TOKEN"] },
  async (request) => {
    const admin = assertAdmin(request);
    const dealId = typeof request.data?.dealId === "string" ? request.data.dealId.trim() : "";
    if (!dealId) throw new HttpsError("invalid-argument", "dealId es requerido.");
    const por = admin.email ?? admin.uid;
    try {
      const resultado = await reenviarAvisoDesembolso(dealId, por);
      logger.info(
        `adminReenviarAvisoDesembolso: deal ${dealId} por ${por}`,
        resultado.ok ? resultado.destinos : resultado.mensaje,
      );
      return resultado;
    } catch (err) {
      logger.error(`adminReenviarAvisoDesembolso: falló el deal ${dealId}`, err);
      return { ok: false as const, mensaje: explicarErrorSlack(err) };
    }
  },
);
