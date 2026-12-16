import type { Pregunta } from "./tipos";
import { bancoDeClabe, estaVacio, isValidClabe, isValidCurp, isValidRfc } from "./requisitos";

export { bancoDeClabe };

/** Revisión inmediata de una respuesta, para avisar antes de guardar. El servidor vuelve a revisar todo. */
export function errorDeCampo(
  p: Pick<Pregunta, "tipo" | "min" | "max">,
  v: unknown,
  requerida: boolean,
  tipoPersona?: string | null,
): string | null {
  if (estaVacio(v)) return requerida ? "Este dato es obligatorio." : null;
  const s = typeof v === "string" ? v.trim() : String(v);
  switch (p.tipo) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? null : "Escribe un correo válido.";
    case "telefono":
      return s.replace(/\D/g, "").length >= 10 ? null : "Escribe un teléfono de 10 dígitos.";
    case "url":
      return /^https?:\/\/\S+$/i.test(s) ? null : "Pega el enlace completo (empieza con https://).";
    case "rfc": {
      const tipo = tipoPersona === "PM" ? "PM" : tipoPersona ? "PF" : undefined;
      if (isValidRfc(s.toUpperCase().replace(/[\s-]/g, ""), tipo)) return null;
      return tipo === "PM"
        ? "El RFC de persona moral tiene 12 caracteres (3 letras, fecha y homoclave)."
        : "El RFC de persona física tiene 13 caracteres (4 letras, fecha y homoclave).";
    }
    case "curp":
      return isValidCurp(s.toUpperCase().replace(/\s/g, "")) ? null : "La CURP no es válida: revisa los 18 caracteres.";
    case "clabe": {
      const d = s.replace(/\D/g, "");
      if (isValidClabe(d)) return null;
      // En el formulario anterior, 1 de cada 4 escribió el número de cuenta (10 u 11 dígitos).
      if (d.length >= 10 && d.length <= 12)
        return "Eso parece el número de cuenta. La CLABE son 18 dígitos: viene en tu estado de cuenta o en la app de tu banco.";
      return "La CLABE no es válida: son 18 dígitos (revisa que no falte ninguno).";
    }
    case "numero": {
      const n = Number(s);
      if (!Number.isFinite(n)) return "Escribe un número.";
      if (p.min !== undefined && n < p.min) return `El mínimo es ${p.min}.`;
      if (p.max !== undefined && n > p.max) return `El máximo es ${p.max}.`;
      return null;
    }
    case "texto":
      if (p.min !== undefined && s.length < p.min) return `Debe tener al menos ${p.min} caracteres.`;
      if (p.max !== undefined && s.length > p.max) return `Debe tener máximo ${p.max} caracteres.`;
      return null;
    default:
      return null;
  }
}
