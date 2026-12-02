import { onCall, HttpsError } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import { getAuth } from "firebase-admin/auth";
import { assertAdmin } from "../../auth/adminGuard";
import { getConcesionario, listConcesionarios } from "../../firestore/concesionariosRepository";
import { setConcesionarioUserStores } from "../../firestore/concesionarioUsersRepository";
import { accesosDeCorreo, yaTieneContrasena } from "../../concesionario/userSync";
import { crearLigaContrasena } from "../../firestore/ligasContrasenaRepository";

interface LigaContrasenaRequest {
  concesionarioId?: string;
  email?: string;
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

    const liga = await crearLigaContrasena({
      uid: user.uid,
      email,
      creadaPor: admin.email ?? admin.uid,
    });
    const tieneContrasena = yaTieneContrasena(user);

    logger.info(
      `adminLigaContrasena: liga para ${email} (${concesionarioId}) generada por ` +
        `${admin.email ?? admin.uid}` +
        (cuentaRecreada ? " — la cuenta no existía y se volvió a crear" : ""),
    );

    return { liga, tieneContrasena, cuentaRecreada };
  },
);
