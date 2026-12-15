import { env } from "../../config/env";
import { enviarCorreo } from "../../correo/enviar";
import type { Correo } from "../../correo/plantillas";
import { logActivity, SISTEMA } from "../lib/activityLog";
import { pareceCorreo } from "../lib/text";

export const urlFormulario = (token: string) => `${env.payDeskBaseUrl}/expediente/${token}`;
export const urlPanel = (expedienteId: string) => `${env.payDeskBaseUrl}/admin/expedientes/${expedienteId}`;

/**
 * Manda un correo al concesionario desde la cuenta de Google de Paydesk
 * (/admin/correo) y deja el resultado en la bitácora del expediente. Nunca
 * lanza: un correo que no salió no deshace la acción que lo disparó; Legal
 * lo ve en la bitácora y puede copiar el enlace a mano.
 */
export async function enviarYRegistrar(
  expedienteId: string | null,
  tipo: string,
  correo: Correo,
  para: string | string[],
): Promise<boolean> {
  const destinos = [
    ...new Set((Array.isArray(para) ? para : [para]).map((x) => x.trim().toLowerCase()).filter(pareceCorreo)),
  ];
  let todos = destinos.length > 0;
  for (const d of destinos) {
    const r = await enviarCorreo(d, correo);
    if (r.ok) {
      await logActivity({
        expedienteId,
        tipo: `correo_${tipo}`,
        mensaje: `Correo "${correo.asunto}" enviado a ${d}`,
        actor: SISTEMA,
      });
    } else {
      todos = false;
      await logActivity({
        expedienteId,
        tipo: `correo_${tipo}_fallo`,
        nivel: "error",
        mensaje: `No se pudo enviar "${correo.asunto}" a ${d}: ${r.mensaje}`,
        actor: SISTEMA,
      });
    }
  }
  return todos;
}
