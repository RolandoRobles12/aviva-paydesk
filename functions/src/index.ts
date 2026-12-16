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

// --- Expedientes KYC de concesionarios (kyc/; ver docs/ARCHITECTURE.md, "Expedientes KYC") ---
// Formulario del concesionario: sin sesión, el token del enlace autoriza (como el vale).
export {
  kycObtenerFormulario,
  kycGuardarFormulario,
  kycEliminarDocumento,
  kycEnviarExpediente,
} from "./http/kyc/publico";
export { kycSubirDocumento, adminKycSubirDocumento } from "./http/kyc/subirDocumento";
export { kycZapsignWebhook } from "./http/kyc/zapsignWebhook";
export {
  adminKycListar,
  adminKycDetalle,
  adminKycCrear,
  adminKycReenviarInvitacion,
  adminKycRecordatorio,
  adminKycActualizar,
  adminKycCancelar,
  adminKycUrlArchivo,
} from "./http/admin/kycExpedientes";
export {
  adminKycRevisarDocumento,
  adminKycDevolver,
  adminKycAprobar,
  adminKycReintentarDrive,
} from "./http/admin/kycRevision";
export {
  adminKycVistaConvenio,
  adminKycGuardarConvenio,
  adminKycEnviarConvenio,
  adminKycSincronizarConvenio,
  adminKycSimularFirma,
} from "./http/admin/kycConvenio";
export {
  adminKycGetConfig,
  adminKycSetCatalogo,
  adminKycSetConvenio,
  adminKycSetOcr,
  adminKycSetReglas,
  adminKycSetCorreos,
  adminKycSetGeneral,
} from "./http/admin/kycConfig";
export { kycDiario } from "./programadas/kycDiario";

// --- Bandeja de WhatsApp (bandeja/; ver docs/ARCHITECTURE.md, "Bandeja de WhatsApp") ---
export {
  adminBandejaHilos,
  adminBandejaHilo,
  adminBandejaEnviar,
  adminBandejaEnviarArchivo,
  adminBandejaPlantilla,
  adminBandejaEstado,
  adminBandejaAdjunto,
  adminBandejaLigarTienda,
  adminBandejaBot,
  adminBandejaGetConfig,
  adminBandejaSetConfig,
} from "./http/admin/bandeja";

// Tareas programadas
export { sincronizacionPeriodica } from "./programadas/sincronizacionPeriodica";
export { recordatorioRevisiones } from "./programadas/recordatorioRevisiones";
export { revisionDiaria } from "./programadas/revisionDiaria";
export { limpiarAnalitica } from "./programadas/limpiarAnalitica";
export { bandejaBot } from "./programadas/bandejaBot";
