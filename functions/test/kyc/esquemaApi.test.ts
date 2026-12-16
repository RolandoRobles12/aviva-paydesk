import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SCHEMAS } from "../../src/kyc/ocr/schemas";
import Anthropic from "@anthropic-ai/sdk";
import { contarUniones, esquemaParaApi, restaurar } from "../../src/kyc/ocr/esquemaApi";
import { esquemaRechazado, sinCercas } from "../../src/kyc/ocr/extract";

const CLAVES = new Set(["type", "properties", "required", "additionalProperties", "items", "anyOf", "enum", "description"]);
function clavesNoSoportadas(s: unknown, ruta = ""): string[] {
  if (!s || typeof s !== "object" || Array.isArray(s)) return [];
  return Object.entries(s as Record<string, unknown>).flatMap(([k, v]) => {
    if (k === "properties") return Object.entries(v as object).flatMap(([p, x]) => clavesNoSoportadas(x, `${ruta}.${p}`));
    if (k === "anyOf") return (v as unknown[]).flatMap((x) => clavesNoSoportadas(x, ruta));
    if (k === "items") return clavesNoSoportadas(v, `${ruta}[]`);
    return CLAVES.has(k) ? [] : [`${ruta}:${k}`];
  });
}

describe("esquema que recibe la API", () => {
  it("ningún tipo de documento manda uniones (con 24 la gramática del acta era demasiado grande)", () => {
    // Before: the acta had 24 union fields and the poder 17, and the API refused them.
    expect(contarUniones(z.toJSONSchema(SCHEMAS.acta_constitutiva))).toBeGreaterThan(16);
    for (const [tipo, schema] of Object.entries(SCHEMAS)) {
      const { schema: api } = esquemaParaApi(schema);
      expect(contarUniones(api), tipo).toBe(0);
      expect(clavesNoSoportadas(api), tipo).toEqual([]);
    }
  });

  it("los enums se mandan como enums y los objetos piden todos sus campos", () => {
    const { schema } = esquemaParaApi(SCHEMAS.poder);
    const props = schema.properties as Record<string, { enum?: string[] }>;
    expect(props.ejercicio.enum).toEqual(["individual", "mancomunado", "no_especificado"]);
    expect(props.tipoDetectado.enum).toContain("acta_asamblea");
    expect(schema.required).toContain("inscripcionRegistro");
  });

  it("la respuesta vuelve a la forma original: \"\" es null y si/no/sin_dato son booleanos", () => {
    const { campos } = esquemaParaApi(SCHEMAS.acta_constitutiva);
    const respuesta = {
      legible: true,
      tipoDetectado: "acta_constitutiva",
      senalesAlteracion: [],
      observaciones: "",
      razonSocial: "Casa Crea Teotihuacan, S. de R.L. de C.V.",
      tipoSociedad: "S. de R.L. de C.V.",
      nacionalidad: "",
      numeroEscritura: "5283",
      fechaEscritura: "2012-03-14",
      notario: "Lic. Juan Pérez",
      numeroNotaria: "28",
      lugarNotaria: "",
      paginasFaltantes: ["8"],
      constitucion: { numeroEscritura: "", fechaEscritura: "" },
      inscripcionRegistro: { folioMercantil: "5283-28", fechaInscripcion: "", lugar: "Texcoco", datosAdicionales: "" },
      socios: [{ nombre: "A", porcentaje: 50 }, { nombre: "B", porcentaje: -1 }],
      administracion: "gerentes",
      administradores: [{ nombre: "A", cargo: "" }],
      apoderados: [
        {
          nombre: "A",
          facultades: { pleitosCobranzas: "si", actosAdministracion: "si", actosDominio: "no", titulosCredito: "sin_dato", otorgarPoderes: "si" },
          ejercicio: "individual",
        },
      ],
      objetoIncluyeMateriales: "si",
    };
    const r = SCHEMAS.acta_constitutiva.parse(restaurar(respuesta, campos));
    expect(r.nacionalidad).toBeNull();
    expect(r.lugarNotaria).toBeNull();
    expect(r.observaciones).toBe(""); // not nullable: stays as text
    expect(r.inscripcionRegistro).toEqual({ folioMercantil: "5283-28", fechaInscripcion: null, lugar: "Texcoco", datosAdicionales: null });
    expect(r.administradores[0].cargo).toBeNull();
    expect(r.apoderados[0].facultades).toEqual({ pleitosCobranzas: true, actosAdministracion: true, actosDominio: false, titulosCredito: null, otorgarPoderes: true });
    expect(r.objetoIncluyeMateriales).toBe(true);
    expect(r.paginasFaltantes).toEqual(["8"]);
    expect(r.constitucion).toBeNull(); // every field came back empty
    expect(r.socios[1].porcentaje).toBeNull();
    expect(r.socios[0].porcentaje).toBe(50);
    const asamblea = SCHEMAS.acta_constitutiva.parse(
      restaurar({ ...respuesta, constitucion: { numeroEscritura: "1200", fechaEscritura: "" } }, campos),
    );
    expect(asamblea.constitucion).toEqual({ numeroEscritura: "1200", fechaEscritura: null });
  });

  it("si la API rechaza el esquema, se reintenta sin formato estricto", () => {
    const e400 = (message: string) =>
      new Anthropic.BadRequestError(400, { type: "error", error: { type: "invalid_request_error", message } }, message, new Headers());
    expect(esquemaRechazado(e400("The compiled grammar is too large, which would cause performance issues."))).toBe(true);
    expect(esquemaRechazado(e400("Schema is too complex for compilation."))).toBe(true);
    expect(esquemaRechazado(e400("The PDF specified was not valid."))).toBe(false);
    expect(esquemaRechazado(new Error("grammar"))).toBe(false);
    expect(sinCercas('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(sinCercas('{"a":1}')).toBe('{"a":1}');
  });
});
