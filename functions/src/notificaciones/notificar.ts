import { logger } from "firebase-functions/v2";
import { env } from "../config/env";
import { getDeal } from "../firestore/dealsRepository";
import { getConcesionario } from "../firestore/concesionariosRepository";
import {
  getNotificacionesConfig,
  type DestinoNotificacion,
  type EventoNotificacion,
} from "../firestore/notificacionesRepository";
import { explicarErrorSlack, publicar, resolverCanal } from "./slack";
import { urlDealHubspot } from "../hubspot/ligas";

type TipoDocumento = "cotizacion" | "comprobante";

/** Quién dio por bueno el comprobante, para que quien desembolsa sepa cuánto confiar. */
export type VerificadoPor =
  | { como: "automatica" }
  | { como: "sin_verificacion" }
  | { como: "revision"; por: string }
  /** Aviso reenviado a mano desde el panel: el comprobante ya estaba verificado. */
  | { como: "reenvio"; por: string };

export type Aviso =
  | { evento: "documento_en_revision"; dealId: string; tipo: TipoDocumento; motivos: string[] }
  | { evento: "revision_atrasada"; dealId: string; tipo: TipoDocumento; horas: number }
  | { evento: "error_sistema"; titulo: string; detalle: string }
  | { evento: "documento_rechazado"; dealId: string; tipo: TipoDocumento; motivo: string }
  | {
      evento: "revision_resuelta";
      dealId: string;
      tipo: TipoDocumento;
      decision: "aprobar" | "rechazar";
      comentario: string;
      resueltoPor: string;
    }
  | {
      evento: "comprobante_listo_desembolso";
      dealId: string;
      /** La que capturó la tienda con el comprobante (AAAA-MM-DD). */
      fechaEntrega: string | null;
      verificadoPor: VerificadoPor;
    }
  /** Expedientes KYC (kyc/): no traen deal, traen la tienda y el expediente. */
  | {
      evento: "kyc_expediente_enviado";
      expedienteId: string;
      tienda: string;
      semaforo: "verde" | "amarillo" | "rojo";
      errores: number;
      avisos: number;
      comentario: string;
    }
  | { evento: "kyc_convenio_firmado"; expedienteId: string; tienda: string }
  | { evento: "kyc_firma_no_completada"; expedienteId: string; tienda: string; motivo: string };

/** Lo que el aviso cuenta del deal. Los montos solo los usa el de desembolso. */
export interface ContextoDeal {
  cliente: string;
  tienda: string;
  montoAprobado?: number | null;
  montoCompra?: number | null;
  desembolsoFecha?: string | null;
  /** La solicitud es de una tienda de prueba (concesionario/prueba.ts). */
  prueba?: boolean;
}

const DOCUMENTO: Record<TipoDocumento, string> = {
  cotizacion: "cotización",
  comprobante: "comprobante de entrega",
};

/** Texto de Slack (mrkdwn): escapa lo que Slack interpreta como formato. */
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function contexto(dealId: string): Promise<ContextoDeal> {
  const deal = await getDeal(dealId);
  const tienda = deal?.concesionarioId ? await getConcesionario(deal.concesionarioId) : null;
  return {
    cliente: deal?.cliente ?? "Sin nombre",
    tienda: tienda?.nombre ?? deal?.kiosco ?? "Sin tienda",
    montoAprobado: deal?.montoAprobado ?? null,
    montoCompra: deal?.cotizacionMontoTotalCompra ?? null,
    desembolsoFecha: deal?.desembolsoFecha ?? null,
    prueba: tienda?.prueba === true,
  };
}

const PESOS = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

function pesos(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? PESOS.format(n) : "Sin dato";
}

/** AAAA-MM-DD (o un ISO completo) → DD/MM/AAAA, sin pasar por zonas horarias. */
function fecha(s: string | null | undefined): string {
  if (!s) return "Sin dato";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(s);
}

function textoVerificacion(v: VerificadoPor): string {
  switch (v.como) {
    case "automatica":
      return "Verificación automática";
    case "sin_verificacion":
      return "Sin verificar: la verificación automática está apagada";
    case "revision":
      return `Aprobado en revisión por ${esc(v.por)}`;
    case "reenvio":
      return `Ya verificado en Paydesk · aviso reenviado por ${esc(v.por)}`;
  }
}

/**
 * El aviso para quien sigue con el desembolso: quién es el cliente, cuánto
 * se le aprobó y cuánto compró, cuándo recibió el material y cómo se
 * verificó el comprobante, con un botón al deal en HubSpot, donde se
 * registra el desembolso. Tampoco lleva al archivo (ver construirMensaje).
 */
function mensajeDesembolso(
  aviso: Extract<Aviso, { evento: "comprobante_listo_desembolso" }>,
  ctx: ContextoDeal | null,
  urlHubspot: string | null,
): { texto: string; blocks: unknown[] } {
  const titulo = ":white_check_mark: Comprobante de entrega verificado: listo para desembolso";
  const quien = ctx ? `*${esc(ctx.cliente)}* · ${esc(ctx.tienda)} · ` : "";
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${titulo}*\n${quien}deal ${esc(aviso.dealId)}` } },
    {
      type: "section",
      fields: [
        { type: "mrkdwn", text: `*Monto aprobado*\n${pesos(ctx?.montoAprobado)}` },
        { type: "mrkdwn", text: `*Compra en tienda*\n${pesos(ctx?.montoCompra)}` },
        { type: "mrkdwn", text: `*Fecha de entrega*\n${fecha(aviso.fechaEntrega)}` },
        { type: "mrkdwn", text: `*Verificación*\n${textoVerificacion(aviso.verificadoPor)}` },
      ],
    },
  ];
  if (ctx?.desembolsoFecha) {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `:warning: Esta solicitud ya tiene fecha de desembolso (${fecha(ctx.desembolsoFecha)}). Es un comprobante nuevo: revisa antes de volver a desembolsar.`,
        },
      ],
    });
  }
  if (urlHubspot) {
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Abrir solicitud en HubSpot" },
          url: urlHubspot,
          style: "primary",
        },
      ],
    });
  } else {
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `No se pudo armar la liga a HubSpot: busca el deal ${esc(aviso.dealId)}.`,
        },
      ],
    });
  }
  const sufijo = ctx ? ` — ${ctx.cliente} (${ctx.tienda})` : "";
  return { texto: `Comprobante verificado, listo para desembolso${sufijo}`, blocks };
}

/**
 * El mensaje de cada evento. Lleva a la bandeja de revisión, nunca al
 * archivo: la liga del archivo es una URL firmada que abre sin sesión, y
 * pegarla en Slack la repartiría a todo el canal.
 */
export function construirMensaje(
  aviso: Aviso,
  ctx: ContextoDeal | null,
  urlRevision: string,
  urlHubspot: string | null = null,
): { texto: string; blocks: unknown[] } {
  const mensaje = construirMensajeBase(aviso, ctx, urlRevision, urlHubspot);
  if (!ctx?.prueba) return mensaje;
  // Una tienda de prueba avisa igual (para poder probar los avisos), pero
  // que nadie lo confunda con una solicitud real, sobre todo al desembolsar.
  const nota =
    aviso.evento === "comprobante_listo_desembolso"
      ? ":test_tube: *TIENDA DE PRUEBA* · No desembolsar: es una solicitud de prueba."
      : ":test_tube: *TIENDA DE PRUEBA* · No es una solicitud real.";
  return {
    texto: `[PRUEBA] ${mensaje.texto}`,
    blocks: [{ type: "context", elements: [{ type: "mrkdwn", text: nota }] }, ...mensaje.blocks],
  };
}

function construirMensajeBase(
  aviso: Aviso,
  ctx: ContextoDeal | null,
  urlRevision: string,
  urlHubspot: string | null,
): { texto: string; blocks: unknown[] } {
  if (aviso.evento === "comprobante_listo_desembolso") {
    return mensajeDesembolso(aviso, ctx, urlHubspot);
  }
  if (
    aviso.evento === "kyc_expediente_enviado" ||
    aviso.evento === "kyc_convenio_firmado" ||
    aviso.evento === "kyc_firma_no_completada"
  ) {
    return mensajeKyc(aviso, urlRevision.replace(/\/admin\/revision$/, `/admin/expedientes/${aviso.expedienteId}`));
  }
  if (aviso.evento === "error_sistema") {
    const titulo = `:rotating_light: ${aviso.titulo}`;
    return {
      texto: titulo,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: `*${esc(titulo)}*` } },
        {
          type: "context",
          elements: [{ type: "mrkdwn", text: esc(aviso.detalle).slice(0, 2900) }],
        },
      ],
    };
  }

  const doc = DOCUMENTO[aviso.tipo];
  const quien = ctx ? `*${esc(ctx.cliente)}* · ${esc(ctx.tienda)}` : "";
  let titulo: string;
  let detalle: string;

  switch (aviso.evento) {
    case "documento_en_revision":
      titulo = `:mag: Documento en revisión: ${doc}`;
      detalle = aviso.motivos.length
        ? aviso.motivos.map((m) => `• ${esc(m)}`).join("\n")
        : "La verificación automática no lo pudo dar por bueno.";
      break;
    case "revision_atrasada":
      titulo = `:hourglass: Revisión atrasada: ${doc}`;
      detalle = `Lleva ${aviso.horas} h esperando a un administrador. La tienda lo ve “En revisión” hasta que alguien lo apruebe o rechace.`;
      break;
    case "documento_rechazado":
      titulo = `:no_entry: Documento rechazado al subir: ${doc}`;
      detalle = esc(aviso.motivo);
      break;
    case "revision_resuelta":
      titulo =
        aviso.decision === "aprobar"
          ? `:white_check_mark: ${doc[0].toUpperCase()}${doc.slice(1)} aprobado`
          : `:x: ${doc[0].toUpperCase()}${doc.slice(1)} rechazado`;
      detalle =
        `Por ${esc(aviso.resueltoPor)}` + (aviso.comentario ? `: ${esc(aviso.comentario)}` : "");
      break;
  }

  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `*${titulo}*\n${quien} · deal ${aviso.dealId}` } },
    { type: "section", text: { type: "mrkdwn", text: detalle } },
  ];
  if (aviso.evento === "documento_en_revision" || aviso.evento === "revision_atrasada") {
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Abrir revisión" },
          url: urlRevision,
          style: "primary",
        },
      ],
    });
  }
  const sufijo = ctx ? ` — ${ctx.cliente} (${ctx.tienda})` : "";
  return { texto: `${titulo}${sufijo}`, blocks };
}

const SEMAFORO = { verde: ":large_green_circle: Verde", amarillo: ":large_yellow_circle: Amarillo", rojo: ":red_circle: Rojo" };

/** Avisos de expedientes KYC: llevan a la pantalla del expediente, nunca a un archivo. */
function mensajeKyc(
  aviso: Extract<Aviso, { evento: "kyc_expediente_enviado" | "kyc_convenio_firmado" | "kyc_firma_no_completada" }>,
  urlExpediente: string,
): { texto: string; blocks: unknown[] } {
  let titulo: string;
  let detalle: string;
  if (aviso.evento === "kyc_expediente_enviado") {
    titulo = `:file_folder: Expediente listo para revisión: ${aviso.tienda}`;
    detalle =
      `${SEMAFORO[aviso.semaforo]} · ${aviso.errores} error(es), ${aviso.avisos} aviso(s)` +
      (aviso.comentario ? `\nComentario: ${esc(aviso.comentario).slice(0, 500)}` : "");
  } else if (aviso.evento === "kyc_convenio_firmado") {
    titulo = `:white_check_mark: Convenio firmado: ${aviso.tienda}`;
    detalle = "Firmaron todas las partes. El PDF quedó en la carpeta de la tienda.";
  } else {
    titulo = `:x: Firma no completada: ${aviso.tienda}`;
    detalle = esc(aviso.motivo);
  }
  return {
    texto: titulo,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${esc(titulo)}*\n${detalle}` } },
      {
        type: "actions",
        elements: [{ type: "button", text: { type: "plain_text", text: "Abrir expediente" }, url: urlExpediente, style: "primary" }],
      },
    ],
  };
}

async function enviarA(destino: DestinoNotificacion, mensaje: { texto: string; blocks: unknown[] }) {
  const channel = await resolverCanal(destino);
  await publicar(channel, mensaje.texto, mensaje.blocks);
}

/**
 * Avisa a cada destino suscrito al evento. Nunca lanza: un Slack caído o
 * mal configurado no debe tumbar la subida de una tienda ni la decisión de
 * un administrador. Los fallos quedan en los logs con el destino.
 *
 * Devuelve a cuántos destinos se entregó, para quien necesite saber si el
 * aviso llegó (el recordatorio solo se da por enviado si llegó).
 */
export async function notificar(aviso: Aviso): Promise<{ entregados: number }> {
  try {
    const config = await getNotificacionesConfig();
    if (!config.activo) return { entregados: 0 };
    const destinos = config.destinos.filter((d) => d.eventos.includes(aviso.evento));
    if (destinos.length === 0) return { entregados: 0 };

    const mensaje = construirMensaje(
      aviso,
      "dealId" in aviso ? await contexto(aviso.dealId) : null,
      `${env.payDeskBaseUrl}/admin/revision`,
      aviso.evento === "comprobante_listo_desembolso" ? await urlDealHubspot(aviso.dealId) : null,
    );
    const resultados = await Promise.allSettled(destinos.map((d) => enviarA(d, mensaje)));
    resultados.forEach((r, i) => {
      if (r.status === "rejected") {
        logger.error(
          `notificar: no se pudo avisar a ${destinos[i].tipo} ${destinos[i].valor} (${aviso.evento})`,
          r.reason,
        );
      }
    });
    return { entregados: resultados.filter((r) => r.status === "fulfilled").length };
  } catch (err) {
    logger.error(`notificar: falló el aviso ${aviso.evento}`, err);
    return { entregados: 0 };
  }
}

export type ResultadoReenvio =
  | { ok: true; destinos: { destino: string; ok: boolean; mensaje: string }[] }
  | { ok: false; mensaje: string };

function nombreDestino(d: Pick<DestinoNotificacion, "tipo" | "valor">): string {
  return d.tipo === "canal" && !d.valor.startsWith("#") && !/^[CG][A-Z0-9]+$/.test(d.valor)
    ? `#${d.valor}`
    : d.valor;
}

/**
 * Reenvía a mano el aviso de "listo para desembolso" de una solicitud, para
 * cuando el automático no llegó. A diferencia de `notificar`, no se lo
 * calla: devuelve, por destino, si llegó o el error de Slack explicado, para
 * que el administrador sepa qué corregir.
 *
 * Se manda aunque los avisos estén apagados en /admin/notificaciones: quien
 * pulsa el botón lo pidió explícitamente. Los destinos son los suscritos a
 * `comprobante_listo_desembolso`.
 */
export async function reenviarAvisoDesembolso(
  dealId: string,
  enviadoPor: string,
): Promise<ResultadoReenvio> {
  const deal = await getDeal(dealId);
  if (!deal) return { ok: false, mensaje: "No se encontró la solicitud." };
  if (deal.comprobanteEntregaEstatus !== "completado") {
    return {
      ok: false,
      mensaje: "El comprobante de entrega de esta solicitud todavía no está verificado.",
    };
  }
  const config = await getNotificacionesConfig();
  const destinos = config.destinos.filter((d) => d.eventos.includes("comprobante_listo_desembolso"));
  if (destinos.length === 0) {
    return {
      ok: false,
      mensaje:
        "Ningún destino recibe el aviso “Listo para desembolso”. Actívalo en Notificaciones.",
    };
  }

  const mensaje = construirMensaje(
    {
      evento: "comprobante_listo_desembolso",
      dealId,
      fechaEntrega: deal.comprobanteFechaEntrega ?? null,
      verificadoPor: { como: "reenvio", por: enviadoPor },
    },
    await contexto(dealId),
    `${env.payDeskBaseUrl}/admin/revision`,
    await urlDealHubspot(dealId),
  );
  const resultados = await Promise.allSettled(destinos.map((d) => enviarA(d, mensaje)));
  return {
    ok: true,
    destinos: resultados.map((r, i) => {
      const destino = nombreDestino(destinos[i]);
      if (r.status === "fulfilled") return { destino, ok: true, mensaje: "Enviado." };
      logger.warn(`reenviarAvisoDesembolso: no llegó a ${destino} (deal ${dealId})`, r.reason);
      return { destino, ok: false, mensaje: explicarErrorSlack(r.reason) };
    }),
  };
}

/** Para el botón de prueba del admin: lanza el error real de Slack, a diferencia de `notificar`. */
export async function enviarPrueba(
  destino: Pick<DestinoNotificacion, "tipo" | "valor">,
  enviadoPor: string,
): Promise<void> {
  const channel = await resolverCanal(destino);
  await publicar(channel, "Prueba de notificaciones de Aviva Paydesk", [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `:wave: *Prueba de notificaciones de Aviva Paydesk*\nEnviada por ${esc(enviadoPor)}. Si ves esto, este destino está bien configurado.`,
      },
    },
  ]);
}

export type { EventoNotificacion };
