import { describe, expect, it } from "vitest";
import {
  aplicarDocumento,
  estadoDato,
  protegerAutollenado,
  quitarDocumento,
  type Autollenado,
} from "../../src/kyc/catalogo/autollenado";
import { DEFAULT_CATALOGO } from "../../src/kyc/catalogo/defaultCatalog";
import { preguntasAplicables } from "../../src/kyc/catalogo/requirements";
import { limpiarRespuestas } from "../../src/kyc/expedientes/sanitize";

const CURP = "BADD110313HCMLNS06";
const CLABE = "012068001479933313";

function aplicar(
  documentoId: string,
  extraido: Record<string, unknown>,
  respuestas: Record<string, unknown> = {},
  autollenado: Autollenado = {},
  tipoPersona: "PF" | "PFAE" | "PM" = "PF",
  slotId = documentoId,
) {
  return aplicarDocumento({
    respuestas,
    autollenado,
    documentoId,
    slotId,
    extraido,
    tipoPersona,
    aplicables: new Set(preguntasAplicables(DEFAULT_CATALOGO, tipoPersona, respuestas).map((p) => p.id)),
    limpiar: (p, v) => limpiarRespuestas(DEFAULT_CATALOGO, { [p]: v })[p],
  });
}

describe("autollenado con documentos", () => {
  it("la INE llena el nombre y la CURP de una persona física", () => {
    const r = aplicar("ine_titular", { nombreCompleto: "  DIEGO  BADILLO DOMINGUEZ ", curp: "badd 110313 hcmlns06" });
    expect(r.respuestas).toEqual({ nombre_titular: "DIEGO BADILLO DOMINGUEZ", curp: CURP });
    expect(r.llenadas.sort()).toEqual(["curp", "nombre_titular"]);
    expect(r.autollenado.curp).toMatchObject({ documento: "ine_titular", slotId: "ine_titular", valor: CURP });
  });

  it("no llena lo que no pasa su validación", () => {
    const r = aplicar("ine_titular", { nombreCompleto: null, curp: "BADD110313HCMLNS07" });
    expect(r.respuestas).toEqual({});
    const c = aplicar("comprobante_bancario", { clabe: "012068001479933314", banco: "BBVA" });
    expect(c.respuestas).toEqual({ banco: "BBVA" });
  });

  it("el banco sale de la CLABE", () => {
    const r = aplicar("comprobante_bancario", { clabe: "0120 6800 1479 9333 13", banco: "Bancomer" });
    expect(r.respuestas).toEqual({ clabe: CLABE, banco: "BBVA México" });
  });

  it("no pisa lo que el concesionario escribió", () => {
    const r = aplicar("ine_titular", { nombreCompleto: "DIEGO BADILLO", curp: CURP }, { nombre_titular: "Diego Badillo D." });
    expect(r.respuestas.nombre_titular).toBe("Diego Badillo D.");
    expect(r.respuestas.curp).toBe(CURP);
  });

  it("un documento de menos prioridad no reemplaza al de más; el mismo documento vuelto a subir sí", () => {
    const constancia = aplicar("constancia_fiscal", { rfc: "BADD110313AB1" });
    const opinion = aplicar("opinion_cumplimiento", { rfc: "BADD110313XY9" }, constancia.respuestas, constancia.autollenado);
    expect(opinion.respuestas.rfc).toBe("BADD110313AB1");
    const otra = aplicar("constancia_fiscal", { rfc: "BADD110313ZZ9" }, opinion.respuestas, opinion.autollenado);
    expect(otra.respuestas.rfc).toBe("BADD110313ZZ9");
  });

  it("uno de más prioridad reemplaza el dato que nadie cambió", () => {
    const opinion = aplicar("opinion_cumplimiento", { rfc: "BADD110313XY9" });
    const constancia = aplicar("constancia_fiscal", { rfc: "BADD110313AB1" }, opinion.respuestas, opinion.autollenado);
    expect(constancia.respuestas.rfc).toBe("BADD110313AB1");
  });

  it("solo llena preguntas que aplican al tipo de persona", () => {
    const r = aplicar("constancia_fiscal", { rfc: "CCE810101GX4", nombreORazonSocial: "CEMENTOS SA DE CV", curp: CURP }, {}, {}, "PM");
    expect(r.respuestas).toEqual({ rfc: "CCE810101GX4", razon_social: "CEMENTOS SA DE CV" });
  });

  it("la Constancia llena domicilio y giro", () => {
    const r = aplicar("constancia_fiscal", {
      domicilio: "AV. REFORMA 10, COL. CENTRO",
      codigoPostal: "06000",
      municipio: "CUAUHTEMOC",
      entidadFederativa: "CIUDAD DE MEXICO",
      actividadesEconomicas: ["Comercio al por menor de materiales para la construcción 100%"],
    });
    expect(r.respuestas).toMatchObject({
      domicilio_fiscal: "AV. REFORMA 10, COL. CENTRO",
      codigo_postal: "06000",
      municipio: "CUAUHTEMOC",
      estado: "CIUDAD DE MEXICO",
      giro: "Comercio al por menor de materiales para la construcción (100 %)",
    });
  });

  it("el giro lleva todas las actividades del SAT, de la de más porcentaje a la de menos", () => {
    const r = aplicar("constancia_fiscal", {
      actividadesEconomicas: [
        { actividad: "Comercio al por mayor de cemento, tabique y grava", porcentaje: 40 },
        { actividad: " Comercio al por menor en ferreterías y tlapalerías. ", porcentaje: 60 },
        { actividad: "", porcentaje: 0 },
      ],
    });
    expect(r.respuestas.giro).toBe(
      "Comercio al por menor en ferreterías y tlapalerías (60 %); Comercio al por mayor de cemento, tabique y grava (40 %)",
    );
  });

  it("la fecha de constitución no se toma de una asamblea, sino de la constitutiva que cita", () => {
    const pm = (extraido: Record<string, unknown>) => aplicar("acta_constitutiva", extraido, {}, {}, "PM").respuestas.fecha_constitucion;
    expect(pm({ tipoDetectado: "acta_constitutiva", fechaEscritura: "1995-02-01" })).toBe("1995-02-01");
    expect(pm({ tipoDetectado: "acta_asamblea", fechaEscritura: "2012-07-18", constitucion: { fechaEscritura: "2007-01-01" } })).toBe("2007-01-01");
    expect(pm({ tipoDetectado: "acta_asamblea", fechaEscritura: "2012-07-18", constitucion: null })).toBeUndefined();
  });

  it("la nacionalidad sale de la INE, el pasaporte o el acta; si no es clara, no se llena", () => {
    expect(aplicar("ine_titular", { tipoDetectado: "ine" }).respuestas.nacionalidad).toBe("Mexicana");
    expect(aplicar("ine_titular", { tipoDetectado: "pasaporte", nacionalidad: "MEXICANA" }).respuestas.nacionalidad).toBe("Mexicana");
    expect(aplicar("ine_titular", { tipoDetectado: "pasaporte", nacionalidad: "ESTADOUNIDENSE" }).respuestas.nacionalidad).toBe("Extranjera");
    expect(aplicar("ine_titular", { tipoDetectado: "pasaporte", nacionalidad: null }).respuestas.nacionalidad).toBeUndefined();
    expect(aplicar("acta_constitutiva", { nacionalidad: "mexicana" }, {}, {}, "PM").respuestas.nacionalidad).toBe("Mexicana");
    // La INE de un representante no dice nada de la empresa.
    expect(aplicar("ine_titular", { tipoDetectado: "ine" }, {}, {}, "PM").respuestas.nacionalidad).toBeUndefined();
  });

  it("los socios de la estructura accionaria llenan los propietarios", () => {
    const r = aplicar(
      "estructura_accionaria",
      { socios: [{ nombre: "ANA PEREZ", porcentaje: 60 }, { nombre: "LUIS PEREZ", porcentaje: null }, { nombre: "" }] },
      { tiene_representante: true },
      {},
      "PM",
    );
    expect(r.respuestas.propietarios_reales).toEqual([{ nombre: "ANA PEREZ", porcentaje: 60 }, { nombre: "LUIS PEREZ" }]);
  });

  it("el contacto que capturó Aviva llena correo y teléfono", () => {
    const r = aplicar("contacto", { email: "tienda@ejemplo.mx", telefono: "+525512345678" });
    expect(r.respuestas).toEqual({ email: "tienda@ejemplo.mx", telefono: "5512345678" });
  });
});

describe("estado, quitar y proteger", () => {
  const base = aplicar("ine_titular", { nombreCompleto: "DIEGO BADILLO", curp: CURP });

  it("distingue lo leído de lo corregido", () => {
    expect(estadoDato(base.respuestas, base.autollenado, "curp")).toBe("leido");
    expect(estadoDato({ ...base.respuestas, curp: "OTRA" }, base.autollenado, "curp")).toBe("corregido");
    expect(estadoDato(base.respuestas, base.autollenado, "rfc")).toBeNull();
  });

  it("al quitar el documento se borra lo que llenó, salvo lo corregido", () => {
    const r = quitarDocumento({ ...base.respuestas, nombre_titular: "Diego B." }, base.autollenado, "ine_titular");
    expect(r.respuestas).toEqual({ nombre_titular: "Diego B." });
    expect(r.autollenado).toEqual({});
  });

  it("un guardado con la versión vieja del formulario no borra lo que se llenó solo", () => {
    const entrantes = { curp: "", nombre_titular: "", giro: "Ferretería" };
    expect(protegerAutollenado(entrantes, base.respuestas, base.autollenado)).toEqual({ giro: "Ferretería" });
  });
});
