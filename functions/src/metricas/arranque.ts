/**
 * Si un crédito ya le tocaba a Paydesk: lo aprobaron desde que su tienda
 * empezó a usarlo. Los anteriores también existen en Paydesk (y reciben
 * vale), pero su venta se cerró fuera: no había cotización, comprobante ni
 * vale que pedir, así que contarlos en una métrica de control solo agrega
 * controles "incompletos" que nunca pudieron completarse.
 *
 * Misma regla que la tienda (web/src/lib/dealScope.ts, `scopeOf`):
 * - sin fecha de arranque, nada es de Paydesk todavía;
 * - sin fecha de solicitud, sí lo es (mejor contarlo que esconderlo).
 */
export function esDePaydesk(fechaSolicitud: string | null | undefined, arranque: string | null): boolean {
  if (!arranque) return false;
  if (!fechaSolicitud) return true;
  return fechaSolicitud.slice(0, 10) >= arranque;
}
