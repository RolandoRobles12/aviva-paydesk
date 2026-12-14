import { auth as googleAuth, drive as driveApi, type drive_v3 } from "@googleapis/drive";
import { Readable } from "stream";
import { KYC } from "./config";

/**
 * Drive stays the archive Legal already uses: one folder per store ("0046 Tequila")
 * under the shared folder, with "KYC" (approved documents, standard names) and
 * "Convenio" (the signed PDF). The functions' service account writes there; the shared
 * folder must be shared with it as Editor. Shared drives need supportsAllDrives.
 */
const FOLDER = "application/vnd.google-apps.folder";
let client: drive_v3.Drive | null = null;

function drive(): drive_v3.Drive {
  client ??= driveApi({
    version: "v3",
    auth: new googleAuth.GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] }),
  });
  return client;
}

export function driveConfigurado(): boolean {
  return !!KYC.driveCarpetaRaiz;
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function buscarOCrearCarpeta(nombre: string, padre: string): Promise<{ id: string; url: string }> {
  const found = await drive().files.list({
    q: `name = '${q(nombre)}' and '${q(padre)}' in parents and mimeType = '${FOLDER}' and trashed = false`,
    fields: "files(id, webViewLink)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    pageSize: 1,
  });
  const f = found.data.files?.[0];
  if (f?.id) return { id: f.id, url: f.webViewLink ?? `https://drive.google.com/drive/folders/${f.id}` };
  const created = await drive().files.create({
    requestBody: { name: nombre, mimeType: FOLDER, parents: [padre] },
    fields: "id, webViewLink",
    supportsAllDrives: true,
  });
  return {
    id: created.data.id!,
    url: created.data.webViewLink ?? `https://drive.google.com/drive/folders/${created.data.id}`,
  };
}

export function nombreCarpetaTienda(numeroTienda: string, nombreTienda: string): string {
  return `${numeroTienda} ${nombreTienda}`.replace(/[\\/]/g, "-").trim();
}

/** The store's folder and its subfolders; reuses the existing ones (stores already in Drive keep their folder). */
export async function asegurarCarpetas(numeroTienda: string, nombreTienda: string) {
  const raiz = KYC.driveCarpetaRaiz;
  if (!raiz)
    throw new Error("Falta KYC_DRIVE_CARPETA_RAIZ: configura la carpeta de Drive en functions/.env.");
  const tienda = await buscarOCrearCarpeta(nombreCarpetaTienda(numeroTienda, nombreTienda), raiz);
  const [kyc, convenio] = await Promise.all([
    buscarOCrearCarpeta("KYC", tienda.id),
    buscarOCrearCarpeta("Convenio", tienda.id),
  ]);
  return { carpetaId: tienda.id, carpetaUrl: tienda.url, kycId: kyc.id, convenioId: convenio.id };
}

/** Uploads (or replaces, by name) a file in a folder. */
export async function subirArchivo(
  carpetaId: string,
  nombre: string,
  mimeType: string,
  contenido: Buffer,
): Promise<string> {
  const existing = await drive().files.list({
    q: `name = '${q(nombre)}' and '${q(carpetaId)}' in parents and trashed = false`,
    fields: "files(id)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    pageSize: 1,
  });
  const media = { mimeType, body: Readable.from(contenido) };
  const id = existing.data.files?.[0]?.id;
  if (id) {
    await drive().files.update({ fileId: id, media, supportsAllDrives: true });
    return id;
  }
  const created = await drive().files.create({
    requestBody: { name: nombre, parents: [carpetaId] },
    media,
    fields: "id",
    supportsAllDrives: true,
  });
  return created.data.id!;
}
