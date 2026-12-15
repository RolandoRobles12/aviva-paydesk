import { onRequest } from "firebase-functions/v2/https";
import { db, Timestamp } from "../../kyc/lib/db";
import { COL, KYC } from "../../kyc/config";
import { SISTEMA } from "../../kyc/lib/activityLog";
import { expedientes } from "../../kyc/expedientes/repository";
import { mismoSecreto, sincronizar } from "../../kyc/convenio/firma";

/**
 * ZapSign webhook (Configuración → Integraciones → Webhooks in ZapSign), registered with
 * the header "Authorization: Bearer <ZAPSIGN_WEBHOOK_SECRET>" — ZapSign signs nothing
 * else. Answers 200 to anything it accepted, or ZapSign retries and duplicates.
 */
export const kycZapsignWebhook = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 300,
    secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN", "ZAPSIGN_API_TOKEN", "ZAPSIGN_WEBHOOK_SECRET", "HUBSPOT_PRIVATE_APP_TOKEN"],
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }
    const secreto = KYC.zapsignWebhookSecret;
    const header = String(req.headers.authorization ?? "");
    if (!secreto || !mismoSecreto(header, `Bearer ${secreto}`)) {
      res.status(401).send("Unauthorized");
      return;
    }
    const body = (req.body ?? {}) as {
      event_type?: string;
      token?: string;
      external_id?: string;
      rejected_reason?: string;
    };
    const evento = String(body.event_type ?? "");
    const docToken = String(body.token ?? "");
    try {
      if (!docToken) {
        res.status(200).send("ignored");
        return;
      }
      const snap = await expedientes().where("contrato.zapsign.docToken", "==", docToken).limit(1).get();
      if (snap.empty) {
        res.status(200).send("unknown document");
        return;
      }
      const expedienteId = snap.docs[0].id;
      await db
        .collection(COL.expedientes)
        .doc(expedienteId)
        .collection("webhooks")
        .add({ evento, recibidoEl: Timestamp.now() });
      const resultado = await sincronizar(expedienteId, SISTEMA, evento, body.rejected_reason);
      res.status(200).json({ ok: true, resultado });
    } catch (err) {
      console.error("[zapsign] error al procesar el webhook", evento, docToken, err);
      // 500 so ZapSign retries: the sync is idempotent.
      res.status(500).send("error");
    }
  },
);
