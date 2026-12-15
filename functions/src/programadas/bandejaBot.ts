import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import { leerConfig } from "../bandeja/config";
import { sincronizarBandeja } from "../bandeja/sync";
import { atenderPendientes } from "../bandeja/bot";

/**
 * Cada minuto, con el bot de expedientes prendido: trae lo nuevo de la bandeja de
 * HubSpot (aunque nadie la tenga abierta) y el bot contesta lo que llegó. Con el bot
 * apagado no hace nada: la bandeja se sigue sincronizando solo mientras alguien la ve.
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
    if (!cfg.botActivo) return;
    try {
      await sincronizarBandeja(cfg, 20);
    } catch (err) {
      logger.error("bandejaBot: falló la sincronización; se atiende lo que ya está guardado", err);
    }
    const r = await atenderPendientes(cfg);
    if (r.atendidas) logger.info(`bandejaBot: ${r.atendidas} conversación(es) atendidas`);
  },
);
