import { logger } from "firebase-functions/v2";
import { env } from "../config/env";
import { getRemitente, getRefreshToken, marcarEnvio } from "../firestore/correoRepository";
import { crearLigaContrasena, HORAS_LIGA } from "../firestore/ligasContrasenaRepository";
import { notificar } from "../notificaciones/notificar";
import { accessToken, enviarGmail, explicarErrorGoogle, GoogleError } from "./google";
import { armarMime, correoContrasena, type Correo } from "./plantillas";

/**
 * Manda un correo desde la cuenta de Google conectada en /admin/correo.
 *
 * Sin cuenta conectada, o con el permiso roto, no manda nada y lo dice
 * (`ok: false`): quien llama decide si cae al correo de Firebase, que
 * sigue funcionando igual que antes.
 */
export type ResultadoCorreo =
  | { ok: true; remitente: string }
  | { ok: false; motivo: "sin-remitente" | "permiso-roto" | "fallo"; mensaje: string };

/** Errores que no se arreglan reintentando: hay que reconectar o corregir la configuración. */
const DE_PERMISO = new Set(["invalid_grant", "invalid_client", "unauthorized_client", "sin_permiso_envio"]);

function esDePermiso(err: unknown): boolean {
  if (err instanceof GoogleError) return DE_PERMISO.has(err.codigo) || err.codigo === "insufficientPermissions";
  // El permiso guardado no se pudo descifrar (cambió el secreto del cliente).
  return err instanceof Error && /unable to authenticate data|Unsupported state/i.test(err.message);
}

/**
 * `forzar`: intentar aunque el último envío haya fallado por permiso (la
 * prueba del panel, para ver si ya quedó corregido sin reconectar).
 */
export async function enviarCorreo(
  para: string,
  correo: Correo,
  { forzar = false }: { forzar?: boolean } = {},
): Promise<ResultadoCorreo> {
  const remitente = await getRemitente();
  if (!remitente) {
    return { ok: false, motivo: "sin-remitente", mensaje: "No hay una cuenta de Google conectada para mandar correo." };
  }
  if (remitente.error && !forzar) return { ok: false, motivo: "permiso-roto", mensaje: remitente.error };

  try {
    const refresh = await getRefreshToken();
    if (!refresh) throw new GoogleError("invalid_grant");
    await enviarGmail(await accessToken(refresh), armarMime(remitente.email, para, correo));
    await marcarEnvio({ ok: true });
    return { ok: true, remitente: remitente.email };
  } catch (err) {
    const mensaje = explicarErrorGoogle(err);
    logger.error(`enviarCorreo: no salió el correo a ${para} desde ${remitente.email}`, err);
    if (!esDePermiso(err)) return { ok: false, motivo: "fallo", mensaje };
    // A partir de aquí los correos salen por Firebase hasta que alguien
    // reconecte la cuenta; se avisa una vez, no en cada correo.
    const yaAvisado = Boolean(remitente.error);
    await marcarEnvio({ ok: false, error: mensaje });
    if (!yaAvisado) await notificar({
      evento: "error_sistema",
      titulo: "El correo de Paydesk se desconectó",
      detalle: `${mensaje} Mientras tanto, las invitaciones salen por el correo de Firebase (su liga vence en 1 hora). Cuenta: ${remitente.email}.`,
    });
    return { ok: false, motivo: "permiso-roto", mensaje };
  }
}

/**
 * Invitación o restablecer contraseña con una liga de Paydesk de 24 horas.
 * La liga se crea solo si hay por dónde mandarla: crearla invalida las
 * anteriores de la misma persona.
 */
export async function enviarCorreoContrasena(p: {
  uid: string;
  email: string;
  tieneContrasena: boolean;
  tienda?: string | null;
  creadaPor: string;
}): Promise<ResultadoCorreo> {
  const remitente = await getRemitente();
  if (!remitente) {
    return { ok: false, motivo: "sin-remitente", mensaje: "No hay una cuenta de Google conectada para mandar correo." };
  }
  if (remitente.error) return { ok: false, motivo: "permiso-roto", mensaje: remitente.error };

  const liga = await crearLigaContrasena({ uid: p.uid, email: p.email, creadaPor: p.creadaPor });
  const url = `${env.payDeskBaseUrl}/restablecer?liga=${encodeURIComponent(liga)}`;
  return enviarCorreo(
    p.email,
    correoContrasena({
      email: p.email,
      url,
      horas: HORAS_LIGA,
      tieneContrasena: p.tieneContrasena,
      tienda: p.tienda,
    }),
  );
}
