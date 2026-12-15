/**
 * El contacto del concesionario con el que arranca un expediente: nombre, correo y
 * teléfono. El teléfono es el de WhatsApp, así que se guarda en formato
 * internacional («+525512345678»), que es como lo usan HubSpot y WhatsApp.
 *
 * Sin dependencias de Firebase, para usarlo en las pruebas y en el panel.
 */

/**
 * «55 1234 5678», «(55) 1234-5678», «+52 1 55 1234 5678» → «+525512345678».
 * Un número de otro país se acepta si viene con «+» y su lada (11 a 15 dígitos).
 * null si no parece un teléfono.
 */
export function normalizarTelefono(valor: string | null | undefined): string | null {
  const crudo = (valor ?? "").trim();
  const d = crudo.replace(/\D/g, "");
  if (d.length === 10) return `+52${d}`;
  if (d.length === 12 && d.startsWith("52")) return `+${d}`;
  // El «1» después del 52 era para celulares; WhatsApp ya no lo usa.
  if (d.length === 13 && d.startsWith("521")) return `+52${d.slice(3)}`;
  if (crudo.startsWith("+") && d.length >= 11 && d.length <= 15 && !d.startsWith("52")) return `+${d}`;
  return null;
}

/** «Juan Pérez López» → nombre «Juan», apellidos «Pérez López» (para el contacto de HubSpot). */
export function partirNombre(nombre: string): { nombre: string; apellidos: string } {
  const [primero = "", ...resto] = nombre.trim().split(/\s+/);
  return { nombre: primero, apellidos: resto.join(" ") };
}
