import { FilterOperatorEnum } from "@hubspot/api-client/lib/codegen/crm/contacts/models/Filter";
import { getHubspotClient } from "../hubspot/client";
import { partirNombre } from "./expedientes/contacto";

/**
 * La invitación al expediente por WhatsApp. WhatsApp solo deja escribirle primero
 * a alguien con una plantilla aprobada por Meta, y la API de HubSpot no manda
 * plantillas; por eso, igual que «Enviar plantilla» de la bandeja, Paydesk escribe
 * en el contacto de HubSpot la liga del expediente y la fecha de la invitación, y
 * un workflow de HubSpot (reinscripción al cambiar `paydesk_kyc_invitacion`) manda
 * la plantilla con la liga. Las propiedades y el workflow se crean en HubSpot; ver
 * docs/ARCHITECTURE.md, «Expedientes KYC».
 *
 * Necesita los permisos crm.objects.contacts.read y .write del private app.
 */
export const PROPIEDADES_WHATSAPP_KYC = {
  /** Texto de una línea: la liga del formulario, para ponerla en la plantilla. */
  enlace: "paydesk_kyc_enlace",
  /** Texto de una línea: la fecha de la invitación; al cambiar, el workflow manda la plantilla. */
  invitacion: "paydesk_kyc_invitacion",
} as const;

export interface ResultadoWhatsapp {
  contactoId: string;
  /** El contacto ya existía en HubSpot con otro teléfono: la plantilla va a ese número. */
  telefonoDistinto: string | null;
}

/**
 * Busca el contacto por correo (o lo crea con nombre, correo y teléfono) y escribe
 * la liga y la fecha que disparan el workflow. A un contacto que ya existe no se le
 * cambian el nombre ni el teléfono que tenga: solo se le pone el teléfono si no
 * tiene, y se avisa si es otro.
 */
export async function invitarPorWhatsapp(p: {
  nombre: string;
  email: string;
  telefono: string;
  enlace: string;
}): Promise<ResultadoWhatsapp> {
  const contactos = getHubspotClient().crm.contacts;
  const encontrados = await contactos.searchApi.doSearch({
    filterGroups: [{ filters: [{ propertyName: "email", operator: FilterOperatorEnum.Eq, value: p.email }] }],
    properties: ["email", "phone", "mobilephone"],
    sorts: [],
    after: "",
    limit: 1,
  });
  const disparo = {
    [PROPIEDADES_WHATSAPP_KYC.enlace]: p.enlace,
    [PROPIEDADES_WHATSAPP_KYC.invitacion]: new Date().toISOString(),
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
