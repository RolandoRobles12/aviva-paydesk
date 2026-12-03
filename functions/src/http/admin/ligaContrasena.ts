import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { getAuth } from "firebase-admin/auth";
import { assertAdmin } from "../../auth/adminGuard";
import { getConcesionario, listConcesionarios } from "../../firestore/concesionariosRepository";
import { setConcesionarioUserStores } from "../../firestore/concesionarioUsersRepository";
import { accesosDeCorreo, yaTieneContrasena } from "../../concesionario/userSync";
import { crearLigaContrasena } from "../../firestore/ligasContrasenaRepository";
import { enviarCorreoContrasena } from "../../correo/enviar";

interface LigaContrasenaRequest {
  concesionarioId?: string;
  email?: string;
}

/**
 * Lo que comparten "Copiar liga" y "Reenviar correo": el correo tiene que
 * estar guardado en esa tienda (así el panel no se vuelve una forma de
 * sacar ligas de cualquier cuenta, de un admin por ejemplo), y si su cuenta
 * de Firebase Auth ya no existe se vuelve a crear con el acceso que el
 * catálogo le da (ver `accesosDeCorreo`).
 */
async function cuentaDeTienda(request: CallableRequest<LigaContrasenaRequest>) {
  const admin = assertAdmin(request);
  const concesionarioId = request.data?.concesionarioId;
  const email = request.data?.email?.trim().toLowerCase();
  if (!concesionarioId || !email) {
    throw new HttpsError("invalid-argument", "concesionarioId y email son requeridos");
  }

  const tienda = await getConcesionario(concesionarioId);
  if (!tienda) throw new HttpsError("not-found", "Tienda no encontrada");
  const enLaTienda = [...(tienda.usuarios ?? []), ...(tienda.vendedores ?? [])].some(
    (e) => e.trim().toLowerCase() === email,
  );
  if (!enLaTienda) {
    throw new HttpsError(
      "failed-precondition",
      "Ese correo no está guardado en esta tienda. Agrégalo y guarda primero.",
    );
  }

  const auth = getAuth();
  let user;
  let cuentaRecreada = false;
  try {
    user = await auth.getUserByEmail(email);
  } catch (err) {
    if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
    user = await auth.createUser({ email, emailVerified: false });
    const accesos = accesosDeCorreo(email, await listConcesionarios());
    await setConcesionarioUserStores(user.uid, email, accesos.concesionarioIds);
    await setConcesionarioUserStores(user.uid, email, accesos.vendedorIds, "vendedorIds");
    await auth.setCustomUserClaims(user.uid, { ...user.customClaims, ...accesos });
    cuentaRecreada = true;
  }
  return {
    admin,
    concesionarioId,
    email,
    tienda,
    user,
    cuentaRecreada,
    tieneContrasena: yaTieneContrasena(user),
    por: admin.email ?? admin.uid,
  };
}

/**
 * Genera la liga para crear (o restablecer) la contraseña de alguien de una
 * tienda, **sin mandar correo**: el admin la copia y se la manda por
 * WhatsApp o por donde sí le llegue.
 *
 * Existe porque hay tiendas a las que el correo de Firebase no les llega
 * (lo frena el filtro de su proveedor, cae en spam, el buzón no existe), y
 * reenviarlo con "Restablecer contraseña" solo repite el mismo envío.
 *
 * No es la liga de Firebase (vence en una hora y no se puede cambiar): es
 * una liga de Paydesk que dura 24 horas, sirve una vez, y deja sin efecto
 * las que se generaron antes para la misma persona. Ver
 * firestore/ligasContrasenaRepository.ts.
 *
 * Solo para correos que ya están guardados en esa tienda, así el panel no
 * se vuelve una forma de sacar ligas de cualquier cuenta (de un admin, por
 * ejemplo). Si la cuenta de Firebase Auth ya no existe, se vuelve a crear
 * con el acceso que el catálogo le da; ver `accesosDeCorreo`.
 */
export const adminLigaContrasena = onCall<LigaContrasenaRequest>(
  { region: "us-central1" },
  async (request) => {
    const c = await cuentaDeTienda(request);
    const liga = await crearLigaContrasena({ uid: c.user.uid, email: c.email, creadaPor: c.por });

    logger.info(
      `adminLigaContrasena: liga para ${c.email} (${c.concesionarioId}) generada por ${c.por}` +
        (c.cuentaRecreada ? " — la cuenta no existía y se volvió a crear" : ""),
    );

    return { liga, tieneContrasena: c.tieneContrasena, cuentaRecreada: c.cuentaRecreada };
  },
);

/**
 * La invitación o el correo para restablecer la contraseña, mandado desde
 * la cuenta de Google conectada en /admin/correo, con una liga de Paydesk
 * de 24 horas. Lo usan "Guardar" (a los correos nuevos) y "Reenviar correo".
 *
 * Sin cuenta conectada, o con su permiso roto, responde `via: "firebase"`
 * y el panel manda el correo de Firebase como antes, para que nadie se
 * quede sin invitación.
 */
export const adminEnviarCorreoContrasena = onCall<LigaContrasenaRequest>(
  { region: "us-central1", secrets: ["GOOGLE_OAUTH_CLIENT_SECRET", "SLACK_BOT_TOKEN"] },
  async (request) => {
    const c = await cuentaDeTienda(request);
    const r = await enviarCorreoContrasena({
      uid: c.user.uid,
      email: c.email,
      tieneContrasena: c.tieneContrasena,
      tienda: c.tienda.nombre,
      creadaPor: c.por,
    });
    if (r.ok) {
      logger.info(`adminEnviarCorreoContrasena: a ${c.email} (${c.concesionarioId}) desde ${r.remitente}, por ${c.por}`);
      return { via: "paydesk" as const, remitente: r.remitente, tieneContrasena: c.tieneContrasena };
    }
    if (r.motivo === "fallo") throw new HttpsError("unavailable", r.mensaje);
    return {
      via: "firebase" as const,
      aviso: r.motivo === "permiso-roto" ? r.mensaje : null,
      tieneContrasena: c.tieneContrasena,
    };
  },
);
