import { initializeApp } from "firebase/app";
import {
  getToken as getAppCheckToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from "firebase/app-check";
import {
  browserLocalPersistence,
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import type {
  PayDeskConcesionario,
  PayDeskDeal,
  RevisionDocumento,
  VerificacionDocumento,
} from "../types/deal";
import type {
  ValeAdmin,
  ValeIntento,
  ValePublico,
  ValeReporte,
  ValidacionVale,
} from "../types/vale";
import type {
  AdminAuditEntry,
  AdminConcesionario,
  AdminUser,
  FieldDictionary,
  FieldLabels,
  StageDateProperties,
  EtapaConfig,
  AdminRol,
} from "../types/admin";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);

/**
 * App Check (reCAPTCHA Enterprise): demuestra al backend que la llamada
 * viene de este sitio y no de un script. Solo se activa si el despliegue
 * trae la llave del sitio; el backend lo exige solo con
 * APP_CHECK_ENFORCE=true (ver functions/src/auth/appCheck.ts).
 */
const APP_CHECK_SITE_KEY = import.meta.env.VITE_APP_CHECK_SITE_KEY as string | undefined;
const appCheck: AppCheck | null = APP_CHECK_SITE_KEY
  ? initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    })
  : null;

/** Encabezado de App Check para las llamadas `fetch` directas (las subidas); vacío si no está activo. */
export async function encabezadoAppCheck(): Promise<Record<string, string>> {
  if (!appCheck) return {};
  try {
    const { token } = await getAppCheckToken(appCheck, false);
    return { "X-Firebase-AppCheck": token };
  } catch {
    return {};
  }
}
export const auth = getAuth(app);

/**
 * Solo para desarrollo y pruebas: con VITE_AUTH_EMULATOR_URL (p. ej.
 * http://127.0.0.1:9099) la sesión se hace contra el emulador de Firebase
 * Auth. En producción la variable va vacía.
 */
const AUTH_EMULATOR_URL = import.meta.env.VITE_AUTH_EMULATOR_URL as string | undefined;
if (AUTH_EMULATOR_URL) {
  connectAuthEmulator(auth, AUTH_EMULATOR_URL, { disableWarnings: true });
}

/**
 * Toda sesión vive en el equipo, no en la pestaña (ver loginConcesionario).
 * Las que se abrieron cuando el login todavía tenía la casilla "Mantener
 * sesión iniciada" desmarcada quedaron guardadas por pestaña, y con ellas
 * cada pestaña nueva seguía pidiendo entrar aunque el login ya no tuviera
 * la casilla. Al abrir Paydesk, setPersistence mueve la sesión que haya
 * al almacenamiento del equipo; con una que ya estaba ahí no hace nada.
 */
void auth
  .authStateReady()
  .then(() => setPersistence(auth, browserLocalPersistence))
  .catch(() => {
    // Si falla, la sesión sigue donde estaba: a lo más hay que entrar otra vez.
  });
// Which language Firebase renders its auth emails in (invite, password
// reset) — independent of the template's configured language in Console.
// Without this it defaults to English regardless of that setting, which is
// exactly what happened: the "Restablecer contraseña" template was already
// in español but the emails kept arriving in English.
auth.languageCode = "es";
export const db = getFirestore(app);
export const functions = getFunctions(app);

// --- Concesionario ---
//
// A concesionario user is a real Firebase Auth email/password account,
// created (bare, no usable password) the moment an admin invites their
// email to a store — see functions/src/concesionario/userSync.ts. That
// invite, and "olvidé mi contraseña" below, both work the same way: they
// call Firebase's own sendPasswordResetEmail, which is what turns a bare
// account into one the person can actually sign in with. Nothing custom
// to send that email ourselves — see the "Envío de correo" decision this
// was built around.

/** A dónde entra cada cuenta: la tienda completa, o la consulta de vendedor externo. */
export type DestinoTienda = "/solicitudes" | "/consulta";

/**
 * Qué tipo de acceso trae una sesión. Quien es de la tienda en al menos
 * una entra a /solicitudes (y, si además es vendedor en otras, ve la
 * pestaña de consulta); quien solo es vendedor externo, a /consulta.
 */
export async function accesoDeSesion(user: User): Promise<{
  tienda: boolean;
  vendedor: boolean;
}> {
  const { claims } = await user.getIdTokenResult();
  const lleno = (v: unknown) => Array.isArray(v) && v.length > 0;
  return { tienda: lleno(claims.concesionarioIds), vendedor: lleno(claims.vendedorIds) };
}

/**
 * Signed in, but this account isn't invited to any store — drop the
 * session rather than leave the user in a half-authenticated state the
 * page would keep rejecting. Access is granted from the admin catalog,
 * never by the app itself.
 */
async function requireConcesionarioClaim(user: User): Promise<DestinoTienda> {
  const acceso = await accesoDeSesion(user);
  if (acceso.tienda) return "/solicitudes";
  if (acceso.vendedor) return "/consulta";
  await signOut(auth);
  throw new Error("Esta cuenta no tiene acceso a ninguna tienda todavía.");
}

/**
 * Si ya hay una sesión abierta en este navegador, a dónde debe entrar:
 * su lista de tienda, la consulta de vendedor o el panel. Null si no hay
 * sesión (o la cuenta no tiene ningún acceso).
 *
 * Existe porque las pantallas de entrada (`/` y `/admin`) mostraban el
 * formulario aunque la sesión siguiera viva: quien abría una ventana nueva
 * en la dirección principal creía que Paydesk lo había sacado. Espera a
 * que Firebase restaure la sesión guardada antes de responder.
 */
export async function destinoDeSesionAbierta(
  perfil: "tienda" | "admin",
): Promise<DestinoTienda | "/admin/inicio" | null> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  if (perfil === "admin") {
    const { claims } = await user.getIdTokenResult();
    return claims.admin === true ? "/admin/inicio" : null;
  }
  const acceso = await accesoDeSesion(user);
  if (acceso.tienda) return "/solicitudes";
  if (acceso.vendedor) return "/consulta";
  return null;
}

/**
 * Signs a concesionario (or vendedor) in with email + password.
 *
 * The session is always saved on this device, the same as the admin's:
 * every tab and window shares it and it survives closing the browser,
 * until the person taps "Salir". There used to be a "Mantener sesión
 * iniciada" checkbox, but unchecked it made Firebase keep the session per
 * tab, so every new tab or window asked to sign in again — which stores
 * read as Paydesk kicking them out. Set before signing in, since Firebase
 * applies persistence to the sign-in call itself.
 */
export async function loginConcesionario(email: string, password: string) {
  await setPersistence(auth, browserLocalPersistence);
  const credential = await signInWithEmailAndPassword(auth, email, password);
  return requireConcesionarioClaim(credential.user);
}

/**
 * "Olvidé mi contraseña" — and also what an invite becomes once the
 * invited person uses it.
 *
 * `actionCodeSettings.url` + `handleCodeInApp: true` route the email link
 * straight into RestablecerContrasenaPage (our own, Paydesk-branded
 * screen) instead of Firebase's generic, unbranded default handler at
 * `<authDomain>/__/auth/action`.
 */
export async function enviarRestablecerContrasena(email: string) {
  await sendPasswordResetEmail(auth, email, {
    url: `${window.location.origin}/restablecer`,
    handleCodeInApp: true,
  });
}

export const getConcesionarioDealsCallable = httpsCallable<
  void,
  {
    concesionarios: PayDeskConcesionario[];
    deals: PayDeskDeal[];
    labels: FieldLabels;
    etapas: EtapaConfig[];
    /** Rollout cutoff per store (concesionarioId → ISO date | null). */
    rolloutPorTienda: Record<string, string | null>;
    origenDisposicion: OrigenDisposicion;
    /** Avance de quien entró en la capacitación; null solo con un backend anterior. */
    capacitacion: CapacitacionTienda | null;
  }
>(functions, "getConcesionarioDeals");

// --- Vendedor externo ---

/** Lo que ve un vendedor externo de cada cliente (ver functions/src/vendedor/proyeccion.ts). */
export type DealVendedor = Pick<
  PayDeskDeal,
  | "dealId"
  | "concesionarioId"
  | "cliente"
  | "fechaSolicitud"
  | "montoAprobado"
  | "estatusKyc"
  | "cotizacionEstatus"
  | "creditoLiberadoFecha"
  | "disposicionCreditoFecha"
  | "comprobanteEntregaEstatus"
  | "desembolsoFecha"
  | "etapasExtra"
>;

/** Solo lectura: clientes aprobados de las tiendas donde la cuenta es vendedor externo. */
export const getVendedorClientesCallable = httpsCallable<
  void,
  {
    concesionarios: PayDeskConcesionario[];
    clientes: DealVendedor[];
    etapas: EtapaConfig[];
    /** Su avance en el curso del vendedor; null solo con un backend anterior. */
    capacitacion?: CapacitacionTienda | null;
    consultadoEn: string;
  }
>(functions, "getVendedorClientes");

// --- Capacitación ---

/** Avance propio en la capacitación (ver functions/src/firestore/capacitacionRepository.ts). */
export interface CapacitacionTienda {
  completadas: string[];
  total: number;
  completa: boolean;
  bienvenidaVista: boolean;
}

/** Lo que ve Aviva de cada correo invitado. */
export interface CapacitacionAdmin {
  /** El curso de su perfil; ausente en respuestas de antes del curso del vendedor. */
  curso?: "tienda" | "vendedor";
  completadas: number;
  total: number;
  completaEn: string | null;
  actualizadaEn: string | null;
}

/** Anota una lección pasada y/o que ya vio la bienvenida. Solo agrega. */
export const guardarCapacitacionCallable = httpsCallable<
  { leccion?: string; bienvenidaVista?: boolean },
  CapacitacionTienda
>(functions, "guardarCapacitacion");

// --- Vale de un solo uso ---

/**
 * Valida el código que el cliente presenta en la caja. NO lo consume:
 * la tienda puede consultarlo las veces que necesite. Cada llamada queda
 * registrada en la bitácora del vale, incluidas las que fallan.
 */
export const validarValeCallable = httpsCallable<
  { codigo: string; medio: "escaneo" | "manual" },
  ValidacionVale
>(functions, "validarVale");

/** El paso que sí quema el vale, con el monto realmente vendido. */
export const confirmarDisposicionCallable = httpsCallable<
  { codigo: string; montoDispuesto: number },
  | { ok: true; codigo: string; montoDispuesto: number; cliente: string | null }
  | ({ ok: false } & ValidacionVale)
>(functions, "confirmarDisposicion");

/**
 * La página pública del vale. Es la única llamada de Paydesk sin sesión:
 * el destinatario es el cliente final, y lo que autoriza es el token de
 * la URL que le llegó por WhatsApp.
 */
export const getValeCallable = httpsCallable<{ token: string }, ValePublico>(
  functions,
  "getVale",
);

// --- Admin ---

/**
 * Signed in, but not an admin — drop the session rather than leave the
 * user in a half-authenticated state the panel would keep rejecting.
 * The `admin` claim is granted out of band (see docs/ARCHITECTURE.md —
 * "Alta de administradores"); having any account, Google or otherwise,
 * is not enough on its own.
 */
async function requireAdminClaim(user: User) {
  const token = await user.getIdTokenResult();
  if (token.claims.admin !== true) {
    await signOut(auth);
    throw new Error("Esta cuenta no tiene acceso al panel de administración.");
  }
  return user;
}

const googleProvider = new GoogleAuthProvider();

/**
 * Admins only ever sign in with Google (see docs/ARCHITECTURE.md — "Alta de
 * administradores"). Like the store login, the session always persists
 * across tabs and browser restarts. Set before signing in, since Firebase
 * applies persistence to the sign-in call itself.
 */
export async function loginAdminWithGoogle() {
  await setPersistence(auth, browserLocalPersistence);
  const credential = await signInWithPopup(auth, googleProvider);
  return requireAdminClaim(credential.user);
}

export const adminListConcesionariosCallable = httpsCallable<
  void,
  {
    concesionarios: AdminConcesionario[];
    /** Correo en minúsculas → avance. Quien nunca entró a la capacitación no aparece. */
    capacitacionPorCorreo?: Record<string, CapacitacionAdmin>;
  }
>(functions, "adminListConcesionarios");

export const adminUpdateConcesionarioCallable = httpsCallable<
  {
    concesionarioId: string;
    nombre?: string;
    /** Full replacement list of invited emails, or omit to leave untouched. */
    usuarios?: string[];
    /** Lista completa de vendedores externos (solo consulta), u omitir para no tocarla. */
    vendedores?: string[];
    rolloutDesde?: string | null;
    /** Tienda de prueba (solo super admin). */
    prueba?: boolean;
  },
  {
    ok: true;
    /** Added emails that still need the "create your password" email. */
    invitados: string[];
    /** Added emails that already had a working password — do NOT email them. */
    yaActivos: string[];
  }
>(functions, "adminUpdateConcesionario");

/**
 * La liga para crear o restablecer la contraseña de alguien de la tienda,
 * sin mandar correo: para cuando el correo de Firebase no le llega.
 * Devuelve el código; la liga completa la arma `ligaRestablecer`.
 */
export const adminLigaContrasenaCallable = httpsCallable<
  { concesionarioId: string; email: string },
  {
    /** Token de la liga de Paydesk: dura 24 horas y sirve una vez. */
    liga: string;
    /** false: nunca terminó de crear su contraseña (la invitación sigue pendiente). */
    tieneContrasena: boolean;
    /** La cuenta no existía en Firebase Auth y se volvió a crear con sus tiendas. */
    cuentaRecreada: boolean;
  }
>(functions, "adminLigaContrasena");

/**
 * La liga a nuestra pantalla /restablecer con una liga de Paydesk (24 h).
 * El correo de Firebase llega a la misma pantalla, pero con `oobCode`.
 */
export function ligaRestablecer(liga: string): string {
  return `${window.location.origin}/restablecer?liga=${encodeURIComponent(liga)}`;
}

/** A qué correo es una liga de Paydesk, si sigue válida. Sin sesión. */
export const verLigaContrasenaCallable = httpsCallable<
  { liga: string },
  { email: string; expira: string }
>(functions, "verLigaContrasena");

/**
 * Invitación o restablecer contraseña a alguien de una tienda. Sale de la
 * cuenta de Google conectada en /admin/correo, con liga de Paydesk de 24 h;
 * sin cuenta conectada (o con su permiso roto) se manda el correo de
 * Firebase como antes, cuya liga vence en 1 hora.
 */
export async function enviarCorreoContrasena(
  concesionarioId: string,
  email: string,
): Promise<{ via: "paydesk"; remitente: string } | { via: "firebase"; aviso: string | null }> {
  const { data } = await adminEnviarCorreoContrasenaCallable({ concesionarioId, email });
  if (data.via === "paydesk") return { via: "paydesk", remitente: data.remitente };
  await enviarRestablecerContrasena(email);
  return { via: "firebase", aviso: data.aviso };
}

const adminEnviarCorreoContrasenaCallable = httpsCallable<
  { concesionarioId: string; email: string },
  | { via: "paydesk"; remitente: string; tieneContrasena: boolean }
  | { via: "firebase"; aviso: string | null; tieneContrasena: boolean }
>(functions, "adminEnviarCorreoContrasena");

const pedirLigaContrasenaCallable = httpsCallable<{ email: string }, { via: "paydesk" | "firebase" }>(
  functions,
  "pedirLigaContrasena",
);

/** "¿Olvidaste tu contraseña?": por la cuenta de Google de Paydesk si hay una conectada, si no por Firebase. */
export async function recuperarContrasena(email: string): Promise<void> {
  const { data } = await pedirLigaContrasenaCallable({ email });
  if (data.via === "firebase") await enviarRestablecerContrasena(email);
}

export interface RemitenteCorreo {
  email: string;
  conectadoPor: string;
  conectadoEn: string;
  error: string | null;
  errorEn: string | null;
  ultimoEnvio: string | null;
}

export const adminGetCorreoCallable = httpsCallable<
  void,
  { remitente: RemitenteCorreo | null; clientId: string | null; scopes: string[] }
>(functions, "adminGetCorreo");

export const adminConectarCorreoCallable = httpsCallable<
  { code: string; redirectUri: string },
  { email: string }
>(functions, "adminConectarCorreo");

export const adminDesconectarCorreoCallable = httpsCallable<void, { ok: true }>(
  functions,
  "adminDesconectarCorreo",
);

export const adminProbarCorreoCallable = httpsCallable<void, { ok: boolean; mensaje: string }>(
  functions,
  "adminProbarCorreo",
);

/** Guarda la contraseña con una liga de Paydesk. Sin sesión. */
export const crearContrasenaConLigaCallable = httpsCallable<
  { liga: string; password: string },
  { ok: true; email: string }
>(functions, "crearContrasenaConLiga");

export const adminGetFieldDictionaryCallable = httpsCallable<
  void,
  { campos: FieldDictionary; defaults: FieldDictionary }
>(functions, "adminGetFieldDictionary");

export const adminSetFieldDictionaryCallable = httpsCallable<
  { campos: FieldDictionary },
  { ok: true }
>(functions, "adminSetFieldDictionary");

export const adminListAdminsCallable = httpsCallable<
  void,
  { admins: AdminUser[]; auditLog: AdminAuditEntry[] }
>(functions, "adminListAdmins");

export const adminCreateAdminCallable = httpsCallable<
  { email: string; rol: AdminRol },
  { ok: true }
>(functions, "adminCreateAdmin");

export const adminSetAdminRolCallable = httpsCallable<
  { uid: string; rol: AdminRol },
  { ok: true }
>(functions, "adminSetAdminRol");

export const adminRevokeAdminCallable = httpsCallable<
  { uid: string },
  { ok: true }
>(functions, "adminRevokeAdmin");

export interface TiendaSolicitudes {
  concesionarioId: string;
  nombre: string;
  numero: string | null;
  /** Correos con acceso a la tienda: a quién buscar para dar seguimiento. */
  usuarios: string[];
  /** Tienda de prueba: sus solicitudes no cuentan en los pendientes. */
  prueba: boolean;
  rolloutDesde: string | null;
}

/** Todas las solicitudes vivas de todas las tiendas, para /admin/solicitudes. */
export const adminListSolicitudesCallable = httpsCallable<
  void,
  {
    deals: PayDeskDeal[];
    tiendas: TiendaSolicitudes[];
    labels: FieldLabels;
    etapas: EtapaConfig[];
    origenDisposicion: OrigenDisposicion;
  }
>(functions, "adminListSolicitudes");

/** La verificación de los documentos de las solicitudes en pantalla (máximo 60). */
export const adminVerificacionesSolicitudesCallable = httpsCallable<
  { dealIds: string[] },
  {
    verificaciones: Record<
      string,
      { cotizacion: VerificacionDocumento | null; comprobante: VerificacionDocumento | null }
    >;
  }
>(functions, "adminVerificacionesSolicitudes");

export const adminGetFieldLabelsCallable = httpsCallable<
  void,
  { etiquetas: FieldLabels; defaults: FieldLabels }
>(functions, "adminGetFieldLabels");

export const adminSetFieldLabelsCallable = httpsCallable<
  { etiquetas: FieldLabels },
  { ok: true }
>(functions, "adminSetFieldLabels");

// Matches the backend's timeoutSeconds (540s) — the default 70s client
// timeout would give up on a large backfill long before the function does.
export const adminSyncConstruramaCallable = httpsCallable<
  void,
  {
    ok: true;
    totalFound: number;
    synced: number;
    newStores: number;
    skippedNoConcesionario: number;
    failed: number;
  }
>(functions, "adminSyncConstrurama", { timeout: 540_000 });

export const adminGetStageDatePropertiesCallable = httpsCallable<
  void,
  { propiedades: StageDateProperties; defaults: StageDateProperties }
>(functions, "adminGetStageDateProperties");

export const adminSetStageDatePropertiesCallable = httpsCallable<
  { propiedades: Partial<StageDateProperties> },
  { ok: true }
>(functions, "adminSetStageDateProperties");

export const adminGetRolloutCallable = httpsCallable<
  void,
  { fechaRollout: string | null }
>(functions, "adminGetRollout");

export const adminSetRolloutCallable = httpsCallable<
  { fechaRollout: string | null },
  { ok: true }
>(functions, "adminSetRollout");

export const adminGetValeCallable = httpsCallable<
  { dealId: string },
  {
    deal: {
      dealId: string;
      cliente: string | null;
      montoAprobado: number | null;
      creditoLiberadoFecha: string | null;
    };
    vale: ValeAdmin | null;
  }
>(functions, "adminGetVale");

export const adminReemitirValeCallable = httpsCallable<
  { dealId: string },
  { ok: true; vale: ValeAdmin }
>(functions, "adminReemitirVale");

export const adminGetValeConfigCallable = httpsCallable<
  void,
  { vigenciaHoras: number }
>(functions, "adminGetValeConfig");

export const adminSetValeConfigCallable = httpsCallable<
  { vigenciaHoras: number },
  { ok: true }
>(functions, "adminSetValeConfig");

export const adminValeReporteCallable = httpsCallable<void, ValeReporte>(
  functions,
  "adminValeReporte",
);

export const adminValeIntentosCallable = httpsCallable<
  { limite?: number },
  { intentos: ValeIntento[] }
>(functions, "adminValeIntentos");

export const adminGetCancelStagesCallable = httpsCallable<
  void,
  { etapas: string[]; defaults: string[] }
>(functions, "adminGetCancelStages");

export const adminSetCancelStagesCallable = httpsCallable<
  { etapas: string[] },
  { ok: true }
>(functions, "adminSetCancelStages");

export async function logout() {
  await signOut(auth);
}

export const adminGetEtapasCallable = httpsCallable<
  void,
  { etapas: EtapaConfig[]; defaults: EtapaConfig[] }
>(functions, "adminGetEtapas");

export const adminSetEtapasCallable = httpsCallable<
  { etapas: EtapaConfig[] },
  { ok: true }
>(functions, "adminSetEtapas");

/** De dónde sale la fecha de "Disposición del crédito". Ver functions/src/firestore/disposicionConfigRepository.ts. */
export type OrigenDisposicion = "paydesk" | "hubspot";

export const adminGetDisposicionCallable = httpsCallable<void, { origen: OrigenDisposicion }>(
  functions,
  "adminGetDisposicion",
);

export const adminSetDisposicionCallable = httpsCallable<
  { origen: OrigenDisposicion },
  { ok: true; revisados: number; actualizados: number }
>(functions, "adminSetDisposicion");

export type ModoOcr = "automatico" | "apagado";
export type ModeloIA = "sonnet" | "haiku";
export type EsfuerzoIA = "low" | "medium" | "high";

/** Configuración → IA: los modelos de cada uso y los interruptores (functions/src/http/admin/ia.ts). */
export interface ConfigIA {
  modelos: {
    verificacion: { modelo: ModeloIA };
    expedientes: { modelo: ModeloIA; effort: EsfuerzoIA };
    asistente: { modelo: ModeloIA };
  };
  verificacion: { modo: ModoOcr };
  asistente: { activo: boolean };
}

export interface RespuestaConfigIA extends ConfigIA {
  asistente: { activo: boolean; desdeMs: number | null; bandejaFaltante: string[] };
}

export const adminIaGetConfigCallable = httpsCallable<void, RespuestaConfigIA>(functions, "adminIaGetConfig");

export const adminIaSetConfigCallable = httpsCallable<ConfigIA, { ok: true }>(functions, "adminIaSetConfig");

export const adminIaProbarCallable = httpsCallable<void, { ok: boolean; mensaje: string }>(functions, "adminIaProbar");

export interface RevisionPendiente {
  dealId: string;
  tipo: "cotizacion" | "comprobante";
  cliente: string | null;
  tienda: string | null;
  /** Es de una tienda de prueba. */
  tiendaPrueba?: boolean;
  montoAprobado: number | null;
  revision: RevisionDocumento;
  verificacion: VerificacionDocumento | null;
}

export const adminListRevisionesCallable = httpsCallable<
  void,
  { revisiones: RevisionPendiente[] }
>(functions, "adminListRevisiones");

export const adminResolverRevisionCallable = httpsCallable<
  {
    dealId: string;
    tipo: "cotizacion" | "comprobante";
    decision: "aprobar" | "rechazar";
    comentario?: string;
  },
  { ok: true }
>(functions, "adminResolverRevision");

export type EventoNotificacion =
  | "documento_en_revision"
  | "documento_rechazado"
  | "revision_resuelta"
  | "revision_atrasada"
  | "comprobante_listo_desembolso"
  | "error_sistema"
  | "kyc_expediente_enviado"
  | "kyc_convenio_firmado"
  | "kyc_firma_no_completada";

export interface DestinoNotificacion {
  id: string;
  tipo: "canal" | "usuario";
  valor: string;
  eventos: EventoNotificacion[];
}

export interface NotificacionesConfig {
  activo: boolean;
  destinos: DestinoNotificacion[];
  /** Horas en revisión antes del recordatorio; 0 lo apaga. */
  recordatorioHoras: number;
}

export const adminGetNotificacionesCallable = httpsCallable<
  void,
  { config: NotificacionesConfig; eventos: EventoNotificacion[] }
>(functions, "adminGetNotificaciones");

export const adminSetNotificacionesCallable = httpsCallable<
  { config: NotificacionesConfig },
  { ok: true }
>(functions, "adminSetNotificaciones");

export const adminProbarNotificacionCallable = httpsCallable<
  { destino: Pick<DestinoNotificacion, "tipo" | "valor"> },
  { ok: boolean; mensaje: string }
>(functions, "adminProbarNotificacion");

export type ResultadoReenvioAviso =
  | { ok: true; destinos: { destino: string; ok: boolean; mensaje: string }[] }
  | { ok: false; mensaje: string };

/** Reenvía a Slack el aviso de "listo para desembolso" de una solicitud. */
export const adminReenviarAvisoDesembolsoCallable = httpsCallable<
  { dealId: string },
  ResultadoReenvioAviso
>(functions, "adminReenviarAvisoDesembolso");

/** Liga temporal (minutos) para abrir una cotización o comprobante. */
export const getArchivoUrlCallable = httpsCallable<
  { dealId: string; tipo: "cotizacion" | "comprobante"; revision?: boolean },
  { url: string; minutos: number | null }
>(functions, "getArchivoUrl");

export const adminMigrarLigasArchivosCallable = httpsCallable<
  void,
  { ok: true; migrados: number; revisados: number }
>(functions, "adminMigrarLigasArchivos");

export interface EstadoSistema {
  camposSinMapear: string[];
  sync: {
    ultimaExito: string | null;
    ultimoIntento: string | null;
    ultimoResultado: string | null;
    ultimoError: string | null;
  };
  revisiones: { pendientes: number; masAntiguaHoras: number | null };
  notificaciones: { activo: boolean; destinos: number; recordatorioHoras: number };
  verificacion: { modo: ModoOcr; modelo: ModeloIA };
  /** La cuenta de Google que manda los correos; null si no hay una conectada. */
  correo: { email: string; error: string | null } | null;
}

export const adminEstadoSistemaCallable = httpsCallable<void, EstadoSistema>(
  functions,
  "adminEstadoSistema",
);

export interface EntradaBitacora {
  documento: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  por: string;
  /** Epoch millis. */
  en: number | null;
}

export const adminListBitacoraCallable = httpsCallable<void, { entradas: EntradaBitacora[] }>(
  functions,
  "adminListBitacora",
);

/** Documentos por tienda (pestaña "Por tienda" de Revisión de documentos). Ver functions/src/metricas/calcular.ts. */
export interface DocumentosTienda {
  concesionarioId: string;
  nombre: string;
  documentos: number;
  aceptados: number;
  enRevision: number;
  rechazadosAuto: number;
  aprobadosAdmin: number;
  rechazadosAdmin: number;
  tasaRevision: number | null;
  tasaRechazo: number | null;
  minutosAtencion: number | null;
  alertas: string[];
}

export const adminDocumentosPorTiendaCallable = httpsCallable<
  { dias: number },
  {
    dias: number;
    tiendas: DocumentosTienda[];
    global: Omit<DocumentosTienda, "concesionarioId" | "nombre" | "alertas">;
  }
>(functions, "adminMetricas");

// --- Uso del portal (ver lib/analitica.ts, lib/grabacion.ts y functions/src/http/uso.ts) ---

export const registrarInteraccionesCallable = httpsCallable<
  { v: number; loteId?: string; sesionId: string; dispositivo: string; ahora: number; eventos: unknown[] },
  { grabar: boolean }
>(functions, "registrarInteracciones");

export const subirGrabacionCallable = httpsCallable<
  {
    sesionId: string;
    n: number;
    inicio: number;
    fin: number;
    ahora: number;
    dispositivo: string;
    ancho: number;
    alto: number;
    pantallas: string[];
    datos: string;
  },
  { ok: boolean; grabar: boolean }
>(functions, "subirGrabacion");

export type PerfilUso = "tienda" | "asesor";
export type DispositivoUso = "celular" | "tablet" | "escritorio";

export interface FiltroUso {
  dias: number;
  tienda?: string;
  perfil?: PerfilUso;
}

export interface MotivoUso {
  motivo: string;
  veces: number;
}

export interface PasoEmbudoUso {
  paso: string;
  intentos: number;
}

export interface ResumenUso {
  dias: number;
  desde: string;
  /** concesionarioId → nombre */
  tiendas: Record<string, string>;
  totales: {
    personas: number;
    sesiones: number;
    minutos: number;
    toques: number;
    frustracion: number;
    sinBoton: number;
    errores: number;
    cortesSenal: number;
    minutosSinSenal: number;
    /** Eventos que el servidor no reconoció: si no es 0, portal y servidor no coinciden. */
    descartados: number;
  };
  embudos: { cotizacion: PasoEmbudoUso[]; comprobante: PasoEmbudoUso[]; vale: PasoEmbudoUso[] };
  motivos: { documentos: MotivoUso[]; vale: MotivoUso[] };
  medios: MotivoUso[];
  camara: MotivoUso[];
  porDia: { dia: string; minutos: number; sesiones: number }[];
  porHora: number[];
  pantallas: {
    pantalla: string;
    minutos: number;
    visitas: number;
    toques: number;
    frustracion: number;
    sinBoton: number;
  }[];
  frustracion: { pantalla: string; elemento: string; veces: number }[];
  sinBoton: { pantalla: string; elemento: string; veces: number }[];
  personas: {
    uid: string;
    email: string | null;
    perfil: PerfilUso;
    tiendas: string[];
    sesiones: number;
    minutos: number;
    frustracion: number;
    errores: number;
    documentosGuardados: number;
    codigosConfirmados: number;
    ultimo: number;
  }[];
  errores: { mensaje: string; veces: number; personas: number; pantallas: string[]; ultimo: number }[];
}

export const adminUsoResumenCallable = httpsCallable<FiltroUso, ResumenUso>(
  functions,
  "adminUsoResumen",
  { timeout: 120_000 },
);

export interface MapaUso {
  pantalla: string;
  dispositivo: DispositivoUso;
  puntos: { x: number; y: number; w: number; f: boolean }[];
  /** La grabación cuya foto completa sirve de fondo; null si no hay ninguna de esa pantalla. */
  fondo: { sesionId: string; n: number } | null;
}

export const adminUsoMapaCallable = httpsCallable<
  FiltroUso & { pantalla: string; dispositivo: DispositivoUso },
  MapaUso
>(functions, "adminUsoMapa", { timeout: 120_000 });

export interface GrabacionResumen {
  sesionId: string;
  email: string | null;
  perfil: PerfilUso;
  tiendas: string[];
  dispositivo: DispositivoUso;
  inicio: number;
  fin: number;
  /** Tiempo grabado (sin los ratos inactivos). Null en grabaciones de antes de pausar por inactividad. */
  activoMs: number | null;
  fragmentos: number;
  bytes: number;
  pantallas: string[];
  elegida: boolean;
}

export const adminListGrabacionesCallable = httpsCallable<
  FiltroUso & { email?: string },
  { tiendas: Record<string, string>; grabaciones: GrabacionResumen[] }
>(functions, "adminListGrabaciones");

export interface MomentoGrabacion {
  en: number;
  tipo: "frustracion" | "error" | "guardado" | "rechazo" | "venta" | "codigo" | "senal";
  texto: string;
}

export interface GrabacionDetalle extends Omit<GrabacionResumen, "fragmentos" | "bytes" | "pantallas" | "activoMs"> {
  fragmentos: { n: number; inicio: number; fin: number; bytes: number; pantallas: string[]; ancho: number; alto: number }[];
  momentos: MomentoGrabacion[];
}

export const adminGetGrabacionCallable = httpsCallable<{ sesionId: string }, GrabacionDetalle>(
  functions,
  "adminGetGrabacion",
);

export interface FragmentoGrabacion {
  n: number;
  inicio: number;
  fin: number;
  ancho: number;
  alto: number;
  pantallas: string[];
  /** gzip en base64 de los eventos de rrweb. */
  datos: string;
}

export const adminGetFragmentosCallable = httpsCallable<
  { sesionId: string; ns: number[] },
  { fragmentos: FragmentoGrabacion[] }
>(functions, "adminGetFragmentos");

export const adminBorrarGrabacionCallable = httpsCallable<{ sesionId: string }, { ok: true }>(
  functions,
  "adminBorrarGrabacion",
);

export interface UsoConfig {
  porcentajeGrabacion: number;
  diasInteracciones: number;
  diasGrabaciones: number;
  grabarHasta: { email: string; hasta: number }[];
}

export const adminGetUsoConfigCallable = httpsCallable<void, UsoConfig>(functions, "adminGetUsoConfig");

export const adminSetUsoConfigCallable = httpsCallable<
  {
    porcentajeGrabacion?: number;
    diasInteracciones?: number;
    diasGrabaciones?: number;
    grabar?: { email: string; dias: 0 | 1 | 3 | 7 };
  },
  UsoConfig
>(functions, "adminSetUsoConfig");

// --- Métricas del negocio (ver functions/src/metricas/negocio.ts) ---

export interface MontoNegocio {
  creditos: number;
  monto: number;
}

export interface BloqueNegocio {
  credito: {
    desembolsado: MontoNegocio;
    ticketPromedio: number | null;
    ventaEnCaja: number;
    ventaArribaDelCredito: number;
  };
  control: {
    base: MontoNegocio;
    completo: MontoNegocio;
    pct: number | null;
    sinVale: MontoNegocio;
    sinComprobante: MontoNegocio;
    subidasRechazadas: number;
    valesDeOtraTienda: number;
    codigosInexistentes: number;
  };
  uso: {
    diasADesembolso: number | null;
    tasaUso: number | null;
    usados: MontoNegocio;
    sinUsar: MontoNegocio;
    noFueron: MontoNegocio;
    fueronSinComprar: MontoNegocio;
  };
  adopcion: {
    tiendasActivas: number;
    tiendasHabilitadas: number;
    cotizacion: { conCotizacion: number; liberados: number; pct: number | null };
    personasTienda: number | null;
    personasAsesor: number | null;
  };
}

export interface ResultadoNegocio {
  dias: number;
  actual: BloqueNegocio;
  anterior: BloqueNegocio;
  antesDePaydesk: { diasADesembolso: number | null; creditos: number };
  meses: { mes: string; desembolsado: MontoNegocio; pctControl: number | null }[];
  tiendas: {
    concesionarioId: string;
    nombre: string;
    desembolsado: MontoNegocio;
    pctControl: number | null;
    diasADesembolso: number | null;
    tasaUso: number | null;
    activa: boolean;
  }[];
  tiendasSinActividad: string[];
  avisos: { sinArranque: boolean; desembolsosSinMonto: number };
}

export const adminMetricasNegocioCallable = httpsCallable<{ dias: number }, ResultadoNegocio>(functions, "adminMetricasNegocio");
