/**
 * Reglas puras sobre lo que Claude reportó de un documento (ocr/analizar.ts).
 * No tocan red ni Firestore, para poder probarlas aisladas. Las decisiones
 * viven aquí y no en el modelo: el modelo solo dice qué ve.
 *
 * Cada regla es de `rechazo` o de `revision`:
 * - `rechazo`: el archivo claramente no sirve (ilegible, no es el tipo de
 *   documento) y la tienda lo puede corregir sola subiendo el correcto. Se
 *   rechaza al momento, sin molestar a nadie.
 * - `revision`: algo no cuadra (monto, fecha, nombre, firma, archivo
 *   repetido, señales de edición). Puede ser un error de lectura o un
 *   intento de fraude, y eso lo decide una persona: el documento se guarda
 *   pero queda en revisión hasta que un administrador lo apruebe.
 *
 * Los `detalle` son para el equipo de Aviva. A la tienda nunca se le dice
 * qué se detectó, solo que hubo un problema (ver `mensajeRechazoTienda`):
 * explicarle a quien falsificó un documento qué se notó es enseñarle a
 * hacerlo mejor.
 */
import type { AnalisisDocumento } from "./analizar";

export type DocumentoTipo = "cotizacion" | "comprobante";
export type Severidad = "rechazo" | "revision";

export interface ResultadoRegla {
  id: string;
  ok: boolean;
  severidad: Severidad;
  /** Frase en español para el equipo de Aviva (Slack, Revisión). La tienda nunca la ve. */
  detalle: string;
}

export type EstadoOcr = "aprobado" | "revisar" | "rechazado";

const TIPOS_ACEPTADOS: Record<DocumentoTipo, AnalisisDocumento["tipoDetectado"][]> = {
  cotizacion: ["cotizacion", "factura", "nota_de_venta"],
  comprobante: ["comprobante_de_entrega", "nota_de_remision"],
};

/**
 * Documentos que valen como comprobante solo si muestran la entrega: muchas
 * tiendas no tienen un formato de entrega aparte, y su comprobante es la
 * misma nota de venta (o factura) con el sello de "Entregado" y la firma
 * del cliente en el pagaré o de recibido. Sin esa evidencia, es solo la
 * venta y se rechaza como de otro tipo.
 */
const TIPOS_CON_ENTREGA: Record<DocumentoTipo, AnalisisDocumento["tipoDetectado"][]> = {
  cotizacion: [],
  comprobante: ["nota_de_venta", "factura"],
};

export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Las palabras con que los puntos de venta escriben "sin cliente": "PÚBLICO
 * EN GENERAL", "Venta de mostrador", "CLIENTES VARIOS", "Consumidor final".
 * No son "otra persona": equivalen a un documento sin nombre.
 */
const PALABRAS_GENERICAS = new Set([
  "publico",
  "general",
  "gral",
  "grl",
  "gen",
  "mostrador",
  "mostr",
  "venta",
  "ventas",
  "cliente",
  "clientes",
  "contado",
  "varios",
  "consumidor",
  "final",
  "caja",
  // La cuenta con que algunas tiendas registran las ventas a crédito de
  // Aviva ("PROYECTOS AVIVA", "CREDITO AVIVA"): no es otra persona.
  "aviva",
  "proyecto",
  "proyectos",
  "credito",
  "creditos",
]);

/** Las que distinguen un nombre genérico de, por ejemplo, "Cliente Juan". */
const NUCLEO_GENERICO = new Set(["publico", "mostrador", "mostr", "cliente", "clientes", "contado", "varios", "consumidor", "aviva"]);

/**
 * El nombre es de los que ponen las tiendas cuando no capturan al cliente,
 * aunque traiga la clave interna o el RFC genérico del SAT ("1 - PUBLICO EN
 * GENERAL", "PUBLICO EN GENERAL XAXX010101000", "Público en Gral. (Contado)").
 */
export function esNombreGenerico(nombre: string): boolean {
  const palabras = normalizar(nombre)
    .split(" ")
    .filter((t) => t && !["en", "de", "del", "al", "a", "la", "el"].includes(t))
    // Claves numéricas del cliente y el RFC genérico (XAXX010101000, XEXX010101000).
    .filter((t) => !/^\d+$/.test(t) && !/^x[ae]xx\d{6}\w{3}$/.test(t))
    // "P. en General", "Pub. Gral."
    .map((t) => (t === "p" || t === "pub" ? "publico" : t));
  if (palabras.length === 0) return false;
  return palabras.every((t) => PALABRAS_GENERICAS.has(t)) && palabras.some((t) => NUCLEO_GENERICO.has(t));
}

/** Abreviaturas comunes de nombres y apellidos en notas escritas a mano. */
const ABREVIATURAS: Record<string, string> = {
  ma: "maria",
  fco: "francisco",
  gpe: "guadalupe",
  jse: "jose",
  mtz: "martinez",
  mtnez: "martinez",
  mtez: "martinez",
  martz: "martinez",
  hdz: "hernandez",
  hdez: "hernandez",
  hdes: "hernandez",
  hndz: "hernandez",
  glez: "gonzalez",
  gzlez: "gonzalez",
  gzz: "gonzalez",
  rdz: "rodriguez",
  rguez: "rodriguez",
  rdgz: "rodriguez",
  fdez: "fernandez",
  fdz: "fernandez",
  gtz: "gutierrez",
  gtrrez: "gutierrez",
  rmz: "ramirez",
  rmrz: "ramirez",
  schz: "sanchez",
  sanchz: "sanchez",
  dgz: "dominguez",
  dguez: "dominguez",
  jmz: "jimenez",
  jmnz: "jimenez",
  lpz: "lopez",
  prz: "perez",
};

/**
 * Partículas que no distinguen a nadie ("de la Cruz", "Vda. de"), y
 * "Aviva", que algunas tiendas le agregan al nombre del cliente para marcar
 * la venta a crédito ("RUFINA FUENTES ALAVEZ AVIVA").
 */
const PARTICULAS = new Set(["de", "del", "la", "las", "los", "y", "vda", "viuda", "aviva"]);

function palabrasDeNombre(nombre: string): string[] {
  return normalizar(nombre)
    .split(" ")
    // Lo que viene pegado al nombre y no es nombre: el teléfono, el número
    // de cliente ("NUM:25634") o el RFC genérico (XAXX-010101-000).
    .filter((t) => !/\d/.test(t) && t !== "num" && t !== "xaxx" && t !== "xexx")
    .filter((t) => t.length >= 2 && !PARTICULAS.has(t))
    .map((t) => ABREVIATURAS[t] ?? t);
}

/** Distancia de edición, solo para palabras cortas como nombres. */
function distancia(a: string, b: string): number {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = fila[0];
    fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const arriba = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = arriba;
    }
  }
  return fila[b.length];
}

/**
 * Dos palabras de nombre son la misma: iguales, una con una o dos letras
 * de más al final (Marco/Marcos, Lopez/Lopes), o con una letra cambiada en
 * palabras de 5 letras o más (un error de dedo o de lectura).
 */
function mismaPalabra(a: string, b: string): boolean {
  if (a === b) return true;
  const [corta, larga] = a.length <= b.length ? [a, b] : [b, a];
  if (corta.length >= 4 && larga.startsWith(corta) && larga.length - corta.length <= 2) return true;
  return corta.length >= 5 && distancia(a, b) <= 1;
}

/**
 * El nombre que leyó Claude es el del cliente del deal.
 *
 * Los documentos casi nunca traen el nombre completo: es común el primer
 * nombre con un apellido ("MARCO LOPEZ" para Marcos López Apolonio),
 * abreviaturas ("Mtnez Hdez") o un error de dedo. Por eso basta con que
 * coincidan dos palabras (o todas, si el deal trae solo una), y que la
 * mayor parte de lo escrito sea del cliente: dos personas que comparten
 * nombre y un apellido no deberían colarse con un tercer nombre distinto.
 */
export function nombreCoincide(leido: string, cliente: string): boolean {
  const delCliente = palabrasDeNombre(cliente);
  if (delCliente.length === 0) return true;
  const libres = palabrasDeNombre(leido);
  const total = libres.length;
  if (total === 0) return false;
  let coinciden = 0;
  for (const palabra of delCliente) {
    const i = libres.findIndex((l) => mismaPalabra(l, palabra));
    if (i >= 0) {
      coinciden += 1;
      libres.splice(i, 1);
    }
  }
  return coinciden >= Math.min(2, delCliente.length) && coinciden / total >= 0.5;
}

/**
 * Los montos se comparan al peso: las tiendas suelen capturar el total
 * redondeado (15,301 por 15,301.81), y un error de lectura de centavos no
 * vale una revisión.
 */
const igualMonto = (a: number, b: number) => Math.abs(a - b) < 1;

const PESOS = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

/**
 * Hasta qué parte del total puede capturar la tienda de menos: es común
 * capturar el total redondeado a la baja, o el monto del crédito cuando el
 * cliente pone la diferencia (15,000 por un total de 15,002.01). Capturar
 * de menos no le cuesta nada a Aviva; capturar de más sí, y eso se revisa.
 */
const TOLERANCIA_A_LA_BAJA = 0.01;

/** El monto que capturó la tienda corresponde al total del documento. */
export function montoCuadra(capturado: number, total: number): boolean {
  const deMenos = total - capturado;
  return igualMonto(capturado, total) || (deMenos > 0 && deMenos <= total * TOLERANCIA_A_LA_BAJA);
}

/**
 * Señales que son solo cuentas ("las partidas suman X y el total es Y", "el
 * subtotal no coincide con la suma", "el IVA corresponde a otro subtotal"):
 * las revisa `partidasCuadran` con las cifras, con su tolerancia. El modelo
 * a veces las reporta como alteración de todos modos, y una diferencia de
 * un peso o de centavos no debe mandar un documento a revisión. Si la señal
 * habla de algo visible en el papel (otra tipografía, una cifra sobrescrita,
 * un parche), no es solo una cuenta y se queda.
 */
function esSoloCuentas(senal: string): boolean {
  const t = normalizar(senal);
  return (
    /\b(suma|sumas|suman|sumando|partidas|importes|subtotal|iva|impuestos?)\b/.test(t) &&
    /\b(centavos?|redondeo|coincide|coinciden|corresponde|difiere\w*|diferencia|suman|resulta)\b/.test(t) &&
    !/\b(tipografia\w*|fuentes?|alinea\w*|recort\w*|parche\w*|editad\w*|edicion|sobrepuest\w*|sobrescrit\w*|encimad\w*|borrad\w*|tachad\w*|raspad\w*|corrector|instruccion\w*|captura|pantalla|plantilla|montaje)\b/.test(t)
  );
}

/**
 * Cuánto puede el total pasarse de lo que suman las partidas antes de ir a
 * revisión: 5%. Las diferencias chicas son redondeo de precios con IVA, un
 * flete o maniobra sin desglosar, o un dígito mal leído, y revisarlas solo
 * frena a las tiendas. Quien altera un total para financiar de más lo cambia
 * mucho más que eso (7,970 → 8,970 es 12%).
 */
const TOLERANCIA_PARTIDAS = 0.05;

/**
 * El total (o el subtotal, si el IVA va aparte) no está inflado sobre la
 * suma de las partidas. Solo se revisa hacia arriba: si las partidas suman
 * más que el total (un descuento sin desglosar), a Aviva no le cuesta nada.
 */
function partidasCuadran(
  a: Pick<AnalisisDocumento, "sumaPartidas" | "subtotal" | "montoTotal" | "montoEnLetra" | "totalesTickets">,
): {
  ok: boolean;
  detalle: string;
} {
  // Con varios tickets en un archivo no hay una sola lista de partidas.
  if (a.totalesTickets.length > 1) return { ok: true, detalle: "" };
  const total = a.montoTotal ?? a.montoEnLetra;
  const [contra, nombre] = a.subtotal != null ? [a.subtotal, "el subtotal"] : [total, "el total del documento"];
  if (a.sumaPartidas == null || contra == null) return { ok: true, detalle: "" };
  const deMas = contra - a.sumaPartidas;
  if (deMas <= Math.max(1.01, a.sumaPartidas * TOLERANCIA_PARTIDAS)) return { ok: true, detalle: "" };
  return {
    ok: false,
    detalle: `Las partidas suman ${PESOS.format(a.sumaPartidas)}, pero ${nombre} es ${PESOS.format(contra)} (${Math.round((deMas / a.sumaPartidas) * 100)}% más).`,
  };
}

/** La suma de los totales cuando el archivo trae varios tickets de la misma compra. */
function sumaTickets(a: Pick<AnalisisDocumento, "totalesTickets">): number | null {
  if (a.totalesTickets.length < 2) return null;
  return Math.round(a.totalesTickets.reduce((s, n) => s + n, 0) * 100) / 100;
}

const DIA_MS = 86_400_000;

function diasEntre(a: string, b: string): number | null {
  const ta = Date.parse(`${a.slice(0, 10)}T12:00:00Z`);
  const tb = Date.parse(`${b.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(ta) || Number.isNaN(tb) ? null : Math.round((ta - tb) / DIA_MS);
}

function fechaLegible(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/**
 * La fecha de entrega que capturó la tienda contra lo que muestra el
 * comprobante. Casi ninguna nota trae impresa la fecha de entrega: trae la
 * de la venta o el pedido, y la entrega va a mano junto a la firma (o no
 * va). Por eso:
 *
 * 1. Si el documento dice cuándo se entregó (`fechaEntrega`), tiene que
 *    coincidir, con un día de margen por la lectura de lo escrito a mano.
 * 2. Si no, basta con que alguna fecha del documento coincida, o con que
 *    la capturada sea posterior a la del documento (la entrega viene
 *    después de la venta) y no esté en el futuro.
 * 3. Lo que no cuadra: una entrega anterior a la venta, en el futuro, o un
 *    documento sin ninguna fecha.
 *
 * Una `fechaEntrega` de más de un mes antes que las demás fechas del
 * documento no se toma en cuenta: no se entrega material meses antes de
 * venderlo. Es un sello mal leído ("22/DIC/26" leído como 22/01/2026) o un
 * fechador sin cambiar de año, y se sigue con el paso 2.
 */
/** Días antes de las demás fechas del documento a partir de los cuales una fecha de entrega es imposible. */
const DIAS_SELLO_IMPOSIBLE = 31;

export function revisarFechaEntrega(
  a: Pick<AnalisisDocumento, "fechas" | "fechaEntrega">,
  declarada: string,
  hoy: string,
): { ok: true; detalle: string } | { ok: false; detalle: string } {
  const cerca = (f: string) => {
    const d = diasEntre(f, declarada);
    return d !== null && Math.abs(d) <= 1;
  };
  const otras = a.fechas.filter((f) => f.slice(0, 10) !== a.fechaEntrega?.slice(0, 10) && diasEntre(f, hoy) !== null);
  const antesDeTodo =
    a.fechaEntrega != null &&
    otras.length > 0 &&
    otras.every((f) => {
      const d = diasEntre(f, a.fechaEntrega!);
      return d !== null && d > DIAS_SELLO_IMPOSIBLE;
    });
  if (antesDeTodo) {
    a = { fechas: otras, fechaEntrega: null };
  }
  if (a.fechaEntrega) {
    return cerca(a.fechaEntrega)
      ? { ok: true, detalle: "La fecha de entrega coincide con la del documento." }
      : {
          ok: false,
          detalle: `El documento indica que se entregó el ${fechaLegible(a.fechaEntrega)}, pero se capturó el ${fechaLegible(declarada)}.`,
        };
  }
  const futuro = diasEntre(declarada, hoy);
  if (futuro !== null && futuro > 1) {
    return { ok: false, detalle: `La fecha de entrega capturada (${fechaLegible(declarada)}) está en el futuro.` };
  }
  if (a.fechas.some(cerca)) {
    return { ok: true, detalle: "La fecha de entrega aparece en el documento." };
  }
  const validas = a.fechas.filter((f) => diasEntre(f, hoy) !== null).sort();
  if (validas.length === 0) {
    return { ok: false, detalle: "El documento no muestra ninguna fecha para confirmar la entrega." };
  }
  const primera = validas[0];
  const despues = diasEntre(declarada, primera);
  return despues !== null && despues >= 0
    ? {
        ok: true,
        detalle: `El documento no trae la fecha de entrega; la capturada es posterior a la del documento (${fechaLegible(primera)}).`,
      }
    : {
        ok: false,
        detalle: `La fecha de entrega capturada (${fechaLegible(declarada)}) es anterior a la fecha del documento (${fechaLegible(primera)}).`,
      };
}

export interface ContextoValidacion {
  tipo: DocumentoTipo;
  analisis: AnalisisDocumento;
  /** Nombre del cliente según el deal. */
  cliente: string | null;
  /** Cotización: monto total que capturó la tienda. */
  montoDeclarado?: number | null;
  /** Crédito aprobado del deal: la tienda puede capturarlo como total cuando el cliente pone la diferencia. */
  montoAprobado?: number | null;
  /** Comprobante: fecha de entrega que capturó la tienda (YYYY-MM-DD). */
  fechaDeclarada?: string | null;
  /** El mismo archivo ya se había subido a otra solicitud. */
  duplicadoEn?: string | null;
  /** Hoy (YYYY-MM-DD), para no aceptar una entrega en el futuro. Por defecto, la fecha actual. */
  hoy?: string;
}

export function validarAnalisis(ctx: ContextoValidacion): {
  estado: EstadoOcr;
  reglas: ResultadoRegla[];
} {
  const { tipo, analisis: a } = ctx;
  const reglas: ResultadoRegla[] = [];
  const add = (
    id: string,
    ok: boolean,
    severidad: Severidad,
    si: string,
    no: string,
  ) => reglas.push({ id, ok, severidad, detalle: ok ? si : no });

  add(
    "duplicado",
    !ctx.duplicadoEn,
    "revision",
    "El archivo no se había usado antes.",
    `Este mismo archivo ya se subió en otra solicitud (${ctx.duplicadoEn}).`,
  );

  add(
    "legible",
    a.legible,
    "rechazo",
    "El documento es legible.",
    "No pudimos leer el documento. Sube una foto más nítida y completa, o el PDF original.",
  );

  // Con un documento ilegible el resto no dice nada: ya se rechazó por eso.
  if (a.legible) {
    add(
      "tipo",
      TIPOS_ACEPTADOS[tipo].includes(a.tipoDetectado) ||
        (TIPOS_CON_ENTREGA[tipo].includes(a.tipoDetectado) && a.evidenciaEntrega === true),
      "rechazo",
      "El tipo de documento corresponde.",
      tipo === "cotizacion"
        ? "El archivo no parece una cotización, factura o nota de venta."
        : "El archivo no parece un comprobante de entrega o nota de remisión.",
    );

    if (tipo === "cotizacion" && ctx.montoDeclarado != null && ctx.montoDeclarado > 0) {
      const m = ctx.montoDeclarado;
      const tickets = sumaTickets(a);
      const leido = tickets ?? a.montoTotal ?? a.montoEnLetra;
      // La tienda capturó el crédito aprobado y el documento es por más: el
      // cliente pone la diferencia. Aviva financia lo aprobado, no de más.
      const esElCredito =
        ctx.montoAprobado != null && ctx.montoAprobado > 0 && igualMonto(m, ctx.montoAprobado) && leido != null && leido >= m;
      const hay =
        esElCredito ||
        (a.montoTotal != null && montoCuadra(m, a.montoTotal)) ||
        (a.montoEnLetra != null && montoCuadra(m, a.montoEnLetra)) ||
        (tickets != null && montoCuadra(m, tickets)) ||
        a.montos.some((n) => igualMonto(n, m));
      add(
        "monto",
        hay,
        "revision",
        "El monto capturado aparece en el documento.",
        leido != null
          ? `El monto total capturado (${PESOS.format(m)}) no coincide con el del documento (${PESOS.format(leido)}).`
          : `No se encontró en el documento el monto total capturado (${PESOS.format(m)}).`,
      );
    }

    if (tipo === "comprobante") {
      add(
        "firma",
        a.tieneFirma !== false,
        "revision",
        "El comprobante tiene firma.",
        "No se ve la firma del cliente en el comprobante.",
      );
      const pendientes = a.pendientesEntrega.filter((p) => p.trim());
      add(
        "pendiente",
        pendientes.length === 0,
        "revision",
        "No hay material pendiente de entregar.",
        `El documento indica material pendiente de entregar: ${pendientes.map((p) => `“${p}”`).join(", ")}.`,
      );
      if (ctx.fechaDeclarada) {
        const f = revisarFechaEntrega(
          a,
          ctx.fechaDeclarada,
          ctx.hoy ?? new Date().toISOString().slice(0, 10),
        );
        reglas.push({ id: "fecha", ok: f.ok, severidad: "revision", detalle: f.detalle });
      }
    }

    if (ctx.cliente) {
      // Una cotización sin nombre es normal: muchos puntos de venta la
      // imprimen sin cliente, y la hace la propia tienda, así que el nombre
      // ahí no prueba gran cosa. Lo que sí se revisa es que no traiga el de
      // otra persona. El comprobante sí debe traerlo: es lo que firma el
      // cliente al recibir.
      //
      // "Público en general", "Mostrador" y parecidos cuentan como sin
      // nombre: no son otra persona. En el comprobante también vale el
      // nombre de quien recibió, si lo escribió junto a su firma.
      //
      // Si el punto de venta no imprime el nombre del cliente, el
      // comprobante (que suele ser la misma nota sellada) tampoco lo trae:
      // ahí basta con que esté firmado de recibido. Lo que sí se revisa es
      // que no sea a nombre de otra persona ni lo haya recibido otra.
      const util = (n: string | null | undefined) => (n && n.trim() && !esNombreGenerico(n) ? n : null);
      const nombre = util(a.nombreCliente);
      const recibe = tipo === "comprobante" ? util(a.nombreRecibe) : null;
      const generico = a.nombreCliente && esNombreGenerico(a.nombreCliente) ? a.nombreCliente : null;
      const sinNombre = generico ? `no trae nombre de cliente (dice “${generico}”)` : "no trae nombre de cliente";
      if (tipo === "comprobante" && !nombre && !recibe && a.tieneFirma === true) {
        add("cliente", true, "revision", `El comprobante ${sinNombre}; está firmado de recibido.`, "");
      } else if (tipo === "cotizacion" && !nombre) {
        add(
          "cliente",
          true,
          "revision",
          `La cotización ${sinNombre}.`,
          "",
        );
      } else {
        const coincide =
          (nombre != null && nombreCoincide(nombre, ctx.cliente)) ||
          (recibe != null && nombreCoincide(recibe, ctx.cliente));
        add(
          "cliente",
          coincide,
          "revision",
          "El nombre del cliente aparece en el documento.",
          nombre
            ? `El documento es a nombre de otra persona (${nombre}).`
            : generico
              ? `El comprobante no trae el nombre del cliente (dice “${generico}”)${recibe ? ` y lo recibió ${recibe}` : ""}.`
              : recibe
                ? `El comprobante no trae el nombre del cliente y lo recibió otra persona (${recibe}).`
                : "El nombre del cliente no aparece en el documento.",
        );
      }
    }

    const senales = a.senalesAlteracion.filter((s) => !esSoloCuentas(s));
    const suma = partidasCuadran(a);
    if (!suma.ok) senales.push(suma.detalle);
    add(
      "alteracion",
      senales.length === 0,
      "revision",
      "Sin señales de alteración.",
      `Posibles señales de alteración: ${senales.join("; ")}`,
    );
  }

  const estado: EstadoOcr = reglas.some((r) => !r.ok && r.severidad === "rechazo")
    ? "rechazado"
    : reglas.some((r) => !r.ok)
      ? "revisar"
      : "aprobado";

  return { estado, reglas };
}
