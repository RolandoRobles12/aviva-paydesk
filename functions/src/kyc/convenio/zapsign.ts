import * as crypto from "crypto";
import { db, FieldValue } from "../lib/db";
import { COL, KYC } from "../config";
import type { ContratoConfig } from "./config";

/**
 * ZapSign REST API (docs.zapsign.com.br). Flow: create the document from the DOCX
 * template of the agreement model (POST /api/v1/models/create-doc/, which takes ONE
 * signer: the first store signer), then add the rest with
 * POST /api/v1/docs/{token}/add-signer/ (other store signers, then Aviva). Status comes
 * from GET /api/v1/docs/{token}/; the webhook only tells us when to look.
 * In `simulado` the same calls are answered from Firestore (zapsign_simulado/), so the
 * whole flow can be tested before the account exists.
 */
const BASE = {
  sandbox: "https://sandbox.api.zapsign.com.br",
  produccion: "https://api.zapsign.com.br",
} as const;

export interface ZsSigner {
  token: string;
  sign_url: string;
  status: string; // new | link-opened | signed
  name: string;
  email: string;
  signed_at?: string | null;
}

export interface ZsDoc {
  token: string;
  status: string; // pending | signed (and refused / expired variants)
  external_id?: string;
  original_file?: string | null;
  signed_file?: string | null;
  signers: ZsSigner[];
  sandbox?: boolean;
}

export interface SignerInput {
  nombre: string;
  email: string;
  telefono?: string;
}

export class ZapSignError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

function telefonoMx(t?: string): { phone_country: string; phone_number: string } {
  const d = (t ?? "").replace(/\D/g, "");
  const n = d.length > 10 && d.startsWith("52") ? d.slice(2) : d;
  return { phone_country: n ? "52" : "", phone_number: n.slice(-10) };
}

async function call<T>(
  cfg: ContratoConfig,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<T> {
  if (cfg.ambiente === "simulado") throw new Error("call() no se usa en modo simulado");
  const token = KYC.zapsignApiToken;
  if (!token) throw new ZapSignError("Falta el secreto ZAPSIGN_API_TOKEN.");
  const res = await fetch(`${BASE[cfg.ambiente]}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await res.text();
  if (!res.ok) throw new ZapSignError(`ZapSign respondió ${res.status}: ${raw.slice(0, 500)}`, res.status);
  return (raw ? JSON.parse(raw) : {}) as T;
}

/** The body of create-doc. Exported for the tests: it is the contract with ZapSign. */
export function cuerpoCrearDocumento(
  cfg: ContratoConfig,
  o: {
    templateId: string;
    externalId: string;
    carpeta: string;
    primerFirmante: SignerInput;
    variables: Record<string, string>;
  },
) {
  const tel = telefonoMx(o.primerFirmante.telefono);
  return {
    template_id: o.templateId,
    signer_name: o.primerFirmante.nombre,
    signer_email: o.primerFirmante.email,
    ...(tel.phone_number
      ? { signer_phone_country: tel.phone_country, signer_phone_number: tel.phone_number }
      : {}),
    lang: "es",
    external_id: o.externalId,
    folder_path: o.carpeta.slice(0, 255),
    signature_order_active: cfg.ordenFirmas,
    send_automatic_email: cfg.correosZapSign,
    disable_signer_emails: false,
    brand_name: "Aviva",
    brand_primary_color: "#16B877",
    // ZapSign replaces "{{NAME}}" in the DOCX with each value; it rejects null for strings.
    data: Object.entries(o.variables).map(([k, v]) => ({ de: `{{${k}}}`, para: v ?? "" })),
  };
}

export function cuerpoAgregarFirmante(
  cfg: ContratoConfig,
  s: SignerInput & { externalId: string; testigo?: boolean },
) {
  const tel = telefonoMx(s.telefono);
  return {
    name: s.nombre,
    email: s.email,
    ...(tel.phone_number ? tel : {}),
    auth_mode: cfg.authMode,
    send_automatic_email: cfg.correosZapSign,
    lock_name: true,
    lock_email: true,
    external_id: s.externalId,
    ...(s.testigo ? { qualification: "witness" } : {}),
  };
}

export async function crearDocumento(
  cfg: ContratoConfig,
  o: {
    templateId: string;
    externalId: string;
    carpeta: string;
    primerFirmante: SignerInput;
    variables: Record<string, string>;
  },
): Promise<ZsDoc> {
  if (cfg.ambiente === "simulado") {
    const token = `sim-${crypto.randomBytes(8).toString("hex")}`;
    const doc: ZsDoc = {
      token,
      status: "pending",
      external_id: o.externalId,
      signed_file: null,
      signers: [simSigner(o.primerFirmante)],
      sandbox: true,
    };
    await db
      .collection(COL.zapsignSimulado)
      .doc(token)
      .set({ ...doc, variables: o.variables, creadoEl: FieldValue.serverTimestamp() });
    return doc;
  }
  return call<ZsDoc>(cfg, "POST", "/api/v1/models/create-doc/", cuerpoCrearDocumento(cfg, o));
}

export async function agregarFirmante(
  cfg: ContratoConfig,
  docToken: string,
  s: SignerInput & { externalId: string },
): Promise<ZsSigner> {
  if (cfg.ambiente === "simulado") {
    const signer = simSigner(s);
    await db
      .collection(COL.zapsignSimulado)
      .doc(docToken)
      .update({ signers: FieldValue.arrayUnion(signer) });
    return signer;
  }
  return call<ZsSigner>(
    cfg,
    "POST",
    `/api/v1/docs/${encodeURIComponent(docToken)}/add-signer/`,
    cuerpoAgregarFirmante(cfg, s),
  );
}

export async function obtenerDocumento(cfg: ContratoConfig, docToken: string): Promise<ZsDoc> {
  if (cfg.ambiente === "simulado" || docToken.startsWith("sim-")) {
    const snap = await db.collection(COL.zapsignSimulado).doc(docToken).get();
    if (!snap.exists) throw new ZapSignError("Documento simulado no encontrado.", 404);
    return snap.data() as ZsDoc;
  }
  return call<ZsDoc>(cfg, "GET", `/api/v1/docs/${encodeURIComponent(docToken)}/`);
}

function simSigner(s: SignerInput): ZsSigner {
  const token = `sim-${crypto.randomBytes(8).toString("hex")}`;
  return {
    token,
    sign_url: `https://sandbox.app.zapsign.com.br/verificar/${token}`,
    status: "new",
    name: s.nombre,
    email: s.email,
    signed_at: null,
  };
}

/** Simulated mode only: marks every signer (and the document) as signed. */
export async function simularFirmaCompleta(docToken: string): Promise<void> {
  const ref = db.collection(COL.zapsignSimulado).doc(docToken);
  const snap = await ref.get();
  if (!snap.exists) throw new ZapSignError("Documento simulado no encontrado.", 404);
  const doc = snap.data() as ZsDoc;
  const ahora = new Date().toISOString();
  await ref.update({
    status: "signed",
    signers: doc.signers.map((s) => ({ ...s, status: "signed", signed_at: ahora })),
  });
}

/** Downloads a ZapSign file URL (they expire after 60 minutes: fetch the document first). */
export async function descargar(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new ZapSignError(`No se pudo descargar el archivo firmado (${res.status}).`, res.status);
  return Buffer.from(await res.arrayBuffer());
}
