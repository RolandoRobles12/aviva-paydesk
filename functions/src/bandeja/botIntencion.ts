import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { logger } from "firebase-functions/v2";
import { z } from "zod";
import { KYC } from "../kyc/config";
import type { DocumentoPendiente, Intencion } from "./botMenu";

/**
 * La única parte del asistente con IA: entender un mensaje escrito con palabras
 * («ya les mando el estado de cuenta», «¿cómo va mi trámite?») y elegir UNA de las
 * opciones fijas del menú. Claude no redacta nada que se le mande a la tienda: solo
 * clasifica, con salida estructurada, y todo lo que se contesta son los textos fijos
 * de botMenu.ts. Si no está seguro, o falla, el asistente muestra el menú.
 */
const MODELO = "claude-haiku-5-5";

const SISTEMA = `Clasificas mensajes de WhatsApp que un concesionario (dueño o encargado de una tienda de materiales) le manda al asistente de Aviva sobre su expediente de alta. No respondes al concesionario: solo eliges la intención.

Intenciones:
- "estado": pregunta cómo va su expediente, qué le falta, si ya lo revisaron, cuándo firma.
- "documento": quiere enviar o está enviando un documento (por ejemplo: "les mando la INE", "aquí va el comprobante de domicilio").
- "enlace": pide el link o formulario, o dice que no lo tiene o que no le abre.
- "persona": pide hablar con alguien, tiene una queja, una duda que no es de las anteriores (capacitación, crédito, pagos, equipo, fechas) o algo urgente.
- "saludo": solo saluda o agradece, sin pedir nada más.
- "otro": no queda claro.

Si la intención es "documento" y el mensaje dice cuál de la lista de documentos pendientes es, pon su número en "documento"; si no lo dice o no está en la lista, pon null. Nunca inventes un número que no esté en la lista. Ante la duda entre dos intenciones, elige "otro".`;

const Salida = z.object({
  intencion: z.enum(["estado", "documento", "enlace", "persona", "saludo", "otro"]),
  documento: z.number().int().nullable(),
});

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  client ??= new Anthropic({ apiKey: KYC.anthropicApiKey, timeout: 20_000, maxRetries: 1 });
  return client;
}

/** La intención del mensaje, o null si no se pudo clasificar (el asistente muestra el menú). */
export async function interpretar(texto: string, pendientes: DocumentoPendiente[]): Promise<Intencion | null> {
  const lista = pendientes.length
    ? pendientes.map((d, i) => `${i + 1}. ${d.nombre}`).join("\n")
    : "(no hay documentos pendientes)";
  try {
    const r = await anthropic().beta.messages.parse({
      model: MODELO,
      max_tokens: 200,
      output_config: { format: betaZodOutputFormat(Salida) },
      system: SISTEMA,
      messages: [
        {
          role: "user",
          content: `Documentos pendientes:\n${lista}\n\nMensaje del concesionario:\n"""${texto.slice(0, 1000)}"""`,
        },
      ],
    });
    const salida = r.parsed_output;
    if (!salida) return null;
    const documento =
      salida.documento && salida.documento >= 1 && salida.documento <= pendientes.length
        ? pendientes[salida.documento - 1].slotId
        : null;
    return { tipo: salida.intencion, documentoSlotId: salida.intencion === "documento" ? documento : null };
  } catch (err) {
    logger.warn("bot: no se pudo interpretar un mensaje; se muestra el menú", err);
    return null;
  }
}
