import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/firebase", () => ({ adminGetFragmentosCallable: vi.fn() }));

import { comprimirInactividad, type EventoRrweb } from "../src/lib/reproductor";

const MIN = 60_000;
const clic = (t: number): EventoRrweb => ({ type: 3, timestamp: t, data: { source: 2 } });
const cambio = (t: number): EventoRrweb => ({ type: 3, timestamp: t, data: { source: 0 } });
/** Alguien usando la pantalla: un clic cada 20 s. */
const uso = (desde: number, hasta: number) => {
  const r: EventoRrweb[] = [];
  for (let t = desde; t <= hasta; t += 20_000) r.push(clic(t));
  return r;
};

describe("comprimirInactividad", () => {
  it("una sesión de 5 h con dos ratos de uso dura lo que se usó, más los márgenes", () => {
    const t0 = 1_000_000;
    const eventos = [
      { type: 4, timestamp: t0, data: {} },
      ...uso(t0 + 10_000, t0 + 5 * MIN),
      // Nadie toca la pantalla casi 4 h, pero la lista se actualiza sola.
      cambio(t0 + 2 * 60 * MIN),
      ...uso(t0 + 4 * 60 * MIN, t0 + 4 * 60 * MIN + 10 * MIN),
    ];
    const r = comprimirInactividad(eventos);
    const total = r.eventos[r.eventos.length - 1].timestamp - r.eventos[0].timestamp;
    expect(total).toBeLessThan(16 * MIN);
    expect(r.tramos).toHaveLength(1);
    const ultimoUso = t0 + 10_000 + Math.floor((5 * MIN - 10_000) / 20_000) * 20_000;
    expect(r.tramos[0].duracion).toBe(t0 + 4 * 60 * MIN - ultimoUso);
    // El cambio de la página se conserva, en orden.
    const horas = r.eventos.map((e) => e.timestamp);
    expect([...horas].sort((a, b) => a - b)).toEqual(horas);
    // Un momento clave a la mitad del hueco cae junto a él en la línea de tiempo.
    const enMedio = r.posicion(t0 + 2 * 60 * MIN);
    expect(enMedio).toBeGreaterThanOrEqual(r.tramos[0].en);
    expect(enMedio).toBeLessThanOrEqual(r.tramos[0].en + 500);
  });

  it("las pantallas completas de cada minuto no cuentan como actividad", () => {
    const eventos = [
      ...uso(0, 60_000),
      ...[2, 3, 4, 5].map((m) => ({ type: 2, timestamp: m * MIN, data: {} })),
      ...uso(6 * MIN, 7 * MIN),
    ];
    const r = comprimirInactividad(eventos);
    expect(r.tramos).toHaveLength(1);
    expect(Math.round(r.tramos[0].duracion / MIN)).toBe(5);
  });

  it("no toca una sesión sin huecos largos", () => {
    const eventos = [clic(0), clic(30_000), clic(80_000)];
    const r = comprimirInactividad(eventos);
    expect(r.tramos).toEqual([]);
    expect(r.eventos.map((e) => e.timestamp)).toEqual([0, 30_000, 80_000]);
  });
});
