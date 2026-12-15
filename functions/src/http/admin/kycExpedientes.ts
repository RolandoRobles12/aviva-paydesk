import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { z } from "zod";
import { assertAdmin } from "../../auth/adminGuard";
import { urlTemporal } from "../../storage/dealFiles";
import { getConcesionario } from "../../firestore/concesionariosRepository";
import { db, FieldValue } from "../../kyc/lib/db";
import { COL } from "../../kyc/config";
import { actorAdmin, porAdmin } from "../../kyc/actor";
import { aJson } from "../../kyc/serializar";
import { cargarCatalogo } from "../../kyc/catalogo/catalog";
import { logActivity, SISTEMA } from "../../kyc/lib/activityLog";
import { normalizeEmail, pareceCorreo } from "../../kyc/lib/text";
import { fechaLarga, mexicoDateIso } from "../../kyc/lib/mexicoTime";
import { enviarYRegistrar, urlFormulario } from "../../kyc/correos/notify";
import { invitacion, recordatorio } from "../../kyc/correos/templates";
import { expedientes, nombreTienda, nuevoToken, porId, venceEnDias } from "../../kyc/expedientes/repository";
import { claveNombre, FOLIO_VALIDO, normalizarFolio, tiendaParaConcesionario } from "../../kyc/expedientes/folio";
import { normalizarTelefono } from "../../kyc/expedientes/contacto";
import { invitarPorWhatsapp } from "../../kyc/whatsapp";
import { driveConfigurado, renombrarCarpetaTienda } from "../../kyc/drive";
import { reevaluarExpediente } from "../../kyc/expedientes/evaluate";
import { tipoPersonaValido } from "../../kyc/expedientes/sanitize";
import type { DocumentoSubido, Expediente } from "../../kyc/expedientes/types";

/**
 * Expedientes KYC en el panel (/admin/expedientes): el día a día de Legal y
 * de quien da de alta tiendas. Cualquier admin (super u operador); la
 * configuración vive en kycConfig.ts y es solo de super admins.
 */
const OPCIONES = {
  region: "us-central1",
  secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN", "HUBSPOT_PRIVATE_APP_TOKEN"],
};

/** El folio de la tienda: solo dígitos, o vacío / null para «todavía sin folio». */
const FolioSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || FOLIO_VALIDO.test(v), "El folio de la tienda son solo dígitos.")
  .nullable();

/**
 * Que no haya otro expediente activo para la misma tienda: por folio si lo tiene y,
 * sin folio, por nombre entre los que tampoco tienen (si no, compartirían carpeta en Drive).
 */
async function verificarTiendaUnica(numero: string | null, nombre: string, excepto?: string) {
  // Sin folio ni nombre (el concesionario todavía no lo escribe) no hay con qué comparar.
  if (!numero && !nombre.trim()) return;
  const activos = (await expedientes().where("numeroTienda", "==", numero).get()).docs.filter(
    (d) => d.id !== excepto && (d.data() as Expediente).estado !== "cancelado",
  );
  if (numero && activos.length)
    throw new HttpsError("already-exists", `Ya hay un expediente activo para la tienda ${numero}.`);
  if (!numero && activos.some((d) => claveNombre((d.data() as Expediente).nombreTienda) === claveNombre(nombre)))
    throw new HttpsError(
      "already-exists",
      `Ya hay un expediente activo sin folio para una tienda llamada «${nombre}». Si es otra tienda, distínguela en el nombre (por ejemplo, con la colonia o la ciudad).`,
    );
}

/** Un teléfono de WhatsApp válido, ya en formato internacional («+525512345678»). */
const TelefonoSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const t = normalizarTelefono(v);
    if (!t) {
      ctx.addIssue({ code: "custom", message: "El teléfono no es válido: escribe los 10 dígitos (o la lada del país con +)." });
      return z.NEVER;
    }
    return t;
  });

/**
 * Un expediente nace solo con el contacto del concesionario (nombre, correo y
 * teléfono): el nombre de la tienda, el tipo de persona y todo lo demás los
 * captura el concesionario en su formulario, y Aviva puede corregirlos desde el
 * expediente. El resto de los campos sigue siendo opcional para quien llame a la
 * función con más datos.
 */
const CrearSchema = z.object({
  concesionarioId: z.string().optional(),
  /** Opcional: la tienda nueva aún no tiene folio (lo asigna AOS al darla de alta). */
  numeroTienda: FolioSchema.optional(),
  nombreTienda: z.string().trim().max(120).default(""),
  ciudad: z.string().trim().max(120).default(""),
  modelo: z.enum(["estandar", "tablet"]).default("estandar"),
  tipoPersona: z.string().optional(),
  contacto: z.object({
    nombre: z.string().trim().min(1, "Escribe el nombre del contacto.").max(160),
    email: z.string().trim(),
    telefono: TelefonoSchema,
  }),
  enviarInvitacion: z.boolean().default(true),
});

/** Qué salió de la invitación, para que el panel lo diga. */
interface ResultadoInvitacion {
  correoEnviado: boolean;
  whatsappEnviado: boolean;
  /** Por qué no salió el WhatsApp, o un aviso (el contacto de HubSpot tiene otro teléfono). */
  whatsappAviso: string | null;
}

/** La invitación por correo y por WhatsApp (la plantilla la manda un workflow de HubSpot; ver kyc/whatsapp.ts). */
async function mandarInvitacion(id: string, exp: Expediente): Promise<ResultadoInvitacion> {
  const correo = await invitacion({
    nombre: exp.contacto.nombre.split(" ")[0],
    tienda: tiendaParaConcesionario(exp),
    url: urlFormulario(exp.formToken),
    venceEl: fechaLarga(mexicoDateIso(exp.tokenVenceEl.toDate())),
  });
  const correoEnviado = await enviarYRegistrar(id, "invitacion", correo, exp.contacto.email);

  const telefono = normalizarTelefono(exp.contacto.telefono);
  if (!telefono) {
    return { correoEnviado, whatsappEnviado: false, whatsappAviso: "El expediente no tiene un teléfono válido: no se mandó WhatsApp." };
  }
  try {
    const r = await invitarPorWhatsapp({
      nombre: exp.contacto.nombre,
      email: exp.contacto.email,
      telefono,
      enlace: urlFormulario(exp.formToken),
    });
    const aviso = r.telefonoDistinto
      ? `El contacto ya existía en HubSpot con el teléfono ${r.telefonoDistinto}: el WhatsApp va a ese número. Si es otro, corrígelo en HubSpot y reenvía la invitación.`
      : null;
    await logActivity({
      expedienteId: id,
      tipo: "whatsapp_invitacion",
      nivel: aviso ? "aviso" : "info",
      mensaje: `Se pidió a HubSpot la plantilla de WhatsApp con la invitación (contacto ${r.contactoId})${aviso ? `. ${aviso}` : ""}`,
      actor: SISTEMA,
    });
    return { correoEnviado, whatsappEnviado: true, whatsappAviso: aviso };
  } catch (err) {
    logger.error(`kyc: no se pudo pedir el WhatsApp del expediente ${id}`, err);
    const detalle = err instanceof Error ? err.message.slice(0, 300) : String(err);
    await logActivity({
      expedienteId: id,
      tipo: "whatsapp_invitacion_fallo",
      nivel: "error",
      mensaje: `No se pudo pedir a HubSpot el WhatsApp de la invitación: ${detalle}`,
      actor: SISTEMA,
    });
    return {
      correoEnviado,
      whatsappEnviado: false,
      whatsappAviso: "No se pudo mandar el WhatsApp: HubSpot no aceptó el contacto. Revisa la bitácora del expediente.",
    };
  }
}

export const adminKycCrear = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const r = CrearSchema.safeParse(request.data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  const data = r.data;
  const email = normalizeEmail(data.contacto.email);
  if (!pareceCorreo(email)) throw new HttpsError("invalid-argument", "El correo del contacto no es válido.");
  const numero = normalizarFolio(data.numeroTienda);
  await verificarTiendaUnica(numero, data.nombreTienda);
  const tienda = data.concesionarioId ? await getConcesionario(data.concesionarioId) : null;
  if (data.concesionarioId && !tienda) throw new HttpsError("not-found", "No existe esa tienda en Paydesk.");
  const ref = expedientes().doc();
  const exp = {
    concesionarioId: data.concesionarioId ?? null,
    numeroTienda: numero,
    nombreTienda: data.nombreTienda,
    ciudad: data.ciudad,
    modelo: data.modelo,
    tipoPersona: tipoPersonaValido(data.tipoPersona),
    contacto: { nombre: data.contacto.nombre, email, telefono: data.contacto.telefono },
    estado: "invitado",
    formToken: nuevoToken(),
    tokenVenceEl: await venceEnDias(),
    respuestas: data.nombreTienda ? { tienda_nombre: data.nombreTienda } : {},
    declaraciones: null,
    checks: [],
    resumen: {
      semaforo: "amarillo",
      obligatoriosTotal: 0,
      obligatoriosListos: 0,
      preguntasFaltantes: 0,
      documentosFaltantes: 0,
      errores: 0,
      avisos: 0,
      enProceso: 0,
    },
    creadoPor: porAdmin(user),
    creadoEl: FieldValue.serverTimestamp(),
    actualizadoEl: FieldValue.serverTimestamp(),
  };
  await ref.set(exp);
  await logActivity({
    expedienteId: ref.id,
    tipo: "expediente_creado",
    mensaje: `Se creó el expediente de ${nombreTienda({ numeroTienda: numero, nombreTienda: data.nombreTienda, contacto: exp.contacto })}${numero ? "" : " (sin folio todavía)"} (${data.modelo})`,
    actor: actorAdmin(user),
  });
  await reevaluarExpediente(ref.id);
  const creado = (await ref.get()).data() as Expediente;
  const invitado: ResultadoInvitacion = data.enviarInvitacion
    ? await mandarInvitacion(ref.id, creado)
    : { correoEnviado: false, whatsappEnviado: false, whatsappAviso: null };
  return { id: ref.id, link: urlFormulario(creado.formToken), ...invitado };
});

export const adminKycReenviarInvitacion = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, nuevoEnlace } = parse(
    z.object({ expedienteId: z.string(), nuevoEnlace: z.boolean().default(false) }),
    request.data,
  );
  const { exp } = await porId(expedienteId);
  if (exp.estado === "cancelado" || exp.estado === "firmado")
    throw new HttpsError("failed-precondition", "Este expediente ya no recibe invitaciones.");
  const update: Record<string, unknown> = {
    tokenVenceEl: await venceEnDias(),
    actualizadoEl: FieldValue.serverTimestamp(),
  };
  if (nuevoEnlace) update.formToken = nuevoToken();
  await expedientes().doc(expedienteId).update(update);
  const fresh = (await expedientes().doc(expedienteId).get()).data() as Expediente;
  await logActivity({
    expedienteId,
    tipo: "invitacion_reenviada",
    mensaje: nuevoEnlace
      ? "Se generó un enlace nuevo (el anterior dejó de funcionar)"
      : "Se renovó la vigencia del enlace",
    actor: actorAdmin(user),
  });
  const invitado = await mandarInvitacion(expedienteId, fresh);
  return { link: urlFormulario(fresh.formToken), ...invitado };
});

export const adminKycRecordatorio = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const { exp } = await porId(expedienteId);
  const r = await reevaluarExpediente(expedienteId);
  const correo = await recordatorio({
    nombre: exp.contacto.nombre.split(" ")[0],
    tienda: tiendaParaConcesionario(exp),
    url: urlFormulario(exp.formToken),
    faltantes: [...r.faltanPreguntas, ...r.faltanDocumentos],
  });
  const ok = await enviarYRegistrar(expedienteId, "recordatorio", correo, exp.contacto.email);
  await logActivity({
    expedienteId,
    tipo: "recordatorio",
    mensaje: "Se envió un recordatorio al concesionario",
    actor: actorAdmin(user),
  });
  return { correoEnviado: ok };
});

const ActualizarSchema = z.object({
  expedienteId: z.string(),
  /** Vacío: no se cambia (el nombre lo escribe el concesionario; Aviva solo lo corrige). */
  nombreTienda: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => v || undefined),
  /** Asignar (o corregir) el folio cuando AOS da de alta la tienda. Vacío o null: quitarlo. */
  numeroTienda: FolioSchema.optional(),
  /** Ligar el expediente a la tienda de Paydesk (paydesk_concesionarios) cuando ya existe. null: desligar. */
  concesionarioId: z.string().min(1).nullable().optional(),
  ciudad: z.string().trim().max(120).optional(),
  modelo: z.enum(["estandar", "tablet"]).optional(),
  contacto: z
    .object({
      nombre: z.string().trim().min(1),
      email: z.string().trim(),
      // Los expedientes de antes podían no tener teléfono: vacío se queda vacío.
      telefono: z.union([z.literal(""), TelefonoSchema]).default(""),
    })
    .optional(),
});

export const adminKycActualizar = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, numeroTienda, concesionarioId, ...resto } = ActualizarSchema.parse(request.data);
  const { exp } = await porId(expedienteId);
  if (resto.modelo && ["contrato_enviado", "firmado"].includes(exp.estado))
    throw new HttpsError("failed-precondition", "El convenio ya se envió; no se puede cambiar el modelo.");
  if (resto.contacto && !pareceCorreo(resto.contacto.email))
    throw new HttpsError("invalid-argument", "El correo del contacto no es válido.");

  const cambios: Record<string, unknown> = { ...resto };
  // El nombre vive también en las respuestas del formulario (lo usa el convenio): se cambian juntos.
  if (resto.nombreTienda) cambios["respuestas.tienda_nombre"] = resto.nombreTienda;
  else delete cambios.nombreTienda;
  if (resto.contacto) cambios.contacto = { ...resto.contacto, email: normalizeEmail(resto.contacto.email) };
  // Al ligarla a la tienda de Paydesk, el folio sale de ahí (el que AOS le pasó a HubSpot) si no se escribió otro.
  let folio = numeroTienda === undefined ? undefined : normalizarFolio(numeroTienda);
  if (concesionarioId !== undefined) {
    if (concesionarioId) {
      const tienda = await getConcesionario(concesionarioId);
      if (!tienda) throw new HttpsError("not-found", "No existe esa tienda en Paydesk.");
      if (folio === undefined && tienda.numero) folio = normalizarFolio(tienda.numero);
    }
    cambios.concesionarioId = concesionarioId;
  }
  if (folio !== undefined) cambios.numeroTienda = folio;

  const antes = { numeroTienda: exp.numeroTienda ?? null, nombreTienda: exp.nombreTienda };
  const despues = {
    numeroTienda: folio === undefined ? antes.numeroTienda : folio,
    nombreTienda: resto.nombreTienda ?? antes.nombreTienda,
  };
  const cambiaNombre = nombreTienda(antes) !== nombreTienda(despues);
  if (cambiaNombre) await verificarTiendaUnica(despues.numeroTienda, despues.nombreTienda, expedienteId);

  await expedientes()
    .doc(expedienteId)
    .update({ ...cambios, actualizadoEl: FieldValue.serverTimestamp() });
  const actor = actorAdmin(user);
  await logActivity({
    expedienteId,
    tipo: "expediente_actualizado",
    mensaje:
      antes.numeroTienda !== despues.numeroTienda
        ? despues.numeroTienda
          ? `Se asignó el folio de la tienda: ${nombreTienda(despues)}`
          : `Se quitó el folio de la tienda (era ${antes.numeroTienda})`
        : `Se actualizaron los datos: ${Object.keys(cambios).join(", ")}`,
    actor,
  });

  // La carpeta de Drive ya creada se renombra («Tequila» → «0046 Tequila»); nunca se crea otra.
  let driveError: string | null = null;
  if (cambiaNombre && exp.drive?.carpetaId && driveConfigurado()) {
    try {
      await renombrarCarpetaTienda(exp.drive.carpetaId, despues);
    } catch (err) {
      driveError = err instanceof Error ? err.message : String(err);
      await logActivity({
        expedienteId,
        tipo: "drive_fallo",
        nivel: "error",
        mensaje: `No se pudo renombrar la carpeta de Drive a «${nombreTienda(despues)}»: ${driveError}`,
        actor,
      });
    }
  }
  return { ok: true, driveError };
});

export const adminKycCancelar = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, motivo } = parse(
    z.object({ expedienteId: z.string(), motivo: z.string().trim().min(3).max(500) }),
    request.data,
  );
  await porId(expedienteId);
  await expedientes()
    .doc(expedienteId)
    .update({ estado: "cancelado", comentarioLegal: motivo, actualizadoEl: FieldValue.serverTimestamp() });
  await logActivity({
    expedienteId,
    tipo: "expediente_cancelado",
    nivel: "aviso",
    mensaje: `Se canceló el expediente: ${motivo}`,
    actor: actorAdmin(user),
  });
  return { ok: true };
});

/** A short-lived link to see one uploaded file (current or a previous version). */
export const adminKycUrlArchivo = onCall(OPCIONES, async (request) => {
  const user = assertAdmin(request);
  const { expedienteId, slotId, path } = parse(
    z.object({ expedienteId: z.string(), slotId: z.string().optional(), path: z.string().optional() }),
    request.data,
  );
  let ruta = path;
  if (slotId) {
    const d = (await expedientes().doc(expedienteId).collection("documentos").doc(slotId).get()).data() as
      | DocumentoSubido
      | undefined;
    if (!d) throw new HttpsError("not-found", "No hay archivo.");
    ruta = d.archivo.path;
  }
  if (!ruta || !ruta.startsWith(`paydesk_kyc/${expedienteId}/`))
    throw new HttpsError("invalid-argument", "Archivo no válido.");
  const url = await urlTemporal(ruta);
  await logActivity({
    expedienteId,
    tipo: "archivo_consultado",
    mensaje: `Se abrió ${ruta.split("/").pop()}`,
    actor: actorAdmin(user),
  });
  return { url };
});

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpsError("invalid-argument", r.error.issues[0]?.message ?? "Datos inválidos.");
  return r.data;
}

/** La lista del panel: lo necesario para la tabla, sin respuestas ni documentos. */
export const adminKycListar = onCall(OPCIONES, async (request) => {
  assertAdmin(request);
  const snap = await expedientes().orderBy("actualizadoEl", "desc").limit(500).get();
  return {
    expedientes: snap.docs.map((d) => {
      const e = d.data() as Expediente;
      return aJson({
        id: d.id,
        concesionarioId: e.concesionarioId ?? null,
        numeroTienda: e.numeroTienda,
        nombreTienda: e.nombreTienda,
        ciudad: e.ciudad,
        modelo: e.modelo,
        tipoPersona: e.tipoPersona,
        estado: e.estado,
        contacto: e.contacto,
        nombre: String(e.respuestas?.razon_social || e.respuestas?.nombre_titular || ""),
        resumen: e.resumen,
        actualizadoEl: e.actualizadoEl,
      });
    }),
  };
});

/** Un expediente completo para revisarlo: datos, documentos, bitácora y el formulario vigente. */
export const adminKycDetalle = onCall(OPCIONES, async (request) => {
  assertAdmin(request);
  const { expedienteId } = parse(z.object({ expedienteId: z.string() }), request.data);
  const { exp } = await porId(expedienteId);
  const [docs, bitacora, catalogo] = await Promise.all([
    expedientes().doc(expedienteId).collection("documentos").get(),
    db
      .collection(COL.bitacora)
      .where("expedienteId", "==", expedienteId)
      .orderBy("el", "desc")
      .limit(200)
      .get(),
    cargarCatalogo(),
  ]);
  return {
    expediente: aJson({ id: expedienteId, ...exp, linkFormulario: urlFormulario(exp.formToken) }),
    documentos: docs.docs.map((d) => aJson({ id: d.id, ...d.data() })),
    bitacora: bitacora.docs.map((d) => aJson({ id: d.id, ...d.data() })),
    catalogo,
  };
});
