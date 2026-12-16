import type { TipoPersona } from "../catalogo/types";
import { personasDe, type Respuestas } from "../catalogo/requirements";
import { fechaCorta, fechaLarga, mexicoDateIso } from "../lib/mexicoTime";
import { compactUpper, listaEnEspanol, soloDigitos, text } from "../lib/text";
import { bancoDeClabe } from "../reglas/banks";
import type { Extraccion } from "../ocr/schemas";
import { nombreConcesionario } from "../reglas/documentChecks";
import { nombresCoinciden } from "../reglas/names";
import type { Firmante } from "../expedientes/types";

/**
 * The agreement's variables: the Carátula (sections 1–9) and the signature blocks of the
 * agreement and of the Declaratoria. The ZapSign DOCX templates carry them as
 * {{NAME}} (see templates/README.md). Legal sees these values before sending and can
 * correct any of them (contrato.variables overrides).
 */
export const VARIABLES = [
  { id: "NOMBRE_CONCESIONARIO", etiqueta: "1. Nombre o denominación del Concesionario", obligatoria: true },
  { id: "REPRESENTANTES", etiqueta: "2. Representante o apoderado", obligatoria: true },
  {
    id: "DATOS_CONSTITUCION",
    etiqueta: "3. Datos de constitución (persona moral)",
    obligatoria: true,
    multilinea: true,
  },
  {
    id: "DATOS_PODER",
    etiqueta: "4. Datos del poder del representante",
    obligatoria: true,
    multilinea: true,
  },
  { id: "RFC", etiqueta: "5. RFC del Concesionario", obligatoria: true },
  {
    id: "DOMICILIO_CORREO",
    etiqueta: "6. Domicilio y correo electrónico (notificaciones)",
    obligatoria: true,
    multilinea: true,
  },
  {
    id: "ESTABLECIMIENTOS",
    etiqueta: "7. Establecimiento(s) Construrama y ubicación",
    obligatoria: true,
    multilinea: true,
  },
  { id: "CUENTA_DISPERSION", etiqueta: "8. Cuenta bancaria registrada para Dispersión", obligatoria: true },
  { id: "FECHA_ALTA", etiqueta: "9. Fecha de alta en el Programa", obligatoria: true },
  { id: "FIRMANTES", etiqueta: "Firma por el Concesionario (nombres)", obligatoria: true },
  { id: "CARACTER_PROPIO", etiqueta: 'Declaratoria: "X" si firma por su propio derecho', obligatoria: false },
  {
    id: "CARACTER_REPRESENTANTE",
    etiqueta: 'Declaratoria: "X" si firma como representante legal',
    obligatoria: false,
  },
  { id: "LUGAR_FIRMA", etiqueta: "Lugar de firma de la Declaratoria", obligatoria: true },
] as const;
export type VariableId = (typeof VARIABLES)[number]["id"];

export interface FuentesContrato {
  tipoPersona: TipoPersona;
  respuestas: Respuestas;
  numeroTienda: string | null;
  acta?: Extraccion<"acta_constitutiva"> | null;
  poder?: Extraccion<"poder"> | null;
  licencia?: Extraccion<"licencia_funcionamiento"> | null;
  lugarFirmaDefault: string;
  hoy?: string;
}

const conPunto = (s: string) => (s && !/[.]$/.test(s) ? `${s}.` : s);

function escritura(x: {
  numeroEscritura: string | null;
  fechaEscritura: string | null;
  notario: string | null;
  numeroNotaria: string | null;
  lugarNotaria: string | null;
}): string {
  if (!x.numeroEscritura) return "";
  const partes = [`Escritura Pública No. ${x.numeroEscritura}`];
  if (x.fechaEscritura) partes.push(`de fecha ${fechaLarga(x.fechaEscritura)}`);
  if (x.notario)
    partes.push(
      `otorgada ante la fe del ${x.notario}${x.numeroNotaria ? `, Notario Público No. ${x.numeroNotaria}` : ""}${x.lugarNotaria ? ` de ${x.lugarNotaria}` : ""}`,
    );
  return partes.join(", ");
}

function inscripcion(i: Extraccion<"acta_constitutiva">["inscripcionRegistro"]): string {
  if (!i || (!i.folioMercantil && !i.datosAdicionales)) return "";
  const partes = [
    `Inscrita en el Registro Público${i.lugar ? ` de ${i.lugar.replace(/^Registro Público( de)?\s*/i, "")}` : ""}`,
  ];
  if (i.folioMercantil) partes.push(`bajo el folio mercantil ${i.folioMercantil}`);
  else if (i.datosAdicionales) partes.push(`bajo ${i.datosAdicionales}`);
  if (i.fechaInscripcion) partes.push(`el ${fechaLarga(i.fechaInscripcion)}`);
  return partes.join(" ");
}

function facultades(f: Extraccion<"poder">["facultades"]): string {
  const xs = [
    f.pleitosCobranzas && "pleitos y cobranzas",
    f.actosAdministracion && "actos de administración",
    f.actosDominio && "actos de dominio",
    f.titulosCredito && "suscribir títulos de crédito",
  ].filter(Boolean) as string[];
  return listaEnEspanol(xs);
}

/** Who signs for the store: its representatives, or the person themself. */
export function firmantesConcesionario(tipo: TipoPersona, r: Respuestas): Firmante[] {
  const conRepresentante = tipo === "PM" || r.tiene_representante === true;
  if (conRepresentante) {
    return personasDe(r, "representantes")
      .filter((p) => text(p.nombre) && text(p.email))
      .map((p) => ({
        nombre: text(p.nombre).trim(),
        email: text(p.email).trim().toLowerCase(),
        telefono: soloDigitos(p.telefono),
        cargo: text(p.cargo),
        rol: "concesionario" as const,
      }));
  }
  const nombre = text(r.nombre_titular).trim();
  const email = text(r.email).trim().toLowerCase();
  return nombre && email
    ? [{ nombre, email, telefono: soloDigitos(r.telefono), cargo: "Titular", rol: "concesionario" }]
    : [];
}

export function calcularVariables(f: FuentesContrato): Record<VariableId, string> {
  const r = f.respuestas;
  const esPM = f.tipoPersona === "PM";
  const conRep = esPM || r.tiene_representante === true;
  const firmantes = firmantesConcesionario(f.tipoPersona, r);
  const nombres = listaEnEspanol(firmantes.map((x) => x.nombre));

  // Si lo que se subió como acta es una asamblea, su escritura no es la de constitución:
  // el apartado se deja vacío para que Legal lo capture (es obligatorio antes de enviar).
  const esAsamblea = f.acta?.tipoDetectado === "acta_asamblea";
  let constitucion = "No aplica (persona física).";
  if (esPM) {
    const a = f.acta;
    constitucion =
      a && !esAsamblea
        ? [escritura(a), inscripcion(a.inscripcionRegistro)].filter(Boolean).map(conPunto).join(" ")
        : "";
  }

  let poder = "No aplica: el Concesionario comparece por su propio derecho.";
  if (conRep) {
    if (f.poder?.numeroEscritura) {
      const fac = facultades(f.poder.facultades);
      const apod = listaEnEspanol(f.poder.apoderados.map((a) => a.nombre));
      poder = conPunto(
        `${escritura(f.poder)}${apod ? `, en la que se otorgan a ${apod}` : ""}${fac ? ` facultades para ${fac}` : " facultades"}`,
      );
    } else if (
      esPM &&
      firmantes.length > 0 &&
      firmantes.every((x) => f.acta?.apoderados.some((a) => nombresCoinciden(a.nombre, x.nombre)))
    ) {
      poder =
        esAsamblea && f.acta
          ? conPunto(`Las facultades del representante constan en la ${escritura(f.acta)}, que protocoliza un acta de asamblea`)
          : "Las facultades del representante constan en la escritura constitutiva señalada en el Apartado 3.";
    } else {
      poder = "";
    }
  }

  const domicilio = [
    text(r.domicilio_fiscal),
    text(r.municipio),
    text(r.estado),
    r.codigo_postal ? `C.P. ${text(r.codigo_postal)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const lic = f.licencia?.numero
    ? ` Cuenta con Licencia de Funcionamiento ${f.licencia.numero}${f.licencia.fechaEmision ? ` del ${fechaLarga(f.licencia.fechaEmision)}` : ""}.`
    : "";
  const clabe = soloDigitos(r.clabe);
  const banco = text(r.banco) || bancoDeClabe(clabe).nombre || "";
  const lugar = [text(r.municipio), text(r.estado)].filter(Boolean).join(", ");

  return {
    NOMBRE_CONCESIONARIO: nombreConcesionario(f.tipoPersona, r).trim(),
    REPRESENTANTES: conRep ? nombres : "No aplica (comparece por su propio derecho).",
    DATOS_CONSTITUCION: constitucion,
    DATOS_PODER: poder,
    RFC: compactUpper(r.rfc),
    DOMICILIO_CORREO: `${conPunto(domicilio)} ${text(r.email).trim()}`.trim(),
    ESTABLECIMIENTOS: `${conPunto(`Construrama "${text(r.tienda_nombre).trim()}", ${text(r.tienda_direccion).trim()}`)}${lic}`,
    CUENTA_DISPERSION: [
      banco,
      clabe ? `CLABE ${clabe}` : "",
      `a nombre de ${nombreConcesionario(f.tipoPersona, r).trim()}`,
    ]
      .filter(Boolean)
      .join(" "),
    FECHA_ALTA: fechaCorta(f.hoy ?? mexicoDateIso()),
    FIRMANTES: nombres,
    CARACTER_PROPIO: conRep ? " " : "X",
    CARACTER_REPRESENTANTE: conRep ? "X" : " ",
    LUGAR_FIRMA: lugar || f.lugarFirmaDefault,
  };
}

/** Computed values with Legal's corrections on top; reports the required ones still empty. */
export function variablesFinales(
  calculadas: Record<VariableId, string>,
  overrides: Record<string, string> | undefined,
) {
  const finales = { ...calculadas } as Record<VariableId, string>;
  for (const v of VARIABLES) {
    const o = overrides?.[v.id];
    if (typeof o === "string" && o.trim()) finales[v.id] = o.trim();
  }
  const faltantes = VARIABLES.filter((v) => v.obligatoria && !finales[v.id]?.trim()).map((v) => v.etiqueta);
  return { finales, faltantes };
}
