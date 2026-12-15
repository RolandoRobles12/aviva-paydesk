import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import { leerConfig } from "../bandeja/config";
import { sincronizarBandeja } from "../bandeja/sync";
import { atenderPendientes } from "../bandeja/bot";
import { entregarAvisosRecientes } from "../kyc/whatsapp";

/**
 * Cada minuto, con la bandeja configurada: trae lo nuevo de HubSpot (aunque nadie
 * la tenga abierta), le manda a cada tienda que acaba de escribir los avisos de su
 * expediente que esperaban la ventana de 24 h, y, con el asistente prendido, el bot
 * contesta lo que llegó.
 */
export const bandejaBot = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "America/Mexico_City",
    region: "us-central1",
    // Una subida por WhatsApp se lee con Claude, como las del formulario.
    timeoutSeconds: 540,
    memory: "1GiB",
    secrets: ["HUBSPOT_PRIVATE_APP_TOKEN", "ANTHROPIC_API_KEY", "SLACK_BOT_TOKEN"],
  },
  async () => {
    const cfg = await leerConfig();
    try {
      await sincronizarBandeja(cfg, 20);
    } catch (err) {
      logger.error("bandejaBot: falló la sincronización; se atiende lo que ya está guardado", err);
    }
    try {
      const n = await entregarAvisosRecientes(cfg);
      if (n) logger.info(`bandejaBot: ${n} aviso(s) en espera entregados por WhatsApp`);
    } catch (err) {
      logger.error("bandejaBot: falló la entrega de avisos en espera", err);
    }
    if (!cfg.botActivo) return;
    const r = await atenderPendientes(cfg);
    if (r.atendidas) logger.info(`bandejaBot: ${r.atendidas} conversación(es) atendidas`);
  },
);
