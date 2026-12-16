/**
 * Los mismos requisitos y validaciones que usa el servidor, importados (no
 * copiados): el formulario pide exactamente lo que el servidor va a exigir.
 */
export {
  condicionCumplida,
  preguntasAplicables,
  personasDe,
  slotsAplicables,
  preguntasFaltantes,
  estaVacio,
  type Respuestas,
  type SlotDocumento,
} from "../../../functions/src/kyc/catalogo/requirements";
export { isValidClabe, isValidCurp, isValidRfc } from "../../../functions/src/kyc/reglas/idChecks";
export { bancoDeClabe } from "../../../functions/src/kyc/reglas/banks";
export {
  CONTACTO,
  DOCUMENTOS_QUE_LLENAN,
  documentosDePregunta,
  mismoValor,
  NOMBRE_FUENTE,
  preguntasQueLlena,
} from "../../../functions/src/kyc/catalogo/autollenado";
