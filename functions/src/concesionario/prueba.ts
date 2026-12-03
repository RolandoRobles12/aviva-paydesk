import { concesionariosCollection } from "../firestore/concesionariosRepository";

/**
 * Tiendas de prueba: un kiosco que existe en HubSpot para probar Paydesk de
 * punta a punta (subir documentos, validar códigos, avisos) sin ser una
 * tienda real. Las marca un super admin en Editar tienda.
 *
 * Su operación funciona igual que la de cualquier tienda, pero sus datos no
 * cuentan en nada que mida el negocio: Métricas, Documentos por tienda,
 * Reporte de vales, Uso del portal, ni los conteos de Solicitudes e Inicio.
 * Los avisos de Slack sí salen (para poder probarlos), marcados como PRUEBA.
 * Para verlas, se filtra por esa tienda.
 */
export async function tiendasDePrueba(): Promise<Set<string>> {
  const snap = await concesionariosCollection().where("prueba", "==", true).select().get();
  return new Set(snap.docs.map((d) => d.id));
}

export function esDePrueba(prueba: Set<string>, concesionarioId: string | null | undefined): boolean {
  return Boolean(concesionarioId && prueba.has(concesionarioId));
}

/**
 * Un lote de uso (o una grabación) es de prueba si todas sus tiendas lo son.
 * Quien tiene acceso a una tienda real y a la de prueba cuenta como real.
 */
export function actividadDePrueba(prueba: Set<string>, tiendas: string[] | undefined): boolean {
  return Boolean(tiendas && tiendas.length > 0 && tiendas.every((t) => prueba.has(t)));
}
