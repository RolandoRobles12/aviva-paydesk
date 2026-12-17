import { configRef, db, FieldValue } from "../lib/db";
import { COL, CONFIG } from "../config";
import { cargarCatalogo } from "../catalogo/catalog";
import type { Catalogo, DocumentoDef } from "../catalogo/types";
import { slotsAplicables } from "../catalogo/requirements";
import { evaluarDocumento } from "../reglas/documentChecks";
import { evaluarCompletitud, evaluarRespuestas, semaforo } from "../reglas/expedienteChecks";
import { aplicarOverrides, type Check, type OverrideRegla } from "../reglas/types";
import type { DocumentoSubido, Expediente, Resumen } from "./types";

export async function cargarOverrides(): Promise<Record<string, OverrideRegla>> {
  const snap = await configRef(CONFIG.reglas).get();
  return (snap.exists ? (snap.data()?.overrides as Record<string, OverrideRegla>) : undefined) ?? {};
}

export async function cargarDocumentos(expedienteId: string): Promise<Map<string, DocumentoSubido>> {
  const snap = await db.collection(COL.expedientes).doc(expedienteId).collection("documentos").get();
  return new Map(snap.docs.map((d) => [d.id, d.data() as DocumentoSubido]));
}

/** The rules of one document, from its stored extraction and the current answers. */
export function checksDeDocumento(
  def: DocumentoDef,
  doc: DocumentoSubido,
  exp: Pick<Expediente, "tipoPersona" | "respuestas">,
  overrides: Record<string, OverrideRegla>,
): Check[] {
  if (!exp.tipoPersona || !doc.ocr?.extraido) return doc.checks ?? [];
  const checks = evaluarDocumento(def, doc.ocr.extraido, {
    tipoPersona: exp.tipoPersona,
    respuestas: exp.respuestas,
    personaNombre: doc.personaNombre ?? undefined,
  });
  // Rule ids are namespaced per document so Legal can tune "opinion_cumplimiento.antiguedad".
  return aplicarOverrides(
    checks.map((c) => ({ ...c, id: `${def.id}.${c.id}` })),
    overrides,
  );
}

/**
 * Whether the expediente is valid, in one field Legal and reports can read
 * (`valido` on the expediente), with the reasons when it is not:
 * - every mandatory document uploaded and every required answer captured;
 * - no error from the rules (on the answers or on a document Legal has not approved);
 * - no document rejected by Legal, still being read, or waiting for a manual review.
 * Warnings (avisos) do not make it invalid: they are for Legal to look at.
 */
export function validacion(p: {
  expChecks: Check[];
  docs: Array<{ nombre: string; doc: Pick<DocumentoSubido, "estado" | "checks"> }>;
  faltanPreguntas: string[];
  faltanDocumentos: string[];
}): { valido: boolean; motivos: string[] } {
  const lista = (xs: string[], max = 10) => xs.slice(0, max).join(", ") + (xs.length > max ? ` y ${xs.length - max} más` : "");
  const motivos: string[] = [];
  if (p.faltanDocumentos.length)
    motivos.push(`Faltan ${p.faltanDocumentos.length} documento(s) obligatorio(s): ${lista(p.faltanDocumentos)}.`);
  if (p.faltanPreguntas.length)
    motivos.push(`Faltan ${p.faltanPreguntas.length} dato(s) por capturar: ${lista(p.faltanPreguntas)}.`);
  for (const c of p.expChecks) if (c.nivel === "error") motivos.push(c.mensaje);
  for (const { nombre, doc } of p.docs) for (const m of motivosDocumento(doc)) motivos.push(`${nombre}: ${m}`);
  return { valido: motivos.length === 0, motivos };
}

/**
 * Why one document is not valid (empty when it is): Legal approved it, or it was read
 * and no rule found an error. Stored on each document as `valido` / `motivosInvalido`.
 */
export function motivosDocumento(doc: Pick<DocumentoSubido, "estado" | "checks">): string[] {
  if (doc.estado === "aprobado") return [];
  const motivos: string[] = [];
  if (doc.estado === "rechazado") motivos.push("Legal pidió corregirlo.");
  else if (doc.estado === "procesando") motivos.push("Se está leyendo.");
  else if (doc.estado === "lectura_manual") motivos.push("No se pudo leer en automático; Legal debe revisarlo.");
  for (const c of doc.checks ?? []) if (c.nivel === "error") motivos.push(c.mensaje);
  return motivos;
}

/**
 * Recomputes everything derived for an expediente: each document's rules (the store may
 * have changed its RFC after uploading the constancia), the expediente rules,
 * completeness, the traffic light and `valido`. The single writer of `checks`, `resumen`
 * and `valido`.
 */
export async function reevaluarExpediente(
  expedienteId: string,
  cat?: Catalogo,
): Promise<{ exp: Expediente; resumen: Resumen; faltanPreguntas: string[]; faltanDocumentos: string[] }> {
  const ref = db.collection(COL.expedientes).doc(expedienteId);
  const [snap, catalogo, overrides, docs] = await Promise.all([
    ref.get(),
    cat ? Promise.resolve(cat) : cargarCatalogo(),
    cargarOverrides(),
    cargarDocumentos(expedienteId),
  ]);
  if (!snap.exists) throw new Error(`No existe el expediente ${expedienteId}`);
  const exp = snap.data() as Expediente;
  const defs = new Map(catalogo.documentos.map((d) => [d.id, d]));

  const batch = db.batch();
  const docChecks: Check[] = [];
  for (const [slotId, doc] of docs) {
    const def = defs.get(doc.documentoId);
    if (!def) continue;
    const checks = checksDeDocumento(def, doc, exp, overrides);
    const motivosInvalido = motivosDocumento({ ...doc, checks });
    const valido = motivosInvalido.length === 0;
    if (
      JSON.stringify(checks) !== JSON.stringify(doc.checks ?? []) ||
      doc.valido !== valido ||
      JSON.stringify(doc.motivosInvalido ?? null) !== JSON.stringify(motivosInvalido)
    ) {
      batch.update(ref.collection("documentos").doc(slotId), { checks, valido, motivosInvalido });
      doc.checks = checks;
    }
  }

  if (!exp.tipoPersona) {
    const resumen: Resumen = {
      semaforo: "amarillo",
      obligatoriosTotal: 0,
      obligatoriosListos: 0,
      preguntasFaltantes: 0,
      documentosFaltantes: 0,
      errores: 0,
      avisos: 0,
      enProceso: 0,
    };
    batch.update(ref, {
      checks: [],
      resumen,
      valido: false,
      motivosInvalido: ["Falta elegir el tipo de persona."],
      actualizadoEl: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { exp, resumen, faltanPreguntas: [], faltanDocumentos: [] };
  }

  const aplicables = new Set(slotsAplicables(catalogo, exp.tipoPersona, exp.respuestas).map((s) => s.slotId));
  for (const [slotId, doc] of docs) {
    // A document Legal approved no longer counts its warnings; one that no longer applies (a removed person) is ignored.
    if (!aplicables.has(slotId) || doc.estado === "aprobado") continue;
    docChecks.push(...(doc.checks ?? []));
  }

  const expChecks = aplicarOverrides(evaluarRespuestas(exp.tipoPersona, exp.respuestas), overrides);
  const comp = evaluarCompletitud(catalogo, exp.tipoPersona, exp.respuestas, docs);
  const vigentes = [...docs.entries()].filter(([id]) => aplicables.has(id)).map(([, d]) => d);
  const todos = [...expChecks, ...docChecks];
  const faltantes = comp.faltanPreguntas.length + comp.faltanDocumentos.length;
  const resumen: Resumen = {
    semaforo: semaforo(todos, vigentes, faltantes),
    obligatoriosTotal: comp.obligatorios.length,
    obligatoriosListos: comp.obligatorios.length - comp.faltanDocumentos.length,
    preguntasFaltantes: comp.faltanPreguntas.length,
    documentosFaltantes: comp.faltanDocumentos.length,
    errores: todos.filter((c) => c.nivel === "error").length,
    avisos: todos.filter((c) => c.nivel === "aviso").length,
    enProceso: vigentes.filter((d) => d.estado === "procesando").length,
  };
  const nombres = new Map(
    slotsAplicables(catalogo, exp.tipoPersona, exp.respuestas).map((s) => [
      s.slotId,
      s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre,
    ]),
  );
  const { valido, motivos } = validacion({
    expChecks,
    docs: [...docs.entries()]
      .filter(([id]) => aplicables.has(id))
      .map(([id, doc]) => ({ nombre: nombres.get(id) ?? id, doc })),
    faltanPreguntas: comp.faltanPreguntas,
    faltanDocumentos: comp.faltanDocumentos.map((s) =>
      s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre,
    ),
  });
  batch.update(ref, {
    checks: expChecks,
    resumen,
    valido,
    motivosInvalido: motivos,
    actualizadoEl: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return {
    exp: { ...exp, checks: expChecks, resumen },
    resumen,
    faltanPreguntas: comp.faltanPreguntas,
    faltanDocumentos: comp.faltanDocumentos.map((s) =>
      s.personaNombre ? `${s.documento.nombre} (${s.personaNombre})` : s.documento.nombre,
    ),
  };
}
