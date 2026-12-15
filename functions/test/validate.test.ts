import { describe, expect, it } from "vitest";
import { esNombreGenerico, montoCuadra, nombreCoincide, normalizar, revisarFechaEntrega, validarAnalisis } from "../src/ocr/validate";
import type { AnalisisDocumento } from "../src/ocr/analizar";

const base: AnalisisDocumento = {
  legible: true,
  tipoDetectado: "cotizacion",
  emisor: "Construrama TEQ",
  nombreCliente: "Juan Pérez López",
  nombreRecibe: null,
  montoTotal: 11600,
  montoEnLetra: null,
  montos: [10000, 1600, 11600],
  sumaPartidas: null,
  fechas: ["2025-03-12"],
  fechaEntrega: null,
  tieneFirma: null,
  evidenciaEntrega: null,
  senalesAlteracion: [],
  observaciones: "",
};

const fallidas = (r: ReturnType<typeof validarAnalisis>) => r.reglas.filter((x) => !x.ok).map((x) => x.id);

describe("validarAnalisis", () => {
  // Los dos documentos reales de una clienta (Construrama, Piedras Negras):
  // la cotización del punto de venta sale sin nombre de cliente, y el
  // comprobante es la misma nota de venta con sello de "Entregado" y el
  // pagaré firmado por ella.
  const cotizacionSinNombre: AnalisisDocumento = {
    ...base,
    tipoDetectado: "cotizacion",
    nombreCliente: null,
    montoTotal: 14988.51,
    montos: [13878.25, 1110.26, 14988.51],
    fechas: ["2026-11-24"],
  };
  const notaEntregada: AnalisisDocumento = {
    ...base,
    tipoDetectado: "nota_de_venta",
    nombreCliente: "ELDA ORTIZ CAMPA",
    montoTotal: 14988.51,
    montos: [13878.25, 1110.26, 14988.51],
    fechas: ["2026-11-24"],
    tieneFirma: true,
    evidenciaEntrega: true,
  };

  it("acepta una cotización sin nombre de cliente si el monto cuadra", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: cotizacionSinNombre,
      cliente: "Elda Ortiz Campa",
      montoDeclarado: 14988.51,
    });
    expect(r.estado).toBe("aprobado");
  });

  it("manda a revisión una cotización a nombre de otra persona", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...cotizacionSinNombre, nombreCliente: "Pedro Gómez Ruiz" },
      cliente: "Elda Ortiz Campa",
      montoDeclarado: 14988.51,
    });
    expect(r.estado).toBe("revisar");
    expect(r.reglas.find((x) => x.id === "cliente")?.detalle).toContain("Pedro Gómez Ruiz");
  });

  it("acepta como comprobante la nota de venta con la entrega marcada y firmada", () => {
    const r = validarAnalisis({
      tipo: "comprobante",
      analisis: notaEntregada,
      cliente: "Elda Ortiz Campa",
      fechaDeclarada: "2026-11-24",
    });
    expect(r.estado).toBe("aprobado");
  });

  it("rechaza como comprobante una nota de venta que no muestra la entrega", () => {
    const r = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...notaEntregada, evidenciaEntrega: false },
      cliente: "Elda Ortiz Campa",
    });
    expect(r.estado).toBe("rechazado");
    expect(fallidas(r)).toContain("tipo");
  });

  it("el comprobante sin nombre del cliente pide al menos la firma de recibido", () => {
    const firmado = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...notaEntregada, nombreCliente: null },
      cliente: "Elda Ortiz Campa",
    });
    expect(firmado.estado).toBe("aprobado");
    const r = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...notaEntregada, nombreCliente: null, tieneFirma: null },
      cliente: "Elda Ortiz Campa",
    });
    expect(r.estado).toBe("revisar");
    expect(fallidas(r)).toEqual(["cliente"]);
  });

  it("acepta una cotización que cuadra", () => {
    const r = validarAnalisis({ tipo: "cotizacion", analisis: base, cliente: "Juan Perez", montoDeclarado: 11600 });
    expect(r.estado).toBe("aprobado");
  });

  it("rechaza al momento un documento ilegible y no evalúa lo demás", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...base, legible: false },
      cliente: "Juan Perez",
      montoDeclarado: 1,
    });
    expect(r.estado).toBe("rechazado");
    expect(fallidas(r)).toEqual(["legible"]);
  });

  it("rechaza al momento un documento de otro tipo", () => {
    const r = validarAnalisis({ tipo: "comprobante", analisis: base, cliente: "Juan Perez" });
    expect(r.estado).toBe("rechazado");
    expect(fallidas(r)).toContain("tipo");
  });

  it("manda a revisión (no rechaza) un monto que no coincide", () => {
    const r = validarAnalisis({ tipo: "cotizacion", analisis: base, cliente: "Juan Perez", montoDeclarado: 9000 });
    expect(r.estado).toBe("revisar");
    expect(fallidas(r)).toEqual(["monto"]);
  });

  it("acepta el monto si aparece en cualquier renglón, con tolerancia de un centavo", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...base, montoTotal: null },
      cliente: "Juan Perez",
      montoDeclarado: 10000.004,
    });
    expect(fallidas(r)).not.toContain("monto");
  });

  it("manda a revisión un archivo repetido y uno con señales de alteración", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...base, senalesAlteracion: ["el total usa otra tipografía"] },
      cliente: "Juan Perez",
      montoDeclarado: 11600,
      duplicadoEn: "123",
    });
    expect(r.estado).toBe("revisar");
    expect(fallidas(r)).toEqual(["duplicado", "alteracion"]);
  });

  it("en un comprobante revisa firma y fecha", () => {
    const r = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...base, tipoDetectado: "nota_de_remision", tieneFirma: false },
      cliente: "Juan Perez",
      // Una entrega anterior a la fecha del documento no cuadra.
      fechaDeclarada: "2025-03-01",
    });
    expect(r.estado).toBe("revisar");
    expect(fallidas(r)).toEqual(["firma", "fecha"]);
  });

  it("una firma que no aplica (null) no cuenta como faltante", () => {
    const r = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...base, tipoDetectado: "comprobante_de_entrega", tieneFirma: null },
      cliente: "Juan Perez",
      fechaDeclarada: "2025-03-12",
    });
    expect(r.estado).toBe("aprobado");
  });
});

describe("casos reales que caían en revisión sin motivo", () => {
  it("una cotización a nombre de “PUBLICO EN GENERAL” cuenta como sin nombre", () => {
    const r = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...base, nombreCliente: "PUBLICO EN GENERAL" },
      cliente: "Israel Valerio Duran",
      montoDeclarado: 11600,
    });
    expect(r.estado).toBe("aprobado");
    expect(r.reglas.find((x) => x.id === "cliente")?.detalle).toContain("PUBLICO EN GENERAL");
  });

  it("“MARCO LOPEZ” es Marcos Lopez Apolonio, y el total puede venir solo con letra o redondeado", () => {
    // Promosa (Huatulco): el total está al pie de la segunda hoja, tenue, y con letra.
    const analisis = { ...base, nombreCliente: "MARCO LOPEZ", montoTotal: null, montos: [5.79, 3278.86], montoEnLetra: 15301.81 };
    const r = validarAnalisis({ tipo: "cotizacion", analisis, cliente: "Marcos  Lopez Apolonio", montoDeclarado: 15301.81 });
    expect(r.estado).toBe("aprobado");
    const redondeado = validarAnalisis({
      tipo: "cotizacion",
      analisis: { ...analisis, montoTotal: 15301.81 },
      cliente: "Marcos Lopez Apolonio",
      montoDeclarado: 15302,
    });
    expect(fallidas(redondeado)).toEqual([]);
  });

  it("el motivo del monto dice las dos cifras, para quien revisa", () => {
    const r = validarAnalisis({ tipo: "cotizacion", analisis: base, cliente: "Juan Perez", montoDeclarado: 9000 });
    expect(r.reglas.find((x) => x.id === "monto")?.detalle).toMatch(/9,000\.00.*11,600\.00/);
  });

  it("la nota de Aracely: fecha del pedido impresa y la de entrega a mano junto a la firma", () => {
    const nota: AnalisisDocumento = {
      ...base,
      tipoDetectado: "nota_de_venta",
      nombreCliente: "ARACELY MARTINEZ HERNANDEZ",
      nombreRecibe: "Aracely Mtnez Hdez",
      montoTotal: 20000.01,
      fechas: ["2026-11-04", "2026-11-09"],
      fechaEntrega: "2026-11-09",
      tieneFirma: true,
      evidenciaEntrega: true,
    };
    const ctx = { tipo: "comprobante" as const, cliente: "Aracely  Martinez Hernandez", hoy: "2026-12-03" };
    expect(validarAnalisis({ ...ctx, analisis: nota, fechaDeclarada: "2026-11-09" }).estado).toBe("aprobado");
    // Si el modelo no distinguió la fecha de entrega, basta con que sea posterior a la del pedido.
    const sinEntrega = { ...nota, fechas: ["2026-11-04"], fechaEntrega: null };
    expect(validarAnalisis({ ...ctx, analisis: sinEntrega, fechaDeclarada: "2026-11-09" }).estado).toBe("aprobado");
    // Pero si el documento dice otra fecha de entrega, se revisa.
    const otra = validarAnalisis({ ...ctx, analisis: nota, fechaDeclarada: "2026-11-20" });
    expect(fallidas(otra)).toEqual(["fecha"]);
    expect(otra.reglas.find((x) => x.id === "fecha")?.detalle).toContain("09/11/2026");
  });
});

describe("redondeo: monto capturado y partidas", () => {
  // Construrama CDG, solicitud 69335324340: la tienda capturó 15,000 (el
  // crédito) por un total de 15,002.01, y las 8 partidas suman 15,002.00.
  const cotizacion: AnalisisDocumento = {
    ...base,
    nombreCliente: "RAFAEL CATARINO CARDENAS",
    montoTotal: 15002.01,
    montoEnLetra: 15002.01,
    montos: [15002.01],
    sumaPartidas: 15002,
    fechas: ["2026-12-10", "2026-12-10"],
    senalesAlteracion: [
      "La suma de los importes de las partidas es 15002.00, pero el total impreso y en letra es 15002.01 (diferencia de 1 centavo).",
    ],
  };
  const ctx = { tipo: "cotizacion" as const, cliente: "Rafael Catarino Cardenas Vazquez", montoDeclarado: 15000 };

  it("la cotización de Rafael ya no cae en revisión", () => {
    const r = validarAnalisis({ ...ctx, analisis: cotizacion });
    expect(fallidas(r)).toEqual([]);
    expect(r.estado).toBe("aprobado");
  });

  it("capturar un poco de menos vale; de más, no", () => {
    expect(montoCuadra(15000, 15002.01)).toBe(true);
    expect(montoCuadra(14900, 15002.01)).toBe(true);
    expect(montoCuadra(14000, 15002.01)).toBe(false);
    expect(montoCuadra(15003, 15002.01)).toBe(true);
    expect(montoCuadra(15010, 15002.01)).toBe(false);
    const deMas = validarAnalisis({ ...ctx, analisis: { ...cotizacion, senalesAlteracion: [] }, montoDeclarado: 15500 });
    expect(fallidas(deMas)).toEqual(["monto"]);
  });

  it("las partidas que no suman por más de un peso sí son señal, con las cifras", () => {
    const r = validarAnalisis({ ...ctx, analisis: { ...cotizacion, sumaPartidas: 13002, senalesAlteracion: [] } });
    expect(fallidas(r)).toEqual(["alteracion"]);
    expect(r.reglas.find((x) => x.id === "alteracion")?.detalle).toMatch(/13,002\.00.*15,002\.01/);
  });

  it("una señal de edición real no se descarta aunque hable de centavos", () => {
    const r = validarAnalisis({
      ...ctx,
      analisis: { ...cotizacion, senalesAlteracion: ["El total tiene otra tipografía; la suma difiere en centavos."] },
    });
    expect(fallidas(r)).toEqual(["alteracion"]);
  });
});

describe("revisarFechaEntrega", () => {
  const hoy = "2026-12-03";
  it("da un día de margen por la lectura de lo escrito a mano", () => {
    expect(revisarFechaEntrega({ fechas: [], fechaEntrega: "2026-11-09" }, "2026-11-10", hoy).ok).toBe(true);
    expect(revisarFechaEntrega({ fechas: [], fechaEntrega: "2026-11-09" }, "2026-11-12", hoy).ok).toBe(false);
  });
  it("no acepta una entrega anterior a la venta, en el futuro, o sin ninguna fecha", () => {
    expect(revisarFechaEntrega({ fechas: ["2026-11-04"], fechaEntrega: null }, "2026-11-01", hoy).ok).toBe(false);
    expect(revisarFechaEntrega({ fechas: ["2026-11-04"], fechaEntrega: null }, "2026-12-10", hoy).ok).toBe(false);
    expect(revisarFechaEntrega({ fechas: [], fechaEntrega: null }, "2026-11-09", hoy).ok).toBe(false);
  });
});

describe("nombres genéricos", () => {
  it("reconoce cómo escriben las tiendas “sin cliente”", () => {
    for (const n of ["PUBLICO EN GENERAL", "Público en Gral.", "MOSTRADOR", "Venta de mostrador", "CLIENTES VARIOS"]) {
      expect(esNombreGenerico(n)).toBe(true);
    }
    expect(esNombreGenerico("Juan Publico")).toBe(false);
  });

  it("también con clave del cliente, RFC genérico o abreviado", () => {
    for (const n of [
      "1 - PUBLICO EN GENERAL",
      "PUBLICO EN GENERAL XAXX010101000",
      "Público en Gral. (Contado)",
      "VENTA AL PUBLICO EN GENERAL",
      "P. EN GENERAL",
      "CONSUMIDOR FINAL",
      "CLIENTE MOSTRADOR 001",
    ]) {
      expect(esNombreGenerico(n), n).toBe(true);
    }
    for (const n of ["Cliente Juan Perez", "General Lopez", "Ventas Ramirez", "Juan P. Garcia"]) {
      expect(esNombreGenerico(n), n).toBe(false);
    }
  });

  it("un comprobante a “PUBLICO EN GENERAL” vale si está firmado y no lo recibió otra persona", () => {
    const comp: AnalisisDocumento = {
      ...base,
      tipoDetectado: "comprobante_de_entrega",
      nombreCliente: "PUBLICO EN GENERAL",
      nombreRecibe: "Juan Perez",
      tieneFirma: true,
    };
    const ok = validarAnalisis({ tipo: "comprobante", analisis: comp, cliente: "Juan Pérez López", fechaDeclarada: "2025-03-12" });
    expect(ok.estado).toBe("aprobado");
    const nadie = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...comp, nombreRecibe: null },
      cliente: "Juan Pérez López",
      fechaDeclarada: "2025-03-12",
    });
    expect(fallidas(nadie)).toEqual([]);
    expect(nadie.reglas.find((x) => x.id === "cliente")?.detalle).toContain("firmado de recibido");
    // Sin firma, o recibido por otra persona, sí se revisa.
    const sinFirma = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...comp, nombreRecibe: null, tieneFirma: false },
      cliente: "Juan Pérez López",
      fechaDeclarada: "2025-03-12",
    });
    expect(fallidas(sinFirma)).toEqual(["firma", "cliente"]);
    const otro = validarAnalisis({
      tipo: "comprobante",
      analisis: { ...comp, nombreRecibe: "Maria Gomez" },
      cliente: "Juan Pérez López",
      fechaDeclarada: "2025-03-12",
    });
    expect(fallidas(otro)).toEqual(["cliente"]);
  });
});

describe("nombreCoincide", () => {
  it("acepta el nombre corto, abreviaturas y errores de una letra", () => {
    expect(nombreCoincide("MARCO LOPEZ", "Marcos Lopez Apolonio")).toBe(true);
    expect(nombreCoincide("Aracely Mtnez Hdez", "Aracely Martinez Hernandez")).toBe(true);
    expect(nombreCoincide("Ma. Guadalupe Gonzales", "María Guadalupe González Ruiz")).toBe(true);
  });
  it("no se conforma con una sola palabra en común", () => {
    expect(nombreCoincide("LOPEZ", "Marcos Lopez Apolonio")).toBe(false);
    expect(nombreCoincide("Marco Antonio Ruiz", "Marcos Lopez Apolonio")).toBe(false);
    expect(nombreCoincide("Juan Lopez Gomez Torres", "Juan Lopez")).toBe(true);
    expect(nombreCoincide("Juan Lopez Gomez Torres Ruiz", "Juan Lopez")).toBe(false);
  });
  it("ignora acentos, mayúsculas y orden", () => {
    expect(nombreCoincide("LOPEZ PÉREZ, Juan", "Juan Pérez")).toBe(true);
  });
  it("pide al menos la mitad de las palabras", () => {
    expect(nombreCoincide("María Gómez", "Juan Pérez López")).toBe(false);
  });
  it("no confunde una palabra contenida en otra", () => {
    expect(nombreCoincide("Analía Ruizdíaz", "Ana Ruiz")).toBe(false);
  });
});

describe("normalizar", () => {
  it("quita acentos y signos", () => {
    expect(normalizar("¡Cotización #12!")).toBe("cotizacion 12");
  });
});
