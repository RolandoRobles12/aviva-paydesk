import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SCHEMAS } from "../../src/kyc/ocr/schemas";
import { contarUniones, esquemaParaApi, restaurar } from "../../src/kyc/ocr/esquemaApi";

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
  it("cada tipo de documento queda muy por debajo del límite de 16 uniones", () => {
    // Before: the acta had 24 union fields and the poder 17, and the API refused them.
    expect(contarUniones(z.toJSONSchema(SCHEMAS.acta_constitutiva))).toBeGreaterThan(16);
    for (const [tipo, schema] of Object.entries(SCHEMAS)) {
      const { schema: api } = esquemaParaApi(schema);
      expect(contarUniones(api), tipo).toBeLessThanOrEqual(6);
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
      constitucion: null,
      inscripcionRegistro: { folioMercantil: "5283-28", fechaInscripcion: "", lugar: "Texcoco", datosAdicionales: "" },
      socios: [{ nombre: "A", porcentaje: 50 }, { nombre: "B", porcentaje: null }],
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
  });
});
