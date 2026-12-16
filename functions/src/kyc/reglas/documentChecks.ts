import type { DocumentoDef, TipoPersona } from "../catalogo/types";
import type { Respuestas } from "../catalogo/requirements";
import { mexicoDateIso, fechaCorta } from "../lib/mexicoTime";
import { compactUpper, soloDigitos, text } from "../lib/text";
import {
  NOMBRE_TIPO_DETECTADO,
  TIPOS_ESPERADOS,
  type Extraccion,
  type ExtraccionCualquiera,
} from "../ocr/schemas";
import { antiguedad, DIAS_POR_VENCER, finDeVigencia, sumarDias, venceEl } from "./dates";
import { bancoCoincide } from "./banks";
import { actividadesDe, esDeConstruccion } from "./giro";
import { comparables, nombresCoinciden } from "./names";
import { aviso, error, info, ok, type Check } from "./types";

export interface ContextoDocumento {
  tipoPersona: TipoPersona;
  respuestas: Respuestas;
  /** The person this upload belongs to (one ID per representative…). */
  personaNombre?: string;
  hoy?: string;
}

/** Who the store is: the company for a persona moral, the person otherwise. */
export function nombreConcesionario(tipo: TipoPersona, r: Respuestas): string {
  return tipo === "PM" ? text(r.razon_social) : text(r.nombre_titular);
}

/**
 * The rules for one uploaded document, from what the OCR read and what the store
 * captured. Messages for the store say what to do, in plain words; the ones for Legal
 * say what to look at.
 */
export function evaluarDocumento(
  def: DocumentoDef,
  ex: ExtraccionCualquiera,
  ctx: ContextoDocumento,
): Check[] {
  const hoy = ctx.hoy ?? mexicoDateIso();
  const checks: Check[] = [];

  if (!ex.legible) {
    return [
      error(
        "legible",
        "No se puede leer el documento. Vuelve a subirlo: una foto con buena luz, sin reflejos y sin recortes, o el PDF original.",
      ),
    ];
  }
  const esperados = TIPOS_ESPERADOS[def.ocr];
  if (!esperados.includes(ex.tipoDetectado)) {
    checks.push(
      error(
        "tipo_documento",
        `Parece que subiste ${NOMBRE_TIPO_DETECTADO[ex.tipoDetectado]}, pero aquí va: ${def.nombre}.`,
      ),
    );
    return checks;
  }
  if (ex.senalesAlteracion.length) {
    checks.push(aviso("alteracion", `Posibles señales de alteración: ${ex.senalesAlteracion.join("; ")}`));
  }

  const r = ctx.respuestas;
  const titular = nombreConcesionario(ctx.tipoPersona, r);
  const rfcCapturado = compactUpper(r.rfc);
  const empresa = ctx.tipoPersona === "PM";

  /** Un escaneo incompleto: el concesionario lo puede volver a subir completo. */
  const revisarPaginas = (faltan: string[] | undefined, etiqueta: string) => {
    if (faltan?.length)
      checks.push(
        aviso(
          "paginas_faltantes",
          `Parece que faltan páginas ${etiqueta} (${faltan.join(", ")}). Sube el documento completo, con todas sus páginas.`,
          true,
        ),
      );
  };
  const revisarVigenciaMeses = (fecha: unknown, etiqueta: string) => {
    if (!def.vigenciaMeses) return;
    const a = antiguedad(fecha, def.vigenciaMeses, hoy);
    if (a.estado === "sin_fecha")
      checks.push(
        aviso(
          "fecha_ilegible",
          `No se pudo leer la fecha de ${etiqueta}; Legal revisará que tenga menos de ${def.vigenciaMeses} meses.`,
        ),
      );
    else if (a.estado === "vencido")
      checks.push(
        error(
          "antiguedad",
          `${capital(etiqueta)} es del ${fechaCorta(a.fecha)}. Debe ser del ${fechaCorta(a.corte)} o más reciente: descarga o pide uno nuevo.`,
        ),
      );
    else if (a.estado === "futura")
      checks.push(
        aviso("fecha_futura", `La fecha de ${etiqueta} (${fechaCorta(a.fecha)}) es posterior a hoy.`),
      );
    else {
      checks.push(ok("antiguedad", `Fecha de ${etiqueta}: ${fechaCorta(a.fecha)} (vigente).`, true));
      // Still valid, but it will lapse while the expediente is reviewed and signed.
      const vence = venceEl(a.fecha!, def.vigenciaMeses);
      if (vence <= sumarDias(hoy, DIAS_POR_VENCER))
        checks.push(
          aviso(
            "por_vencer",
            `${capital(etiqueta)} vence el ${fechaCorta(vence)}. Si el convenio no se firma antes de esa fecha, tendrás que subir una versión más reciente; si ya puedes, súbela de una vez.`,
            true,
          ),
        );
    }
  };

  const revisarRfc = (rfcLeido: string | null, etiqueta: string) => {
    const leido = compactUpper(rfcLeido);
    if (!leido) checks.push(aviso("rfc_ilegible", `No se pudo leer el RFC de ${etiqueta}.`));
    else if (rfcCapturado && leido !== rfcCapturado)
      checks.push(
        error(
          "rfc_coincide",
          `El RFC de ${etiqueta} (${leido}) no coincide con el que capturaste (${rfcCapturado}).`,
        ),
      );
    else if (rfcCapturado) checks.push(ok("rfc_coincide", `El RFC coincide (${leido}).`, true));
  };

  const revisarNombre = (
    leido: string | null,
    esperado: string,
    etiqueta: string,
    nivel: "error" | "aviso",
  ) => {
    if (!comparables(leido, esperado, empresa && etiqueta !== "la identificación")) return;
    if (nombresCoinciden(leido!, esperado, empresa && etiqueta !== "la identificación")) {
      checks.push(ok("nombre_coincide", `El nombre en ${etiqueta} coincide (${leido}).`));
    } else {
      const msg = `El nombre en ${etiqueta} ("${leido}") no coincide con "${esperado}".`;
      checks.push(nivel === "error" ? error("nombre_coincide", msg) : aviso("nombre_coincide", msg, true));
    }
  };

  switch (def.ocr) {
    case "identificacion": {
      const x = ex as Extraccion<"identificacion">;
      const fin = finDeVigencia(x.vigenciaHasta);
      if (!fin) checks.push(aviso("vigencia_ilegible", "No se pudo leer la vigencia de la identificación."));
      else if (fin < hoy)
        checks.push(
          error(
            "vigencia",
            `La identificación venció (vigencia ${x.vigenciaHasta}). Sube una identificación vigente.`,
          ),
        );
      else checks.push(ok("vigencia", `Identificación vigente hasta ${x.vigenciaHasta}.`, true));
      if (x.tipoDetectado === "ine" && x.lados === "frente")
        checks.push(
          error(
            "ine_reverso",
            "Falta el reverso de la INE. Sube los dos lados en un solo archivo (PDF) o en una sola foto.",
          ),
        );
      if (x.tipoDetectado === "ine" && x.lados === "reverso")
        checks.push(
          error(
            "ine_frente",
            "Falta el frente de la INE. Sube los dos lados en un solo archivo (PDF) o en una sola foto.",
          ),
        );
      const esperado = ctx.personaNombre ?? (def.id === "ine_titular" ? text(r.nombre_titular) : "");
      if (esperado) revisarNombre(x.nombreCompleto, esperado, "la identificación", "aviso");
      if (def.id === "ine_titular" && x.curp && r.curp && compactUpper(x.curp) !== compactUpper(r.curp)) {
        checks.push(
          aviso(
            "curp_coincide",
            `La CURP de la INE (${x.curp}) no coincide con la capturada (${compactUpper(r.curp)}).`,
            true,
          ),
        );
      }
      if (x.tipoDetectado === "otra_identificacion")
        checks.push(aviso("tipo_identificacion", "No es INE ni pasaporte: Legal revisará si se acepta."));
      break;
    }
    case "constancia_fiscal": {
      const x = ex as Extraccion<"constancia_fiscal">;
      revisarVigenciaMeses(x.fechaEmision, "la constancia");
      revisarRfc(x.rfc, "la constancia");
      if (titular) revisarNombre(x.nombreORazonSocial, titular, "la constancia", "aviso");
      if (x.estatusPadron && !/activo/i.test(x.estatusPadron))
        checks.push(error("estatus_padron", `El estatus en el padrón del SAT es "${x.estatusPadron}".`));
      const actividades = actividadesDe(x as unknown as Record<string, unknown>);
      if (!actividades.length)
        checks.push(aviso("giro", "No se pudieron leer las actividades económicas de la constancia; revisa el giro."));
      else if (!actividades.some((a) => esDeConstruccion(a.actividad)))
        checks.push(
          aviso(
            "giro",
            `Ninguna actividad registrada en el SAT es de venta de materiales para la construcción: ${actividades.map((a) => a.actividad).join("; ")}.`,
          ),
        );
      if (r.codigo_postal && x.codigoPostal && soloDigitos(x.codigoPostal) !== soloDigitos(r.codigo_postal)) {
        checks.push(
          aviso(
            "cp_coincide",
            `El código postal fiscal de la constancia (${x.codigoPostal}) no coincide con el capturado (${text(r.codigo_postal)}).`,
            true,
          ),
        );
      }
      break;
    }
    case "opinion_cumplimiento": {
      const x = ex as Extraccion<"opinion_cumplimiento">;
      if (x.sentido === "positiva" || x.sentido === "sin_obligaciones")
        checks.push(ok("opinion_positiva", "La opinión es positiva.", true));
      else if (x.sentido === "no_identificado")
        checks.push(aviso("opinion_sentido", "No se pudo leer el sentido de la opinión."));
      else
        checks.push(
          error(
            "opinion_positiva",
            x.sentido === "no_inscrito"
              ? "La opinión dice que el RFC no está inscrito en el SAT. Revisa que hayas entrado con el RFC correcto: necesitamos una opinión positiva."
              : "La opinión de cumplimiento salió negativa. El mismo PDF dice qué obligación está pendiente: regularízala en el SAT y descarga una opinión nueva (los pasos están en «Cómo descargar este documento»).",
          ),
        );
      revisarVigenciaMeses(x.fechaEmision, "la opinión");
      revisarRfc(x.rfc, "la opinión");
      break;
    }
    case "comprobante_domicilio": {
      const x = ex as Extraccion<"comprobante_domicilio">;
      revisarVigenciaMeses(x.fechaEmision, "el comprobante");
      if (r.codigo_postal && x.codigoPostal && soloDigitos(x.codigoPostal) !== soloDigitos(r.codigo_postal)) {
        checks.push(
          aviso(
            "cp_coincide",
            `El código postal del comprobante (${x.codigoPostal}) no coincide con el capturado (${text(r.codigo_postal)}).`,
            true,
          ),
        );
      }
      break;
    }
    case "comprobante_bancario": {
      const x = ex as Extraccion<"comprobante_bancario">;
      const clabe = soloDigitos(r.clabe);
      const leida = soloDigitos(x.clabe);
      if (!leida)
        checks.push(aviso("clabe_ilegible", "No se ve la CLABE en el comprobante; Legal la revisará.", true));
      else if (clabe && leida !== clabe)
        checks.push(
          error(
            "clabe_coincide",
            `La CLABE del comprobante (${leida}) no coincide con la que capturaste (${clabe}).`,
          ),
        );
      else if (clabe) checks.push(ok("clabe_coincide", "La CLABE coincide con la capturada.", true));
      if (titular && comparables(x.titular, titular, empresa)) {
        if (nombresCoinciden(x.titular!, titular, empresa))
          checks.push(ok("titular_cuenta", `La cuenta está a nombre de ${x.titular}.`, true));
        else
          checks.push(
            error(
              "titular_cuenta",
              `La cuenta está a nombre de "${x.titular}", pero debe estar a nombre de ${titular}, quien firma el convenio.`,
            ),
          );
      } else if (!x.titular) {
        checks.push(aviso("titular_ilegible", "No se ve el titular de la cuenta; Legal lo revisará."));
      }
      if (clabe && x.banco && !bancoCoincide(clabe.slice(0, 3), x.banco)) {
        checks.push(
          aviso("banco_coincide", `El banco del comprobante (${x.banco}) no corresponde a la CLABE.`),
        );
      }
      break;
    }
    case "acta_constitutiva": {
      const x = ex as Extraccion<"acta_constitutiva">;
      if (x.tipoDetectado === "acta_asamblea" && def.id === "acta_constitutiva")
        checks.push(
          aviso(
            "es_asamblea",
            "Esto es un acta de asamblea, no el acta constitutiva. Sube el acta constitutiva y, en el mismo PDF, las asambleas que la modificaron.",
            true,
          ),
        );
      if (titular) revisarNombre(x.razonSocial, titular, "el acta", "aviso");
      const faltan = [
        !x.numeroEscritura && "número de escritura",
        !x.fechaEscritura && "fecha",
        !x.notario && "notario",
        !x.numeroNotaria && "número de notaría",
      ].filter(Boolean);
      if (faltan.length)
        checks.push(
          aviso(
            "datos_escritura",
            `No se leyeron estos datos de la escritura: ${faltan.join(", ")}. Legal debe capturarlos para el convenio.`,
          ),
        );
      else
        checks.push(
          ok(
            "datos_escritura",
            `Escritura ${x.numeroEscritura} del ${fechaCorta(x.fechaEscritura)}, ${x.notario}, notaría ${x.numeroNotaria}.`,
          ),
        );
      if (!x.inscripcionRegistro?.folioMercantil && !x.inscripcionRegistro?.datosAdicionales) {
        checks.push(
          aviso(
            "inscripcion_rpp",
            "No se encontraron los datos de inscripción en el Registro Público. El acta debe estar inscrita.",
            true,
          ),
        );
      }
      if (x.objetoIncluyeMateriales === false)
        checks.push(
          aviso(
            "objeto_social",
            "El objeto social no menciona la venta de materiales para la construcción: revisa que la sociedad pueda celebrar el convenio.",
          ),
        );
      revisarPaginas(x.paginasFaltantes, "del acta");
      checks.push(
        ...revisarRepresentantesEnApoderados(
          x.apoderados.map((a) => a.nombre),
          r,
          "el acta",
          true,
        ),
      );
      break;
    }
    case "poder": {
      const x = ex as Extraccion<"poder">;
      revisarPaginas(x.paginasFaltantes, "del poder");
      checks.push(
        ...revisarRepresentantesEnApoderados(
          x.apoderados.map((a) => a.nombre),
          r,
          "el poder",
          false,
        ),
      );
      if (x.facultades.actosAdministracion === true || x.facultades.actosDominio === true) {
        checks.push(ok("facultades", "El poder incluye actos de administración o de dominio."));
      } else {
        checks.push(
          aviso(
            "facultades",
            "No se identificaron facultades de administración en el poder. Legal debe confirmar que alcanzan para firmar el convenio.",
          ),
        );
      }
      if (x.ejercicio === "mancomunado")
        checks.push(
          info("mancomunado", "El poder es mancomunado: deben firmar juntos todos los apoderados."),
        );
      if (x.limitaciones) checks.push(aviso("limitaciones", `Limitaciones del poder: ${x.limitaciones}`));
      break;
    }
    case "estructura_accionaria":
    case "declaracion_propietarios": {
      const socios =
        def.ocr === "estructura_accionaria"
          ? (ex as Extraccion<"estructura_accionaria">).socios
          : (ex as Extraccion<"declaracion_propietarios">).propietarios;
      const capturados = Array.isArray(r.propietarios_reales)
        ? (r.propietarios_reales as Array<{ nombre?: string; porcentaje?: number }>)
        : [];
      for (const c of capturados.filter((p) => Number(p.porcentaje) >= 25)) {
        if (c.nombre && !socios.some((s) => nombresCoinciden(s.nombre, c.nombre!))) {
          checks.push(
            aviso("socio_no_encontrado", `${c.nombre} (${c.porcentaje} %) no aparece en el documento.`),
          );
        }
      }
      if (
        def.ocr === "declaracion_propietarios" &&
        (ex as Extraccion<"declaracion_propietarios">).tieneFirma === false
      ) {
        checks.push(error("firma", "La declaración no está firmada. Debe firmarla el representante legal."));
      }
      break;
    }
    case "organigrama": {
      const x = ex as Extraccion<"organigrama">;
      if (x.nivelesDebajoDirector !== null && x.nivelesDebajoDirector < 3) {
        checks.push(
          aviso(
            "niveles",
            `El organigrama muestra ${x.nivelesDebajoDirector} nivel(es) debajo del Director General; se piden al menos 3.`,
            true,
          ),
        );
      }
      break;
    }
    case "licencia_funcionamiento": {
      const x = ex as Extraccion<"licencia_funcionamiento">;
      if (x.vigenciaHasta && x.vigenciaHasta < hoy)
        checks.push(aviso("vigencia", `La licencia venció el ${fechaCorta(x.vigenciaHasta)}.`, true));
      break;
    }
    case "generico": {
      const x = ex as Extraccion<"generico">;
      if (def.vigenciaMeses) revisarVigenciaMeses(x.fechas[x.fechas.length - 1] ?? null, "el documento");
      break;
    }
  }
  return checks;
}

function revisarRepresentantesEnApoderados(
  apoderados: string[],
  r: Respuestas,
  etiqueta: string,
  opcional: boolean,
): Check[] {
  const reps = Array.isArray(r.representantes) ? (r.representantes as Array<{ nombre?: string }>) : [];
  const out: Check[] = [];
  for (const rep of reps) {
    if (!rep.nombre) continue;
    if (apoderados.some((a) => nombresCoinciden(a, rep.nombre!)))
      out.push(ok("apoderado", `${rep.nombre} aparece con poderes en ${etiqueta}.`));
    else if (!opcional)
      out.push(aviso("apoderado", `${rep.nombre} no aparece como apoderado en ${etiqueta}.`));
    else if (apoderados.length)
      out.push(
        info(
          "apoderado",
          `${rep.nombre} no aparece con poderes en ${etiqueta}; sus facultades deben venir en un poder aparte.`,
        ),
      );
  }
  return out;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
