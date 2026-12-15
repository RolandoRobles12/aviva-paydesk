import { bucket } from "./lib/db";
import { cargarCatalogo } from "./catalogo/catalog";
import { asegurarCarpetas, subirArchivo } from "./drive";
import { cargarDocumentos } from "./expedientes/evaluate";
import { expedientes, porId } from "./expedientes/repository";
import { prefijoArchivo } from "./expedientes/folio";
import type { Expediente } from "./expedientes/types";

const nombreEstandar = (
  exp: Expediente,
  nombreDoc: string,
  persona: string | null | undefined,
  archivo: string,
) => {
  const ext = (archivo.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? "").toLowerCase();
  return `${prefijoArchivo(exp)} - ${nombreDoc}${persona ? ` - ${persona}` : ""}${ext}`.replace(
    /[\\/:*?"<>|]/g,
    "-",
  );
};

/**
 * Files every applicable document in Drive (KYC/), with names like "0046 - Opinión de
 * cumplimiento del SAT.pdf" ("Tequila - …" while the store has no folio).
 */
export async function archivarEnDrive(
  expedienteId: string,
): Promise<{ carpetaUrl: string; archivos: number }> {
  const { exp } = await porId(expedienteId);
  const carpetas = await asegurarCarpetas(exp);
  const catalogo = await cargarCatalogo();
  const defs = new Map(catalogo.documentos.map((d) => [d.id, d]));
  const docs = await cargarDocumentos(expedienteId);
  let n = 0;
  for (const d of docs.values()) {
    const def = defs.get(d.documentoId);
    if (!def) continue;
    const [buf] = await bucket().file(d.archivo.path).download();
    const id = await subirArchivo(
      carpetas.kycId,
      nombreEstandar(exp, def.nombre, d.personaNombre, d.archivo.nombre),
      d.archivo.mimeType || "application/octet-stream",
      buf,
    );
    await expedientes()
      .doc(expedienteId)
      .collection("documentos")
      .doc(d.slotId)
      .update({ driveArchivoId: id });
    n++;
  }
  await expedientes()
    .doc(expedienteId)
    .update({
      drive: {
        carpetaId: carpetas.carpetaId,
        carpetaUrl: carpetas.carpetaUrl,
        kycId: carpetas.kycId,
        convenioId: carpetas.convenioId,
      },
    });
  return { carpetaUrl: carpetas.carpetaUrl, archivos: n };
}
