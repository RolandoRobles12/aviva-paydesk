import { configRef } from "../lib/db";
import { CONFIG } from "../config";
import type { Correo } from "../../correo/plantillas";
import { renderEmail, type EmailParts } from "./layout";

/**
 * Emails. Each template gives plain values to renderEmail; Legal can replace the subject
 * and the opening paragraph of each one from Configuración → Correos (paydesk_config/kyc_correos),
 * with {nombre} and {tienda} as variables. Everything else (lists, buttons, notices)
 * stays as written here.
 */
export type TipoCorreo =
  | "invitacion"
  | "observaciones"
  | "recordatorio"
  | "vence_antes_de_firmar"
  | "firma"
  | "firmado"
  | "por_vencer";

export interface Overrides {
  subject?: string;
  bodyText?: string;
}

export const DEFAULTS: Record<TipoCorreo, { subject: string; intro: string }> = {
  invitacion: {
    subject: "Aviva | Arma el expediente de {tienda}",
    intro:
      "Para sumar a {tienda} a la alianza Aviva Tu Casa necesitamos integrar su expediente. Desde este enlace capturas los datos del concesionario y subes los documentos; te avisamos en el momento si algo no está bien, para que lo corrijas ahí mismo.\n\nPuedes hacerlo por partes: lo que vayas guardando no se pierde.",
  },
  observaciones: {
    subject: "Aviva | Hay que corregir documentos de {tienda}",
    intro:
      "Revisamos el expediente de {tienda} y necesitamos que corrijas lo siguiente. Solo tienes que volver a subir estos documentos; lo demás ya quedó.",
  },
  recordatorio: {
    subject: "Aviva | El expediente de {tienda} sigue pendiente",
    intro:
      "Te recordamos que el expediente de {tienda} aún no está completo. En cuanto lo envíes, Legal lo revisa y te mandamos el convenio para firma.",
  },
  vence_antes_de_firmar: {
    subject: "Aviva | Un documento de {tienda} está por vencer",
    intro:
      "Hay documentos del expediente de {tienda} que vencen antes de que terminemos el proceso. Para que la firma del convenio no se detenga, sube una versión reciente desde este enlace.",
  },
  firma: {
    subject: "Aviva | Tu convenio está listo para firmar",
    intro:
      "El convenio de colaboración entre Aviva y {tienda} está listo. Lo firmas en línea con ZapSign: abre el enlace, revisa el documento y sigue los pasos. Es personal: cada firmante recibe su propio enlace.",
  },
  firmado: {
    subject: "Aviva | Convenio firmado con {tienda}",
    intro:
      "El convenio de colaboración entre Aviva y {tienda} quedó firmado por todas las partes. Te compartimos una copia en PDF. ¡Bienvenidos a la alianza!",
  },
  por_vencer: {
    subject: "Aviva | Actualiza documentos de {tienda}",
    intro:
      "Algunos documentos del expediente de {tienda} están por vencer. Para mantener el expediente al día, sube una versión reciente desde este enlace.",
  },
};

export async function cargarOverrides(tipo: TipoCorreo): Promise<Overrides> {
  try {
    const snap = await configRef(CONFIG.correos).get();
    const o = snap.exists ? (snap.data()?.[tipo] as Overrides | undefined) : undefined;
    return { subject: o?.subject?.trim() || undefined, bodyText: o?.bodyText?.trim() || undefined };
  } catch {
    return {};
  }
}

const fill = (t: string, vars: Record<string, string>) =>
  t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

type Render = Correo;

async function build(
  tipo: TipoCorreo,
  vars: { nombre: string; tienda: string },
  parts: Omit<EmailParts, "subject" | "intro">,
): Promise<Render> {
  const o = await cargarOverrides(tipo);
  const asunto = fill(o.subject ?? DEFAULTS[tipo].subject, vars)
    .replace(/[\r\n]+/g, " ")
    .slice(0, 200);
  const intro = fill(o.bodyText ?? DEFAULTS[tipo].intro, vars);
  const { html, text } = renderEmail({ ...parts, subject: asunto, intro });
  return { asunto, html, texto: text };
}

const NO_COMPARTIR = {
  label: "Importante",
  tone: "warning" as const,
  text: "Este enlace es solo para el concesionario. No lo compartas.",
};

export function invitacion(v: { nombre: string; tienda: string; url: string; venceEl: string }) {
  return build("invitacion", v, {
    preheader: `Captura los datos y sube los documentos. El enlace vence el ${v.venceEl}.`,
    title: "Arma tu expediente",
    contextLine: v.tienda,
    greetingName: v.nombre,
    summary: {
      rows: [{ label: "Fecha límite", value: v.venceEl }],
      note: "Ten a la mano tu RFC, tu CLABE y los documentos en PDF o en fotos claras.",
    },
    cta: { label: "Abrir mi expediente", url: v.url, action: "abrir tu expediente" },
    notices: [NO_COMPARTIR],
  });
}

export function observaciones(v: {
  nombre: string;
  tienda: string;
  url: string;
  items: string[];
  comentario?: string;
}) {
  return build("observaciones", v, {
    preheader: "Hay documentos que corregir en tu expediente.",
    title: "Corrige tu expediente",
    contextLine: v.tienda,
    greetingName: v.nombre,
    summary: { listTitle: "Qué hay que corregir", list: v.items, note: v.comentario },
    cta: { label: "Corregir documentos", url: v.url, action: "corregir los documentos" },
    notices: [NO_COMPARTIR],
  });
}

export function recordatorio(v: { nombre: string; tienda: string; url: string; faltantes: string[] }) {
  return build("recordatorio", v, {
    preheader: "Tu expediente aún no está completo.",
    title: "Tu expediente sigue pendiente",
    contextLine: v.tienda,
    greetingName: v.nombre,
    summary: v.faltantes.length ? { listTitle: "Falta", list: v.faltantes.slice(0, 15) } : undefined,
    cta: { label: "Continuar mi expediente", url: v.url, action: "continuar tu expediente" },
    notices: [NO_COMPARTIR],
  });
}

/** An open expediente (not signed yet) has documents that expire, or expired, before signing. */
export function venceAntesDeFirmar(v: {
  nombre: string;
  tienda: string;
  url: string;
  documentos: string[];
  /** Some of them are downloaded from the SAT: the form has the steps. */
  delSat: boolean;
}) {
  return build("vence_antes_de_firmar", v, {
    preheader: "Hay documentos de tu expediente que vencen antes de la firma.",
    title: "Actualiza tus documentos",
    contextLine: v.tienda,
    greetingName: v.nombre,
    summary: { listTitle: "Documentos por actualizar", list: v.documentos },
    cta: { label: "Actualizar documentos", url: v.url, action: "actualizar tus documentos" },
    notices: [
      ...(v.delSat
        ? [
            {
              label: "Del SAT",
              tone: "info" as const,
              text: "La Opinión de cumplimiento y la Constancia de Situación Fiscal se descargan del portal del SAT en unos minutos, con tu RFC y Contraseña o e.firma. En el formulario están los pasos.",
            },
          ]
        : []),
      NO_COMPARTIR,
    ],
  });
}

export function firma(v: { nombre: string; tienda: string; url: string }) {
  return build("firma", v, {
    preheader: "Firma en línea el convenio de colaboración con Aviva.",
    title: "Firma tu convenio",
    contextLine: v.tienda,
    greetingName: v.nombre,
    cta: { label: "Firmar convenio", url: v.url, action: "firmar el convenio" },
    notices: [
      { label: "Importante", tone: "warning", text: "Este enlace de firma es personal. No lo compartas." },
    ],
  });
}

export function firmado(v: { nombre: string; tienda: string }) {
  return build("firmado", v, {
    preheader: "El convenio quedó firmado por todas las partes.",
    title: "Convenio firmado",
    contextLine: v.tienda,
    greetingName: v.nombre,
  });
}

export function porVencer(v: { nombre: string; tienda: string; url: string; documentos: string[] }) {
  return build("por_vencer", v, {
    preheader: "Hay documentos de tu expediente por vencer.",
    title: "Actualiza tus documentos",
    contextLine: v.tienda,
    greetingName: v.nombre,
    summary: { listTitle: "Documentos por actualizar", list: v.documentos },
    cta: { label: "Actualizar documentos", url: v.url, action: "actualizar tus documentos" },
  });
}
