import { getAuth, type UserRecord } from "firebase-admin/auth";
import {
  getConcesionarioUser,
  setConcesionarioUserStores,
  type CampoAcceso,
} from "../firestore/concesionarioUsersRepository";

/**
 * Whether this account already has a password the person can sign in with.
 *
 * An account we created with `createUser({ email })` and nothing else has
 * no sign-in provider attached at all — the `password` provider only shows
 * up once they complete the reset link and actually set one. So this is
 * what separates "invited, never finished" from "already using Paydesk".
 */
export function yaTieneContrasena(user: UserRecord): boolean {
  return user.providerData.some((p) => p.providerId === "password");
}

/**
 * Reconciles one store's invited-emails list with Firebase Auth, the
 * reverse index, and each affected user's custom claim.
 *
 * For every newly-added email: creates a bare Firebase Auth account if
 * none exists yet (no usable password — the caller is expected to trigger
 * Firebase's own password-reset email right after this returns, which is
 * how that bare account gets turned into one the person can actually sign
 * in with; see lib/firebase.ts on the frontend, `sendPasswordResetEmail`).
 * For every removed email: leaves the Auth account alone (other stores
 * may still need it) and just drops this store from their claim.
 *
 * Added emails are split in two, because the same person can be invited to
 * a second store and that must NOT read as a fresh invite:
 * - `invitados` — needs the email: either brand new, or invited before but
 *   never finished setting a password.
 * - `yaActivos` — already signed in with their own password. Adding them
 *   here only widens `concesionarioIds`; sending "crea tu contraseña"
 *   again would suggest the existing one stopped working.
 *
 * A user's `concesionarioIds` claim is always recomputed from the
 * reverse-index doc after either kind of change, since the same email can
 * be invited to more than one store. `setCustomUserClaims` replaces the
 * *entire* claims object, so every call here spreads the account's
 * existing claims first — otherwise inviting an Aviva admin's own email to
 * a store (e.g. to test the concesionario view) would silently wipe their
 * `admin: true` claim, and vice versa in adminCreateAdmin.
 */
export async function syncConcesionarioUsuarios(
  concesionarioId: string,
  previousEmails: string[],
  nextEmails: string[],
  /**
   * `concesionarioIds` para la gente de la tienda (acceso completo);
   * `vendedorIds` para vendedores externos (solo consulta). Mismo flujo de
   * invitación, distinto claim.
   */
  campo: CampoAcceso = "concesionarioIds",
): Promise<{ invitados: string[]; yaActivos: string[] }> {
  const before = new Set(previousEmails);
  const after = new Set(nextEmails);
  const added = nextEmails.filter((e) => !before.has(e));
  const removed = previousEmails.filter((e) => !after.has(e));

  const auth = getAuth();
  const invitados: string[] = [];
  const yaActivos: string[] = [];

  for (const email of added) {
    let user;
    try {
      user = await auth.getUserByEmail(email);
      if (yaTieneContrasena(user)) yaActivos.push(email);
      else invitados.push(email);
    } catch (err) {
      if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
      user = await auth.createUser({ email, emailVerified: false });
      invitados.push(email);
    }
    const record = await getConcesionarioUser(user.uid);
    const ids = new Set(record?.[campo] ?? []);
    ids.add(concesionarioId);
    const lista = [...ids];
    await setConcesionarioUserStores(user.uid, email, lista, campo);
    await auth.setCustomUserClaims(user.uid, { ...user.customClaims, [campo]: lista });
  }

  for (const email of removed) {
    let user;
    try {
      user = await auth.getUserByEmail(email);
    } catch (err) {
      if ((err as { code?: string }).code === "auth/user-not-found") continue;
      throw err;
    }
    const record = await getConcesionarioUser(user.uid);
    const lista = (record?.[campo] ?? []).filter((id) => id !== concesionarioId);
    await setConcesionarioUserStores(user.uid, email, lista, campo);
    await auth.setCustomUserClaims(user.uid, { ...user.customClaims, [campo]: lista });
  }

  return { invitados, yaActivos };
}

/**
 * Qué tiendas debe ver un correo según el catálogo: dónde tiene acceso
 * completo (`usuarios`) y dónde es asesor de ventas (`vendedores`).
 *
 * Sirve para reconstruir el claim de una cuenta de Firebase Auth que ya no
 * existe aunque el correo siga en las tiendas (alguien la borró desde la
 * consola, por ejemplo). En ese caso el correo de "crea tu contraseña" no
 * llega nunca y Firebase no avisa: con la protección contra enumeración de
 * correos, pedirlo para una cuenta inexistente responde "enviado" igual.
 */
export function accesosDeCorreo(
  email: string,
  tiendas: { concesionarioId: string; usuarios?: string[]; vendedores?: string[] }[],
): { concesionarioIds: string[]; vendedorIds: string[] } {
  const correo = email.trim().toLowerCase();
  const tiene = (lista: string[] | undefined) =>
    (lista ?? []).some((e) => e.trim().toLowerCase() === correo);
  return {
    concesionarioIds: tiendas.filter((t) => tiene(t.usuarios)).map((t) => t.concesionarioId),
    vendedorIds: tiendas.filter((t) => tiene(t.vendedores)).map((t) => t.concesionarioId),
  };
}

/**
 * El `oobCode` de una liga de restablecer contraseña que generó Firebase.
 * Es lo único que necesita nuestra pantalla /restablecer, así que con él se
 * arma la liga directa a Paydesk en lugar de pasar por la página genérica
 * de Firebase. Null si la liga no trae código.
 */
export function oobCodeDeLiga(liga: string): string | null {
  try {
    return new URL(liga).searchParams.get("oobCode") || null;
  } catch {
    return null;
  }
}
