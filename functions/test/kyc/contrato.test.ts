import { describe, expect, it, vi } from "vitest";
vi.mock("../../src/kyc/lib/db", () => ({ db: {}, FieldValue: {} }));
import {
  calcularVariables,
  firmantesConcesionario,
  variablesFinales,
} from "../../src/kyc/convenio/variables";
import { cuerpoAgregarFirmante, cuerpoCrearDocumento } from "../../src/kyc/convenio/zapsign";
import { CONTRATO_DEFAULT } from "../../src/kyc/convenio/config";

const respuestasPM = {
  razon_social: "CORRUGADOS DEL CENTRO, S.A. DE C.V.",
  rfc: "CCE810101GX4",
  domicilio_fiscal: "Lib. Manuel Pérez Treviño 316, Esfuerzo Nacional",
  municipio: "Piedras Negras",
  estado: "Coahuila",
  codigo_postal: "26088",
  email: "pagos@construramacheche.com",
  tienda_nombre: "Cheche",
  tienda_direccion:
    "Libramiento Manuel Pérez Treviño No. 316, Col. Esfuerzo Nacional, Piedras Negras, Coahuila",
  clabe: "012068001479933313",
  banco: "BBVA",
  representantes: [
    {
      nombre: "Mónica Heath Garza",
      email: "monica@ejemplo.com",
      telefono: "878 123 4567",
      cargo: "Consejera",
    },
    {
      nombre: "Gerardo Arizpe Cárdenas",
      email: "gerardo@ejemplo.com",
      telefono: "8781234568",
      cargo: "Consejero",
    },
  ],
};

const acta = {
  legible: true,
  tipoDetectado: "acta_constitutiva" as const,
  senalesAlteracion: [],
  observaciones: "",
  razonSocial: "CORRUGADOS DEL CENTRO, S.A. DE C.V.",
  tipoSociedad: "S.A. de C.V.",
  nacionalidad: "mexicana",
  numeroEscritura: "1",
  fechaEscritura: "1981-01-01",
  notario: "Lic. Ignacio Arizpe Dávila",
  numeroNotaria: "3",
  lugarNotaria: "Sabinas, Coahuila",
  paginasFaltantes: [],
  constitucion: null,
  objetoIncluyeMateriales: true,
  inscripcionRegistro: {
    folioMercantil: null,
    fechaInscripcion: "1981-03-19",
    lugar: "Sabinas, Coah.",
    datosAdicionales: "la Partida 371, Folios 195-196, Tomo 2, Libro 3, Sección Comercio",
  },
  socios: [],
  administracion: "consejo" as const,
  administradores: [],
  apoderados: [],
};

const poder = {
  legible: true,
  tipoDetectado: "poder_notarial" as const,
  senalesAlteracion: [],
  observaciones: "",
  numeroEscritura: "390",
  fechaEscritura: "2010-10-23",
  notario: "Lic. Ramón Pope Rodríguez",
  numeroNotaria: "2",
  lugarNotaria: "Piedras Negras, Coah.",
  paginasFaltantes: [],
  poderdante: "CORRUGADOS DEL CENTRO",
  apoderados: [{ nombre: "MONICA HEATH GARZA" }, { nombre: "GERARDO ARIZPE CARDENAS" }],
  facultades: {
    pleitosCobranzas: true,
    actosAdministracion: true,
    actosDominio: true,
    titulosCredito: null,
    otorgarPoderes: null,
  },
  ejercicio: "mancomunado" as const,
  limitaciones: null,
  inscripcionRegistro: null,
};

describe("contract variables", () => {
  it("builds the Carátula of a persona moral", () => {
    const v = calcularVariables({
      tipoPersona: "PM",
      respuestas: respuestasPM,
      numeroTienda: "0487",
      acta,
      poder,
      lugarFirmaDefault: "Ciudad de México",
      hoy: "2026-10-08",
    });
    expect(v.NOMBRE_CONCESIONARIO).toBe("CORRUGADOS DEL CENTRO, S.A. DE C.V.");
    expect(v.REPRESENTANTES).toBe("Mónica Heath Garza y Gerardo Arizpe Cárdenas");
    expect(v.DATOS_CONSTITUCION).toBe(
      "Escritura Pública No. 1, de fecha 1 de enero de 1981, otorgada ante la fe del Lic. Ignacio Arizpe Dávila, Notario Público No. 3 de Sabinas, Coahuila. Inscrita en el Registro Público de Sabinas, Coah. bajo la Partida 371, Folios 195-196, Tomo 2, Libro 3, Sección Comercio el 19 de marzo de 1981.",
    );
    expect(v.DATOS_PODER).toContain("Escritura Pública No. 390, de fecha 23 de octubre de 2010");
    expect(v.DATOS_PODER).toContain(
      "facultades para pleitos y cobranzas, actos de administración y actos de dominio",
    );
    expect(v.CUENTA_DISPERSION).toBe(
      "BBVA CLABE 012068001479933313 a nombre de CORRUGADOS DEL CENTRO, S.A. DE C.V.",
    );
    expect(v.FECHA_ALTA).toBe("08/10/2026");
    expect(v.CARACTER_REPRESENTANTE).toBe("X");
    expect(v.LUGAR_FIRMA).toBe("Piedras Negras, Coahuila");
  });

  it("una asamblea subida como acta no se cita como la constitución", () => {
    const asamblea = {
      ...acta,
      tipoDetectado: "acta_asamblea" as const,
      numeroEscritura: "3428",
      fechaEscritura: "2012-07-18",
      notario: "Lic. Jorge Gerardo Gutiérrez Ortiz Monasterio",
      numeroNotaria: "1",
      lugarNotaria: "Tequila, Jalisco",
      constitucion: { numeroEscritura: "1", fechaEscritura: "1981-01-01" },
      apoderados: [
        {
          nombre: "MONICA HEATH GARZA",
          facultades: { pleitosCobranzas: true, actosAdministracion: true, actosDominio: null, titulosCredito: null, otorgarPoderes: null },
          ejercicio: "individual" as const,
        },
      ],
    };
    const r = {
      ...respuestasPM,
      representantes: [{ nombre: "Mónica Heath Garza", cargo: "Apoderada", email: "m@ejemplo.com", telefono: "5512345678" }],
    };
    const v = calcularVariables({
      tipoPersona: "PM",
      respuestas: r,
      numeroTienda: "0487",
      acta: asamblea,
      lugarFirmaDefault: "Ciudad de México",
      hoy: "2026-10-08",
    });
    // Vacío: Legal lo captura (es obligatorio antes de mandar a firma).
    expect(v.DATOS_CONSTITUCION).toBe("");
    expect(v.DATOS_PODER).toBe(
      "Las facultades del representante constan en la Escritura Pública No. 3428, de fecha 18 de julio de 2012, otorgada ante la fe del Lic. Jorge Gerardo Gutiérrez Ortiz Monasterio, Notario Público No. 1 de Tequila, Jalisco, que protocoliza un acta de asamblea.",
    );
  });

  it("persona física signs for herself", () => {
    const r = {
      nombre_titular: "María López Ruiz",
      email: "maria@ejemplo.com",
      telefono: "5512345678",
      rfc: "LORM850101AB1",
      tiene_representante: false,
    };
    const v = calcularVariables({
      tipoPersona: "PF",
      respuestas: r,
      numeroTienda: "0046",
      lugarFirmaDefault: "Ciudad de México",
    });
    expect(v.DATOS_CONSTITUCION).toBe("No aplica (persona física).");
    expect(v.CARACTER_PROPIO).toBe("X");
    expect(firmantesConcesionario("PF", r)).toEqual([
      expect.objectContaining({
        nombre: "María López Ruiz",
        email: "maria@ejemplo.com",
        rol: "concesionario",
      }),
    ]);
  });

  it("Legal's corrections win, and empty required values are reported", () => {
    const v = calcularVariables({
      tipoPersona: "PM",
      respuestas: respuestasPM,
      numeroTienda: "0487",
      acta: null,
      poder: null,
      lugarFirmaDefault: "CDMX",
    });
    const { finales, faltantes } = variablesFinales(v, { DATOS_PODER: "Escritura 390…" });
    expect(finales.DATOS_PODER).toBe("Escritura 390…");
    expect(faltantes).toContain("3. Datos de constitución (persona moral)");
    expect(faltantes).not.toContain("4. Datos del poder del representante");
  });
});

describe("ZapSign payloads", () => {
  it("create-doc carries the first signer and every variable as {{NAME}}", () => {
    const body = cuerpoCrearDocumento(CONTRATO_DEFAULT, {
      templateId: "tpl-123",
      externalId: "exp-1",
      carpeta: "/Construrama/0487 Piedras Negras",
      primerFirmante: { nombre: "Mónica Heath Garza", email: "monica@ejemplo.com", telefono: "878 123 4567" },
      variables: { RFC: "CCE810101GX4", FIRMANTES: "A y B" },
    });
    expect(body).toMatchObject({
      template_id: "tpl-123",
      signer_name: "Mónica Heath Garza",
      signer_phone_country: "52",
      signer_phone_number: "8781234567",
      lang: "es",
      external_id: "exp-1",
      signature_order_active: true,
    });
    expect(body.data).toEqual([
      { de: "{{RFC}}", para: "CCE810101GX4" },
      { de: "{{FIRMANTES}}", para: "A y B" },
    ]);
  });
  it("add-signer locks name and email and sets the authentication", () => {
    const body = cuerpoAgregarFirmante(CONTRATO_DEFAULT, {
      nombre: "Salvador Hernández",
      email: "s@aviva.com",
      externalId: "exp-1-2",
    });
    expect(body).toMatchObject({
      name: "Salvador Hernández",
      email: "s@aviva.com",
      auth_mode: "assinaturaTela-tokenEmail",
      lock_name: true,
      lock_email: true,
    });
    expect(body).not.toHaveProperty("phone_number");
  });
});
