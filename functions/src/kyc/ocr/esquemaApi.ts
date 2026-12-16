import { z } from "zod";

/**
 * The JSON schema the API receives for a document, and the way back to our types.
 *
 * Structured outputs allow at most 16 fields with a union type in one request (`anyOf`
 * or `"type": [x, "null"]`), and every one of them makes the grammar much bigger. Our
 * schemas use null for "not in the document" a lot: the acta has 24 such fields and
 * the poder 17, so the API refused them. Here, without changing SCHEMAS or the rules:
 * - a nullable text goes as text, with "" meaning null;
 * - a nullable yes/no goes as "si" / "no" / "sin_dato";
 * - a nullable number goes as a number, with -1 meaning null (no field takes negatives);
 * - a nullable object goes as an object, null when all its fields come back empty.
 * So no field has a union type: even 3 left the acta's grammar "too large" for the API.
 * Enums go as real enums, which the API enforces. The answer is turned back with
 * `restaurar` and validated with the original zod schema.
 */
type Json = Record<string, unknown>;
type Conversion = "texto" | "booleano" | "numero" | "objeto";
/** Path to a converted field: property names, and "*" for every item of a list. */
export interface Campo {
  ruta: string[];
  conversion: Conversion;
}

export interface EsquemaApi {
  schema: Json;
  campos: Campo[];
}

const esNulo = (s: unknown) => !!s && typeof s === "object" && (s as Json).type === "null";

/** The non-null type of a nullable field, or null if the field is not a plain nullable. */
function tipoNullable(s: Json): { tipo: string; base: Json } | null {
  if (Array.isArray(s.type) && s.type.length === 2 && s.type.includes("null")) {
    const tipo = s.type.find((t) => t !== "null") as string;
    return { tipo, base: { ...s, type: tipo } };
  }
  if (Array.isArray(s.anyOf) && s.anyOf.length === 2 && s.anyOf.some(esNulo)) {
    const otro = s.anyOf.find((x) => !esNulo(x)) as Json;
    if (typeof otro.type === "string") {
      const { anyOf: _, ...resto } = s;
      return { tipo: otro.type, base: { ...otro, ...resto, type: otro.type } };
    }
  }
  return null;
}

function nota(base: Json, texto: string): string {
  return [base.description, texto].filter(Boolean).join(" ");
}

function convertir(s: Json, ruta: string[], campos: Campo[]): Json {
  const n = tipoNullable(s);
  if (n?.tipo === "string" && !n.base.enum) {
    campos.push({ ruta, conversion: "texto" });
    return convertir({ ...n.base, description: nota(n.base, 'Si no aparece, "".') }, ruta, campos);
  }
  if (n?.tipo === "boolean") {
    campos.push({ ruta, conversion: "booleano" });
    return {
      type: "string",
      enum: ["si", "no", "sin_dato"],
      description: nota(n.base, '"sin_dato" si el documento no lo dice.'),
    };
  }
  if (n?.tipo === "number" || n?.tipo === "integer") {
    campos.push({ ruta, conversion: "numero" });
    return { ...n.base, description: nota(n.base, "Si no aparece o no se puede calcular, -1.") };
  }
  if (n?.tipo === "object") {
    campos.push({ ruta, conversion: "objeto" });
    return convertir(
      { ...n.base, description: nota(n.base, "Si no aplica, deja todos sus campos vacíos.") },
      ruta,
      campos,
    );
  }
  const out: Json = { ...s };
  delete out.$schema;
  if (s.type === "object" && s.properties) {
    const props = s.properties as Record<string, Json>;
    out.properties = Object.fromEntries(
      Object.entries(props).map(([k, v]) => [k, convertir(v, [...ruta, k], campos)]),
    );
    out.required = Object.keys(props);
    out.additionalProperties = false;
  }
  if (s.type === "array" && s.items) out.items = convertir(s.items as Json, [...ruta, "*"], campos);
  if (Array.isArray(s.anyOf)) out.anyOf = s.anyOf.map((x) => convertir(x as Json, ruta, campos));
  return out;
}

export function esquemaParaApi(schema: z.ZodType): EsquemaApi {
  const campos: Campo[] = [];
  const js = z.toJSONSchema(schema, { reused: "inline", unrepresentable: "any" }) as Json;
  return { schema: convertir(js, [], campos), campos };
}

/** How many fields still have a union type (the API allows 16 per request). */
export function contarUniones(s: unknown): number {
  if (!s || typeof s !== "object") return 0;
  if (Array.isArray(s)) return s.reduce((n, x) => n + contarUniones(x), 0);
  const o = s as Json;
  const propio = Array.isArray(o.anyOf) || Array.isArray(o.type) ? 1 : 0;
  return propio + Object.values(o).reduce<number>((n, v) => n + contarUniones(v), 0);
}

function aplicar(valor: unknown, ruta: string[], conversion: Conversion): unknown {
  if (valor === null || valor === undefined) return valor;
  if (!ruta.length) {
    if (conversion === "texto") return typeof valor === "string" && !valor.trim() ? null : valor;
    if (conversion === "numero") return typeof valor === "number" && valor < 0 ? null : valor;
    if (conversion === "objeto")
      return typeof valor === "object" && !Array.isArray(valor) && Object.values(valor as Json).every((v) => v === null)
        ? null
        : valor;
    if (valor === "si") return true;
    if (valor === "no") return false;
    if (valor === "sin_dato") return null;
    return valor;
  }
  const [k, ...resto] = ruta;
  if (k === "*") return Array.isArray(valor) ? valor.map((x) => aplicar(x, resto, conversion)) : valor;
  if (typeof valor !== "object" || Array.isArray(valor)) return valor;
  const o = valor as Json;
  return k in o ? { ...o, [k]: aplicar(o[k], resto, conversion) } : o;
}

/** The API's answer back in the shape of the original schema ("" → null, "si" → true…). */
export function restaurar(valor: unknown, campos: Campo[]): unknown {
  // Innermost first: an object is null only once its own fields are back to null.
  return [...campos].reverse().reduce((v, c) => aplicar(v, c.ruta, c.conversion), valor);
}
