/**
 * One rule's verdict. `error` blocks (the store must fix it, or Legal must decide),
 * `aviso` is for Legal to look at, `ok` records that the check passed (Legal sees the
 * green ticks too), `info` is context.
 * `paraConcesionario`: shown to the store in the form, right after the upload.
 */
export type NivelCheck = "error" | "aviso" | "ok" | "info";

export interface Check {
  id: string;
  nivel: NivelCheck;
  mensaje: string;
  paraConcesionario: boolean;
}

export type Semaforo = "verde" | "amarillo" | "rojo";

/** Legal can turn a rule into a warning, into an error, or off (config/reglas). */
export type OverrideRegla = "error" | "aviso" | "apagada";

export function aplicarOverrides(checks: Check[], overrides: Record<string, OverrideRegla>): Check[] {
  return checks.flatMap((c) => {
    const o = overrides[c.id];
    if (!o || c.nivel === "ok" || c.nivel === "info") return [c];
    if (o === "apagada") return [];
    return [{ ...c, nivel: o }];
  });
}

export const ok = (id: string, mensaje: string, paraConcesionario = false): Check => ({
  id,
  nivel: "ok",
  mensaje,
  paraConcesionario,
});
export const error = (id: string, mensaje: string, paraConcesionario = true): Check => ({
  id,
  nivel: "error",
  mensaje,
  paraConcesionario,
});
export const aviso = (id: string, mensaje: string, paraConcesionario = false): Check => ({
  id,
  nivel: "aviso",
  mensaje,
  paraConcesionario,
});
export const info = (id: string, mensaje: string): Check => ({
  id,
  nivel: "info",
  mensaje,
  paraConcesionario: false,
});
