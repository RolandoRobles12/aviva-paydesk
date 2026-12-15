import { FilterOperatorEnum } from "@hubspot/api-client/lib/codegen/crm/contacts/models/Filter";
import { logger } from "firebase-functions/v2";
import { getHubspotClient } from "../hubspot/client";
import { normalizarTelefono, partirNombre } from "./expedientes/contacto";
import { expedientes } from "./expedientes/repository";
import type { Expediente } from "./expedientes/types";
import { logActivity, SISTEMA } from "./lib/activityLog";

/**
 * Los avisos al concesionario por WhatsApp. WhatsApp solo deja escribirle primero a
 * alguien (o después de 24 h sin que conteste) con una plantilla aprobada por Meta,
 * y la API de HubSpot no manda plantillas. Por eso, igual que «Enviar plantilla» de
 * la bandeja, Paydesk escribe en el contacto de HubSpot qué aviso es, la liga y la
 * fecha, y un workflow de HubSpot (reinscripción al cambiar la fecha, una rama por
 * aviso) manda la plantilla. La conversación queda en la bandeja de tiendas, así que
 * se ve en Paydesk. Pasos en docs/ARCHITECTURE.md, «Expedientes KYC».
 *
 * Necesita los permisos crm.objects.contacts.read y .write del private app.
 */
export const PROPIEDADES_WHATSAPP_KYC = {
  /** Texto de una línea: qué aviso es (uno de AVISOS_WHATSAPP_KYC); el workflow elige la plantilla con esto. */
  aviso: "paydesk_kyc_aviso",
  /** Texto de una línea: la liga que lleva la plantilla (formulario o firma). */
  enlace: "paydesk_kyc_enlace",
  /** Texto de una línea: la fecha del aviso; al cambiar, el workflow manda la plantilla. */
  fecha: "paydesk_kyc_aviso_fecha",
} as const;

/** Cada aviso es una rama del workflow con su plantilla. */
export const AVISOS_WHATSAPP_KYC = {
  invitacion: "Invitación a armar el expediente (liga al formulario)",
  recordatorio: "Recordatorio: el expediente sigue incompleto (liga al formulario)",
  observaciones: "Legal devolvió el expediente: hay documentos que corregir (liga al formulario)",
  convenio: "El convenio está listo para firmar (liga de firma si el contacto firma; si no, al formulario)",
  firmado: "El convenio quedó firmado por todas las partes",
  por_vencer: "Hay documentos por vencer que actualizar (liga al formulario)",
} as const;

export type AvisoWhatsappKyc = keyof typeof AVISOS_WHATSAPP_KYC;

export interface ResultadoWhatsapp {
  enviado: boolean;
  /** Por qué no salió, o un aviso (el contacto de HubSpot tiene otro teléfono). */
  aviso: string | null;
}

/**
 * Busca el contacto por correo (o lo crea con nombre, correo y teléfono) y escribe
 * aviso, liga y fecha. A un contacto que ya existe no se le cambian el nombre ni el
 * teléfono que tenga: solo se le pone el teléfono si no tiene, y se avisa si es otro.
 */
async function escribirEnContacto(p: {
  nombre: string;
  email: string;
  telefono: string;
  aviso: AvisoWhatsappKyc;
  enlace: string;
}): Promise<{ contactoId: string; telefonoDistinto: string | null }> {
  const contactos = getHubspotClient().crm.contacts;
  const encontrados = await contactos.searchApi.doSearch({
    filterGroups: [{ filters: [{ propertyName: "email", operator: FilterOperatorEnum.Eq, value: p.email }] }],
    properties: ["email", "phone", "mobilephone"],
    sorts: [],
    after: "",
    limit: 1,
  });
  const disparo = {
    [PROPIEDADES_WHATSAPP_KYC.aviso]: p.aviso,
    [PROPIEDADES_WHATSAPP_KYC.enlace]: p.enlace,
    [PROPIEDADES_WHATSAPP_KYC.fecha]: new Date().toISOString(),
  };
  const existente = encontrados.results[0];
  if (!existente) {
    const { nombre, apellidos } = partirNombre(p.nombre);
    const creado = await contactos.basicApi.create({
      properties: { email: p.email, firstname: nombre, lastname: apellidos, phone: p.telefono, ...disparo },
      associations: [],
    });
    return { contactoId: String(creado.id), telefonoDistinto: null };
  }
  const actual = existente.properties.phone || existente.properties.mobilephone || "";
  const ultimos10 = (t: string) => t.replace(/\D/g, "").slice(-10);
  const telefonoDistinto = actual && ultimos10(actual) !== ultimos10(p.telefono) ? actual : null;
  await contactos.basicApi.update(String(existente.id), {
    properties: { ...(actual ? {} : { phone: p.telefono }), ...disparo },
  });
  return { contactoId: String(existente.id), telefonoDistinto };
}

/**
 * Pide a HubSpot el aviso por WhatsApp para el contacto del expediente. Nunca falla:
 * lo que pase queda en la bitácora y se devuelve para que el panel lo diga. El
 * correo de siempre sale aparte; esto se suma.
 */
export async function avisarPorWhatsapp(
  expedienteId: string,
  exp: Pick<Expediente, "contacto"> & { hubspotContactoId?: string | null },
  aviso: AvisoWhatsappKyc,
  enlace: string,
): Promise<ResultadoWhatsapp> {
  const telefono = normalizarTelefono(exp.contacto.telefono);
  if (!telefono) {
    const motivo = "El expediente no tiene un teléfono válido: no se mandó WhatsApp.";
    await logActivity({ expedienteId, tipo: `whatsapp_${aviso}_fallo`, nivel: "aviso", mensaje: motivo, actor: SISTEMA });
    return { enviado: false, aviso: motivo };
  }
  try {
    const r = await escribirEnContacto({
      nombre: exp.contacto.nombre,
      email: exp.contacto.email,
      telefono,
      aviso,
      enlace,
    });
    if (exp.hubspotContactoId !== r.contactoId)
      await expedientes().doc(expedienteId).update({ hubspotContactoId: r.contactoId });
    const nota = r.telefonoDistinto
      ? `El contacto ya existía en HubSpot con el teléfono ${r.telefonoDistinto}: el WhatsApp va a ese número. Si es otro, corrígelo en HubSpot y vuelve a mandar el aviso.`
      : null;
    await logActivity({
      expedienteId,
      tipo: `whatsapp_${aviso}`,
      nivel: nota ? "aviso" : "info",
      mensaje: `Se pidió a HubSpot el WhatsApp «${AVISOS_WHATSAPP_KYC[aviso]}»${nota ? `. ${nota}` : ""}`,
      actor: SISTEMA,
    });
    return { enviado: true, aviso: nota };
  } catch (err) {
    logger.error(`kyc: no se pudo pedir el WhatsApp ${aviso} del expediente ${expedienteId}`, err);
    const detalle = err instanceof Error ? err.message.slice(0, 300) : String(err);
    await logActivity({
      expedienteId,
      tipo: `whatsapp_${aviso}_fallo`,
      nivel: "error",
      mensaje: `No se pudo pedir a HubSpot el WhatsApp «${AVISOS_WHATSAPP_KYC[aviso]}»: ${detalle}`,
      actor: SISTEMA,
    });
    return { enviado: false, aviso: "No se pudo mandar el WhatsApp: HubSpot no aceptó el contacto. Revisa la bitácora del expediente." };
  }
}
