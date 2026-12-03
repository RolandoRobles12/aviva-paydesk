import { adminGetFragmentosCallable, type FragmentoGrabacion } from "./firebase";
import { base64ATexto } from "./comprimir";

/**
 * Lo que el panel necesita para reconstruir una grabación: bajar sus
 * pedazos, descomprimirlos y juntarlos en orden. rrweb se carga aparte,
 * con `import()`, solo en las pantallas que reproducen.
 */

export interface EventoRrweb {
  type: number;
  timestamp: number;
  data: unknown;
}

export async function cargarPedazos(
  sesionId: string,
  ns: number[],
  onAvance?: (listos: number, total: number) => void,
): Promise<{ eventos: EventoRrweb[]; fragmentos: Omit<FragmentoGrabacion, "datos">[] }> {
  const eventos: EventoRrweb[] = [];
  const fragmentos: Omit<FragmentoGrabacion, "datos">[] = [];
  for (let i = 0; i < ns.length; i += 8) {
    const { data } = await adminGetFragmentosCallable({ sesionId, ns: ns.slice(i, i + 8) });
    for (const f of data.fragmentos.sort((a, b) => a.n - b.n)) {
      const { datos, ...meta } = f;
      try {
        eventos.push(...(JSON.parse(await base64ATexto(datos)) as EventoRrweb[]));
        fragmentos.push(meta);
      } catch {
        // Un pedazo dañado se salta: el siguiente empieza con su propia foto completa.
      }
    }
    onAvance?.(Math.min(ns.length, i + 8), ns.length);
  }
  eventos.sort((a, b) => a.timestamp - b.timestamp);
  return { eventos, fragmentos };
}

/** Estilos que el reproductor de rrweb necesita (cursor, clics). */
export async function cargarRrweb() {
  const [rrweb] = await Promise.all([import("rrweb"), import("rrweb/dist/style.css")]);
  return rrweb;
}

/**
 * Fuentes de rrweb (eventos incrementales, tipo 3) que vienen de la
 * persona: mover el mouse, tocar o hacer clic, scroll, cambiar el tamaño
 * de la ventana, escribir y arrastrar en pantalla táctil. Las demás
 * (cambios de la página, estilos) pasan solas aunque nadie esté.
 */
const FUENTES_DE_PERSONA = new Set([1, 2, 3, 4, 5, 6]);
const INCREMENTAL = 3;

export interface TramoInactivo {
  /** Dónde queda en la línea de tiempo ya comprimida (ms desde el inicio). */
  en: number;
  /** Cuánto duró de verdad. */
  duracion: number;
}

/**
 * Quita de la línea de tiempo los ratos sin nadie usando la pantalla: hay
 * tiendas con Paydesk abierto horas, y una sesión de 5 h con 20 min de uso
 * se reproducía como 5 h.
 *
 * Un rato inactivo es un hueco de más de `umbralMs` entre dos acciones de
 * la persona. De cada uno se dejan `margenMs` a cada lado (para ver qué
 * hizo antes y qué encontró al volver) y el resto se aprieta a `restoMs`:
 * los cambios de la página que ocurrieron mientras tanto se conservan, en
 * orden, solo que pasan de inmediato.
 *
 * Sirve igual para las grabaciones nuevas, que ya se pausan solas, y para
 * las anteriores, que grabaron todo el tiempo.
 */
export function comprimirInactividad(
  eventos: EventoRrweb[],
  { umbralMs = 60_000, margenMs = 2_000, restoMs = 500 } = {},
): {
  eventos: EventoRrweb[];
  tramos: TramoInactivo[];
  /** Hora real (ms epoch) → posición en la línea de tiempo comprimida (ms desde el inicio). */
  posicion: (hora: number) => number;
} {
  if (eventos.length === 0) return { eventos, tramos: [], posicion: () => 0 };
  const inicio = eventos[0].timestamp;
  const acciones = eventos
    .filter(
      (e, i) =>
        i === 0 ||
        i === eventos.length - 1 ||
        // Las pantallas completas no cuentan: rrweb toma una cada minuto
        // aunque nadie esté, y partirían cada rato inactivo en pedazos.
        (e.type === INCREMENTAL && FUENTES_DE_PERSONA.has((e.data as { source?: number })?.source ?? -1)),
    )
    .map((e) => e.timestamp);

  // Los huecos a apretar, en hora real: [desde, hasta).
  const huecos: { desde: number; hasta: number }[] = [];
  for (let i = 1; i < acciones.length; i++) {
    const a = acciones[i - 1];
    const b = acciones[i];
    if (b - a > umbralMs) huecos.push({ desde: a + margenMs, hasta: b - margenMs });
  }

  function posicion(hora: number): number {
    let quitado = 0;
    for (const h of huecos) {
      if (hora <= h.desde) break;
      const largo = h.hasta - h.desde;
      if (hora < h.hasta) {
        // Dentro del hueco: proporcional en el poco tiempo que se deja.
        return h.desde - inicio - quitado + ((hora - h.desde) / largo) * restoMs;
      }
      quitado += largo - restoMs;
    }
    return hora - inicio - quitado;
  }

  const tramos = huecos.map((h) => ({ en: posicion(h.desde), duracion: h.hasta - h.desde + 2 * margenMs }));
  return {
    eventos: eventos.map((e) => ({ ...e, timestamp: inicio + posicion(e.timestamp) })),
    tramos,
    posicion,
  };
}
