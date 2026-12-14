import type { Catalogo, TipoPersona } from "../catalogo/types";
import { personasDe, preguntasFaltantes, slotsAplicables, type Respuestas } from "../catalogo/requirements";
import { compactUpper, soloDigitos, text } from "../lib/text";
import type { DocumentoSubido } from "../expedientes/types";
import { bancoCoincide, bancoDeClabe } from "./banks";
import { isValidClabe, isValidCurp, isValidRfc } from "./idChecks";
import { aviso, error, info, ok, type Check, type Semaforo } from "./types";

/**
 * Rules on the expediente as a whole: captured identifiers, beneficial owners and
 * completeness. Document rules (documentChecks.ts) run per upload.
 */
export function evaluarRespuestas(tipo: TipoPersona, r: Respuestas): Check[] {
  const checks: Check[] = [];
  const rfc = compactUpper(r.rfc);
  if (rfc) {
    const esperado = tipo === "PM" ? "PM" : "PF";
    if (!isValidRfc(rfc, esperado)) {
      checks.push(
        error(
          "rfc_valido",
          `El RFC ${rfc} no es válido para ${tipo === "PM" ? "persona moral (12 caracteres)" : "persona física (13 caracteres)"}.`,
        ),
      );
    } else checks.push(ok("rfc_valido", `RFC con formato válido (${rfc}).`));
  }
  const curp = compactUpper(r.curp);
  if (tipo !== "PM" && curp) {
    if (!isValidCurp(curp))
      checks.push(error("curp_valida", `La CURP ${curp} no es válida: revisa que esté bien escrita.`));
    else checks.push(ok("curp_valida", "CURP con formato y dígito verificador válidos."));
    if (rfc.length === 13 && curp.slice(0, 10) !== rfc.slice(0, 10)) {
      checks.push(aviso("rfc_curp", "Los primeros 10 caracteres del RFC y de la CURP no coinciden.", true));
    }
  }
  const clabe = soloDigitos(r.clabe);
  if (clabe) {
    if (!isValidClabe(clabe))
      checks.push(
        error(
          "clabe_valida",
          "La CLABE no es válida (deben ser 18 dígitos con dígito verificador correcto).",
        ),
      );
    else {
      const banco = bancoDeClabe(clabe);
      checks.push(ok("clabe_valida", `CLABE válida${banco.nombre ? ` de ${banco.nombre}` : ""}.`));
      if (!banco.nombre)
        checks.push(
          aviso("banco_desconocido", `No se identificó el banco de la CLABE (código ${banco.codigo}).`),
        );
      else if (text(r.banco) && !bancoCoincide(banco.codigo, text(r.banco))) {
        checks.push(
          error("banco_coincide", `La CLABE es de ${banco.nombre}, pero escribiste "${text(r.banco)}".`),
        );
      }
    }
  }
  if (tipo === "PM") {
    const socios = personasDe(r, "propietarios_reales");
    const total = socios.reduce((s, p) => s + (Number(p.porcentaje) || 0), 0);
    if (socios.length && Math.abs(total - 100) > 0.5) {
      checks.push(aviso("porcentajes", `Los porcentajes de los socios suman ${total} %, no 100 %.`, true));
    }
    if (socios.length && !socios.some((p) => Number(p.porcentaje) >= 25)) {
      checks.push(
        aviso(
          "propietario_real",
          "Ningún socio tiene 25 % o más. Legal debe identificar como propietario real a quien ejerce el control (el administrador).",
        ),
      );
    }
    checks.push(
      info(
        "revision_legal_pm",
        "Persona moral: Legal debe validar los poderes y facultades del representante.",
      ),
    );
  }
  return checks;
}

/** Per-person documents whose person no longer exists, or optional/obsolete ones, are ignored here. */
export function evaluarCompletitud(
  cat: Catalogo,
  tipo: TipoPersona,
  r: Respuestas,
  docs: Map<string, DocumentoSubido>,
) {
  const faltanPreguntas = preguntasFaltantes(cat, tipo, r);
  const slots = slotsAplicables(cat, tipo, r);
  const obligatorios = slots.filter((s) => s.aplicabilidad === "obligatorio");
  const faltanDocumentos = obligatorios.filter((s) => {
    const d = docs.get(s.slotId);
    return !d || d.estado === "rechazado";
  });
  return { faltanPreguntas, slots, obligatorios, faltanDocumentos };
}

export function semaforo(todos: Check[], docs: DocumentoSubido[], faltantes: number): Semaforo {
  if (todos.some((c) => c.nivel === "error") || docs.some((d) => d.estado === "rechazado")) return "rojo";
  if (
    faltantes > 0 ||
    todos.some((c) => c.nivel === "aviso") ||
    docs.some((d) => d.estado === "procesando" || d.estado === "lectura_manual")
  )
    return "amarillo";
  return "verde";
}
