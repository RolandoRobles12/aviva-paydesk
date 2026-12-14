import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

// index.ts ya inicializa la app; esto cubre las pruebas y los scripts que importan el módulo suelto.
if (!getApps().length) initializeApp();

export const db = getFirestore();
export const bucket = () => getStorage().bucket();
export { FieldValue, Timestamp };

/** Un documento de configuración de KYC en paydesk_config. */
export const configRef = (id: string) => db.collection("paydesk_config").doc(id);
