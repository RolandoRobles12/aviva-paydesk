import { onCall, HttpsError } from "firebase-functions/v2/https";
import { z } from "zod";
import { assertAdmin } from "../../auth/adminGuard";
import { FieldValue } from "../../kyc/lib/db";
import { actorAdmin } from "../../kyc/actor";
import { logActivity } from "../../kyc/lib/activityLog";
import { expedientes, nombreTienda, porId } from "../../kyc/expedientes/repository";
import type { FirmanteZapSign } from "../../kyc/expedientes/types";
import { VARIABLES } from "../../kyc/convenio/variables";
import { agregarFirmante, crearDocumento, simularFirmaCompleta } from "../../kyc/convenio/zapsign";
import { mandarLinkFirma, prepararContrato, sincronizar } from "../../kyc/convenio/firma";
import { urlFormulario } from "../../kyc/correos/notify";
import { avisarPorWhatsapp } from "../../kyc/whatsapp";

/**
 * El paso del convenio: Legal ve la Carátula (lo que capturó el concesionario
 * y lo que se leyó del acta y el poder), corrige lo que haga falta y la manda
 * a ZapSign. Cualquier admin. La configuración (plantillas, firmantes de
 * Aviva, ambiente) es de super admins, en kycConfig.ts.
 */
const OPCIONES = {
  region: "us-central1",
  secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN", "ZAPSIGN_API_TOKEN", "HUBSPOT_PRIVATE_APP_TOKEN"],
};

export const adminKycVistaConvenio = onCall(OPCIONES, async (request) => {
  assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const p = await prepararContrato(expedienteId);
  const problemas = [
    ...p.faltantes.map((f) => `Falta el valor de "${f}".`),
    ...(p.firmantes.some((f) => f.rol === "concesionario")
      ? []
      : ["No hay firmantes del concesionario con nombre y correo."]),
    ...(p.firmantes.some((f) => f.rol === "aviva")
      ? []
      : ["Configura quién firma por Aviva (Configuración → Convenio y firmantes)."]),
    ...(p.cfg.ambiente !== "simulado" && !p.plantilla
      ? [`Falta el ID de la plantilla de ZapSign del modelo ${p.exp.modelo}.`]
      : []),
  ];
  return {
    variables: VARIABLES.map((v) => ({
      ...v,
      calculado: p.calculadas[v.id],
      valor: p.finales[v.id],
      editado: !!p.exp.contrato?.variables?.[v.id],
    })),
    firmantes: p.firmantes,
    ambiente: p.cfg.ambiente,
    modelo: p.exp.modelo,
    problemas,
    zapsign: p.exp.contrato?.zapsign ?? null,
  };
});

export const adminKycGuardarConvenio = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, variables } = parse(
    z.object({ expedienteId: z.string(), variables: z.record(z.string(), z.string().max(4000)) }),
    request.data,
  );
  const { exp } = await porId(expedienteId);
  if (["contrato_enviado", "firmado"].includes(exp.estado))
    throw new HttpsError("failed-precondition", "El convenio ya se envió a firma.");
  const validas = new Set<string>(VARIABLES.map((v) => v.id));
  const limpias = Object.fromEntries(
    Object.entries(variables).filter(([k, v]) => validas.has(k) && v.trim()),
  );
  await expedientes()
    .doc(expedienteId)
    .update({ "contrato.variables": limpias, actualizadoEl: FieldValue.serverTimestamp() });
  await logActivity({
    expedienteId,
    tipo: "contrato_variables",
    mensaje: `Legal corrigió datos del convenio: ${Object.keys(limpias).join(", ") || "ninguno (se usan los calculados)"}`,
    actor: actorAdmin(user),
  });
  return { ok: true };
});

export const adminKycEnviarConvenio = onCall({ ...OPCIONES, timeoutSeconds: 120 }, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const p = await prepararContrato(expedienteId);
  if (!["aprobado", "contrato_rechazado"].includes(p.exp.estado))
    throw new HttpsError("failed-precondition", "Primero Legal debe aprobar el expediente.");
  const concesionario = p.firmantes.filter((f) => f.rol === "concesionario");
  const aviva = p.firmantes.filter((f) => f.rol === "aviva");
  if (p.faltantes.length)
    throw new HttpsError("failed-precondition", `Faltan datos del convenio: ${p.faltantes.join(", ")}.`);
  if (!concesionario.length || !aviva.length)
    throw new HttpsError("failed-precondition", "Faltan firmantes del concesionario o de Aviva.");
  if (p.cfg.ambiente !== "simulado" && !p.plantilla)
    throw new HttpsError("failed-precondition", `Falta la plantilla de ZapSign del modelo ${p.exp.modelo}.`);

  const [primero, ...resto] = p.firmantes;
  const doc = await crearDocumento(p.cfg, {
    templateId: p.plantilla,
    externalId: expedienteId,
    carpeta: `${p.cfg.carpetaZapSign.replace(/\/+$/, "")}/${nombreTienda(p.exp)}`,
    primerFirmante: primero,
    variables: p.finales,
  });
  const signers = [doc.signers[0]];
  for (const [i, f] of resto.entries())
    signers.push(await agregarFirmante(p.cfg, doc.token, { ...f, externalId: `${expedienteId}-${i + 1}` }));
  const firmantes: FirmanteZapSign[] = p.firmantes.map((f, i) => ({
    ...f,
    token: signers[i].token,
    signUrl: signers[i].sign_url,
    estado: signers[i].status,
    firmadoEl: null,
  }));

  await expedientes()
    .doc(expedienteId)
    .update({
      estado: "contrato_enviado",
      "contrato.zapsign": {
        docToken: doc.token,
        ambiente: p.cfg.ambiente,
        firmantes,
        estado: doc.status,
        creadoEl: new Date().toISOString(),
      },
      "contrato.variablesEnviadas": p.finales,
      "contrato.enviadoEl": FieldValue.serverTimestamp(),
      actualizadoEl: FieldValue.serverTimestamp(),
    });
  await logActivity({
    expedienteId,
    tipo: "contrato_enviado",
    nivel: "exito",
    mensaje: `Se envió el convenio (${p.exp.modelo}) a firma en ZapSign (${p.cfg.ambiente}) a ${firmantes.map((f) => f.nombre).join(", ")}`,
    actor: actorAdmin(user),
    datos: { docToken: doc.token },
  });

  // Signing links: from Aviva's mailbox unless ZapSign sends them. With signing order,
  // the store signers get theirs now and Aviva's signers when the store has signed.
  if (!p.cfg.correosZapSign) {
    const ahora = p.cfg.ordenFirmas ? firmantes.filter((f) => f.rol === "concesionario") : firmantes;
    for (const f of ahora) await mandarLinkFirma(expedienteId, p.exp, f);
  }
  // Por WhatsApp, al contacto: su liga de firma si él firma; si no, la de su formulario (los firmantes reciben la suya por correo).
  const propia = firmantes.find((f) => f.rol === "concesionario" && f.email.trim().toLowerCase() === p.exp.contacto.email.trim().toLowerCase());
  const w = await avisarPorWhatsapp(expedienteId, p.exp, "convenio", propia?.signUrl || urlFormulario(p.exp.formToken));
  return {
    docToken: doc.token,
    firmantes: firmantes.map(({ nombre, email, rol, signUrl }) => ({ nombre, email, rol, signUrl })),
    whatsappEnviado: w.enviado,
    whatsappAviso: w.aviso,
    whatsappEnEspera: w.enEspera,
  };
});

export const adminKycSincronizarConvenio = onCall({ ...OPCIONES, timeoutSeconds: 120 }, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  return { resultado: await sincronizar(expedienteId, actorAdmin(user)) };
});

/** Simulated mode only: everyone signs, so the end of the flow can be tested. */
export const adminKycSimularFirma = onCall({ ...OPCIONES, timeoutSeconds: 120 }, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const { exp } = await porId(expedienteId);
  const zs = exp.contrato?.zapsign;
  if (!zs || zs.ambiente !== "simulado")
    throw new HttpsError("failed-precondition", "Solo disponible en modo simulado.");
  await simularFirmaCompleta(zs.docToken);
  return { resultado: await sincronizar(expedienteId, actorAdmin(user)) };
});

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  return r.data;
}
