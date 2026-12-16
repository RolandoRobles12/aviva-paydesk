import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOGO } from "../../src/kyc/catalogo/defaultCatalog";
import { evaluarDocumento } from "../../src/kyc/reglas/documentChecks";
import { evaluarRespuestas } from "../../src/kyc/reglas/expedienteChecks";
import type { ExtraccionCualquiera } from "../../src/kyc/ocr/schemas";

const def = (id: string) => DEFAULT_CATALOGO.documentos.find((d) => d.id === id)!;
const base = { legible: true, senalesAlteracion: [], observaciones: "" };
const hoy = "2026-11-24";
const r = {
  razon_social: "Corrugados del Centro, S.A. de C.V.",
  rfc: "CCE810101GX4",
  clabe: "012068001479933313",
  banco: "BBVA",
  codigo_postal: "26088",
};
const nivel = (checks: { id: string; nivel: string }[], id: string) => checks.find((c) => c.id === id)?.nivel;

describe("document rules", () => {
  it("opinión: must be positive, recent and the same RFC", () => {
    const ok = evaluarDocumento(
      def("opinion_cumplimiento"),
      {
        ...base,
        tipoDetectado: "opinion_cumplimiento",
        rfc: "CCE810101GX4",
        nombreORazonSocial: null,
        sentido: "positiva",
        fechaEmision: "2026-11-01",
        folio: null,
      } as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, hoy },
    );
    expect(ok.every((c) => c.nivel === "ok")).toBe(true);
    const mal = evaluarDocumento(
      def("opinion_cumplimiento"),
      {
        ...base,
        tipoDetectado: "opinion_cumplimiento",
        rfc: "XXX810101GX4",
        nombreORazonSocial: null,
        sentido: "negativa",
        fechaEmision: "2026-05-01",
        folio: null,
      } as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, hoy },
    );
    expect(nivel(mal, "opinion_positiva")).toBe("error");
    expect(nivel(mal, "antiguedad")).toBe("error");
    expect(nivel(mal, "rfc_coincide")).toBe("error");
  });

  it("opinión: warns before it lapses and says what to do when it is negative", () => {
    const op = (sentido: string, fechaEmision: string) =>
      evaluarDocumento(
        def("opinion_cumplimiento"),
        { ...base, tipoDetectado: "opinion_cumplimiento", rfc: "CCE810101GX4", nombreORazonSocial: null, sentido, fechaEmision, folio: null } as ExtraccionCualquiera,
        { tipoPersona: "PM", respuestas: r, hoy },
      );
    // Issued 2026-08-30: valid through 2026-11-30, six days from "hoy".
    const pronto = op("positiva", "2026-08-30");
    expect(nivel(pronto, "antiguedad")).toBe("ok");
    const aviso = pronto.find((c) => c.id === "por_vencer");
    expect(aviso?.nivel).toBe("aviso");
    expect(aviso?.paraConcesionario).toBe(true);
    expect(aviso?.mensaje).toContain("30/11/2026");
    expect(nivel(op("positiva", "2026-10-01"), "por_vencer")).toBeUndefined();
    const negativa = op("negativa", "2026-11-01").find((c) => c.id === "opinion_positiva");
    expect(negativa?.mensaje).toContain("Cómo descargar este documento");
    expect(op("no_inscrito", "2026-11-01").find((c) => c.id === "opinion_positiva")?.mensaje).toContain("no está inscrito");
  });

  it("wrong document type stops the other rules", () => {
    const c = evaluarDocumento(
      def("opinion_cumplimiento"),
      {
        ...base,
        tipoDetectado: "ine",
        rfc: null,
        nombreORazonSocial: null,
        sentido: "no_identificado",
        fechaEmision: null,
        folio: null,
      } as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, hoy },
    );
    expect(c).toHaveLength(1);
    expect(c[0].id).toBe("tipo_documento");
    expect(c[0].mensaje).toContain("una INE");
  });

  it("bank proof: CLABE and holder must match the signer", () => {
    const c = evaluarDocumento(
      def("comprobante_bancario"),
      {
        ...base,
        tipoDetectado: "estado_cuenta_bancario",
        banco: "BBVA",
        titular: "OTRA EMPRESA SA DE CV",
        clabe: "012068001479933313",
        numeroCuenta: null,
        fechaDocumento: null,
      } as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, hoy },
    );
    expect(nivel(c, "clabe_coincide")).toBe("ok");
    expect(nivel(c, "titular_cuenta")).toBe("error");
  });

  it("INE: expired, one side only, name of the representative", () => {
    const c = evaluarDocumento(
      def("ine_representante"),
      {
        ...base,
        tipoDetectado: "ine",
        nombreCompleto: "GERARDO ARIZPE CARDENAS",
        curp: null,
        fechaNacimiento: null,
        vigenciaHasta: "2025",
        lados: "frente",
        numeroDocumento: null,
        nacionalidad: null,
      } as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, personaNombre: "Mónica Heath Garza", hoy },
    );
    expect(nivel(c, "vigencia")).toBe("error");
    expect(nivel(c, "ine_reverso")).toBe("error");
    expect(nivel(c, "nombre_coincide")).toBe("aviso");
  });

  it("constancia: avisa a Legal si ninguna actividad es de materiales para la construcción", () => {
    const constancia = (actividadesEconomicas: unknown) =>
      evaluarDocumento(
        def("constancia_fiscal"),
        {
          ...base,
          tipoDetectado: "constancia_situacion_fiscal",
          rfc: "CCE810101GX4",
          nombreORazonSocial: "Corrugados del Centro, S.A. de C.V.",
          regimenCapital: null,
          regimenesFiscales: [],
          curp: null,
          codigoPostal: "26088",
          domicilio: null,
          municipio: null,
          entidadFederativa: null,
          actividadesEconomicas,
          fechaEmision: "2026-11-01",
          estatusPadron: "ACTIVO",
          idCif: null,
        } as unknown as ExtraccionCualquiera,
        { tipoPersona: "PM", respuestas: r, hoy },
      );
    const giro = (c: ReturnType<typeof constancia>) => c.find((x) => x.id === "giro");
    expect(
      giro(
        constancia([
          { actividad: "Otros servicios de publicidad", porcentaje: 70 },
          { actividad: "Comercio al por menor en ferreterías y tlapalerías", porcentaje: 30 },
        ]),
      ),
    ).toBeUndefined();
    expect(giro(constancia(["Comercio al por mayor de cemento, tabique y grava 100%"]))).toBeUndefined();
    const fuera = giro(constancia([{ actividad: "Fabricación de muebles de madera", porcentaje: 100 }]));
    expect(fuera).toMatchObject({ nivel: "aviso" });
    expect(fuera?.paraConcesionario).toBeFalsy();
    expect(giro(constancia([]))).toMatchObject({ nivel: "aviso" });
  });

  it("acta: avisa si es una asamblea, si faltan páginas o si el objeto no cubre materiales", () => {
    const acta = (extra: Record<string, unknown>) =>
      evaluarDocumento(
        def("acta_constitutiva"),
        {
          ...base,
          tipoDetectado: "acta_constitutiva",
          razonSocial: "Corrugados del Centro, S.A. de C.V.",
          tipoSociedad: "S.A. de C.V.",
          nacionalidad: "mexicana",
          numeroEscritura: "20141",
          fechaEscritura: "1995-02-01",
          notario: "Lic. Alfredo Castillo Colmenares",
          numeroNotaria: "25",
          lugarNotaria: "Oaxaca de Juárez, Oaxaca",
          paginasFaltantes: [],
          constitucion: null,
          inscripcionRegistro: { folioMercantil: null, fechaInscripcion: "1997-07-15", lugar: "Santa Cruz Huatulco", datosAdicionales: "Registro 25 del Libro de la Sección de Comercio" },
          socios: [],
          administracion: "administrador_unico",
          administradores: [],
          apoderados: [],
          objetoIncluyeMateriales: true,
          ...extra,
        } as unknown as ExtraccionCualquiera,
        { tipoPersona: "PM", respuestas: r, hoy },
      );
    const completa = acta({});
    expect(nivel(completa, "es_asamblea")).toBeUndefined();
    expect(nivel(completa, "paginas_faltantes")).toBeUndefined();
    expect(nivel(completa, "objeto_social")).toBeUndefined();
    // Una escritura vieja sin folio electrónico, con libro y sección, sí cuenta como inscrita.
    expect(nivel(completa, "inscripcion_rpp")).toBeUndefined();

    const asamblea = acta({ tipoDetectado: "acta_asamblea" });
    expect(asamblea.find((c) => c.id === "es_asamblea")).toMatchObject({ nivel: "aviso", paraConcesionario: true });

    const incompleta = acta({ paginasFaltantes: ["Pág. 8"] });
    expect(incompleta.find((c) => c.id === "paginas_faltantes")).toMatchObject({ nivel: "aviso", paraConcesionario: true });
    expect(incompleta.find((c) => c.id === "paginas_faltantes")?.mensaje).toContain("Pág. 8");

    const objeto = acta({ objetoIncluyeMateriales: false }).find((c) => c.id === "objeto_social");
    expect(objeto).toMatchObject({ nivel: "aviso" });
    expect(objeto?.paraConcesionario).toBeFalsy();
  });

  it("illegible document asks for a new one", () => {
    const c = evaluarDocumento(
      def("constancia_fiscal"),
      { ...base, legible: false, tipoDetectado: "otro_documento" } as unknown as ExtraccionCualquiera,
      { tipoPersona: "PM", respuestas: r, hoy },
    );
    expect(c).toEqual([expect.objectContaining({ id: "legible", nivel: "error", paraConcesionario: true })]);
  });
});

describe("expediente rules", () => {
  it("flags an invalid CLABE and a bank that does not match", () => {
    expect(nivel(evaluarRespuestas("PM", { ...r, clabe: "012068001479933314" }), "clabe_valida")).toBe(
      "error",
    );
    expect(nivel(evaluarRespuestas("PM", { ...r, banco: "Banorte" }), "banco_coincide")).toBe("error");
  });
  it("warns when no partner has 25 %", () => {
    const c = evaluarRespuestas("PM", {
      ...r,
      propietarios_reales: [
        { nombre: "A", porcentaje: 20 },
        { nombre: "B", porcentaje: 20 },
        { nombre: "C", porcentaje: 20 },
        { nombre: "D", porcentaje: 20 },
        { nombre: "E", porcentaje: 20 },
      ],
    });
    expect(nivel(c, "propietario_real")).toBe("aviso");
  });
  it("RFC length depends on the kind of person", () => {
    expect(nivel(evaluarRespuestas("PF", { rfc: "CCE810101GX4" }), "rfc_valido")).toBe("error");
  });
});
