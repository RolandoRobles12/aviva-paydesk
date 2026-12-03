import { initializeApp } from "firebase-admin/app";

initializeApp();

// --- HubSpot → Firestore ---
export { syncDealWebhook } from "./http/syncDealWebhook";

// --- Concesionario (email + password; access granted via userSync.ts) ---
export { getConcesionarioDeals } from "./http/getConcesionarioDeals";
export { uploadCotizacion } from "./http/uploadCotizacion";
export { uploadComprobante } from "./http/uploadComprobante";
export { validarVale } from "./http/validarVale";
export { confirmarDisposicion } from "./http/confirmarDisposicion";
export { guardarCapacitacion } from "./http/capacitacion";

// --- Uso del portal (tienda y asesor): eventos y grabaciones de sesión ---
export { registrarInteracciones, subirGrabacion } from "./http/uso";

// --- Vendedor externo (solo consulta; acceso con el claim vendedorIds) ---
export { getVendedorClientes } from "./http/getVendedorClientes";

// --- Cliente final (sin sesión: el token de la URL es lo que autoriza) ---
export { getVale } from "./http/getVale";
export { verLigaContrasena, crearContrasenaConLiga, pedirLigaContrasena } from "./http/ligaContrasena";

// --- Admin (Firebase Auth email/password + `admin` claim) ---
export { adminListConcesionarios } from "./http/admin/listConcesionarios";
export { adminUpdateConcesionario } from "./http/admin/updateConcesionario";
export { adminLigaContrasena, adminEnviarCorreoContrasena } from "./http/admin/ligaContrasena";
export {
  adminGetFieldDictionary,
  adminSetFieldDictionary,
} from "./http/admin/fieldDictionary";
export { adminGetFieldLabels, adminSetFieldLabels } from "./http/admin/fieldLabels";
export { adminGetEtapas, adminSetEtapas } from "./http/admin/etapas";
export { adminGetDisposicion, adminSetDisposicion } from "./http/admin/disposicion";
export { adminGetOcr, adminSetOcr, adminProbarOcr } from "./http/admin/ocr";
export { adminListRevisiones, adminResolverRevision } from "./http/admin/revisiones";
export { adminMigrarLigasArchivos } from "./http/admin/migrarLigas";
export { adminEstadoSistema } from "./http/admin/estado";
export { adminListBitacora } from "./http/admin/bitacora";
export { adminMetricas } from "./http/admin/metricas";
export { adminMetricasNegocio } from "./http/admin/metricasNegocio";
export { getArchivoUrl } from "./http/getArchivoUrl";
export {
  adminUsoResumen,
  adminUsoMapa,
  adminListGrabaciones,
  adminGetGrabacion,
  adminGetFragmentos,
  adminBorrarGrabacion,
  adminGetUsoConfig,
  adminSetUsoConfig,
} from "./http/admin/uso";
export {
  adminGetNotificaciones,
  adminSetNotificaciones,
  adminProbarNotificacion,
  adminReenviarAvisoDesembolso,
} from "./http/admin/notificaciones";
export {
  adminGetCorreo,
  adminConectarCorreo,
  adminDesconectarCorreo,
  adminProbarCorreo,
} from "./http/admin/correo";
export {
  adminGetStageDateProperties,
  adminSetStageDateProperties,
} from "./http/admin/stageDateProperties";
export {
  adminListAdmins,
  adminCreateAdmin,
  adminRevokeAdmin,
  adminSetAdminRol,
} from "./http/admin/admins";
export { adminListSolicitudes, adminVerificacionesSolicitudes } from "./http/admin/solicitudes";
export { adminUploadCotizacion } from "./http/admin/uploadCotizacion";
export { adminUploadComprobante } from "./http/admin/uploadComprobante";
export { adminSyncConstrurama } from "./http/admin/syncConstrurama";
export { adminGetRollout, adminSetRollout } from "./http/admin/rollout";
export {
  adminValeReporte,
  adminValeIntentos,
  adminGetCancelStages,
  adminSetCancelStages,
} from "./http/admin/valeReporte";
export {
  adminGetVale,
  adminReemitirVale,
  adminGetValeConfig,
  adminSetValeConfig,
} from "./http/admin/vales";

// Tareas programadas
export { sincronizacionPeriodica } from "./programadas/sincronizacionPeriodica";
export { recordatorioRevisiones } from "./programadas/recordatorioRevisiones";
export { revisionDiaria } from "./programadas/revisionDiaria";
export { limpiarAnalitica } from "./programadas/limpiarAnalitica";
