import { auth as googleAuth, drive as driveApi, type drive_v3 } from "@googleapis/drive";
import { Readable } from "stream";
import { KYC } from "./config";
import { nombreCarpetaTienda } from "./expedientes/folio";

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

export { nombreCarpetaTienda };

type Carpetas = { carpetaId: string; carpetaUrl: string; kycId: string; convenioId: string };
type ExpedienteDrive = Parameters<typeof nombreCarpetaTienda>[0] & { drive?: Partial<Carpetas> | null };

/**
 * The store's folder and its subfolders. Once an expediente has a folder it is
 * reused by id, so assigning the folio (or fixing the name) later never splits it
 * in two: renombrarCarpetaTienda renames it instead. The first time, it is looked
 * up by name (stores already in Drive keep their folder) or created: «0046 Tequila»,
 * or «Tequila» while the store has no folio yet.
 */
export async function asegurarCarpetas(exp: ExpedienteDrive): Promise<Carpetas> {
  const d = exp.drive;
  if (d?.carpetaId && d.kycId && d.convenioId)
    return { carpetaId: d.carpetaId, carpetaUrl: d.carpetaUrl ?? "", kycId: d.kycId, convenioId: d.convenioId };
  const raiz = KYC.driveCarpetaRaiz;
  if (!raiz)
    throw new Error("Falta KYC_DRIVE_CARPETA_RAIZ: configura la carpeta de Drive en functions/.env.");
  const tienda = d?.carpetaId
    ? { id: d.carpetaId, url: d.carpetaUrl ?? `https://drive.google.com/drive/folders/${d.carpetaId}` }
    : await buscarOCrearCarpeta(nombreCarpetaTienda(exp), raiz);
  const [kyc, convenio] = await Promise.all([
    buscarOCrearCarpeta("KYC", tienda.id),
    buscarOCrearCarpeta("Convenio", tienda.id),
  ]);
  return { carpetaId: tienda.id, carpetaUrl: tienda.url, kycId: kyc.id, convenioId: convenio.id };
}

/** Renames the store's folder after its folio or name changes («Tequila» → «0046 Tequila»). */
export async function renombrarCarpetaTienda(carpetaId: string, exp: ExpedienteDrive): Promise<void> {
  await drive().files.update({
    fileId: carpetaId,
    requestBody: { name: nombreCarpetaTienda(exp) },
    supportsAllDrives: true,
  });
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
