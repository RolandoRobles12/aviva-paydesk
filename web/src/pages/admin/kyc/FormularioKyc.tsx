import { useState } from "react";
import { BarraGuardar, Badge, Card, Field, Notice } from "../../../components/admin/ui";
import { Modal } from "../../../components/Modal";
import { detallesError, llamar, mensajeError } from "../../../kyc/api";
import type { Aplicabilidad, Catalogo, ConfigKyc, DocumentoDef, PorTipo, Pregunta, TipoPregunta } from "../../../kyc/tipos";

const TIPOS: (keyof PorTipo)[] = ["PF", "PFAE", "PM"];
const APLICA: Record<Aplicabilidad, string> = { obligatorio: "Obligatorio", opcional: "Opcional", no_aplica: "No aplica" };
const TIPOS_PREGUNTA: { id: TipoPregunta; label: string }[] = [
  { id: "texto", label: "Texto corto" },
  { id: "texto_largo", label: "Texto largo" },
  { id: "email", label: "Correo" },
  { id: "telefono", label: "Teléfono" },
  { id: "numero", label: "Número" },
  { id: "fecha", label: "Fecha" },
  { id: "si_no", label: "Sí / No" },
  { id: "opcion", label: "Opción de una lista" },
  { id: "url", label: "Enlace" },
];

const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "campo";
function idUnico(base: string, existentes: string[]) {
  let id = slug(base);
  for (let i = 2; existentes.includes(id); i++) id = `${slug(base)}_${i}`;
  return id;
}

const NOMBRE_TIPO: Record<keyof PorTipo, string> = { PF: "Persona física", PFAE: "Con actividad empresarial", PM: "Persona moral" };

function AplicaEditor({ aplica, onChange }: { aplica: PorTipo; onChange: (a: PorTipo) => void }) {
  return (
    <div className="adm-kyc-aplica">
      {TIPOS.map((t) => (
        <label key={t} title={NOMBRE_TIPO[t]}>
          {t} · {NOMBRE_TIPO[t]}
          <select value={aplica[t]} onChange={(e) => onChange({ ...aplica, [t]: e.target.value as Aplicabilidad })}>
            {(Object.keys(APLICA) as Aplicabilidad[]).map((a) => (
              <option key={a} value={a}>
                {APLICA[a]}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

/**
 * El editor del formulario: qué pregunta y qué documento ve cada tipo de
 * persona (PF, PFAE, PM), obligatorio u opcional, en qué orden, y preguntas o
 * documentos nuevos. Los «del sistema» los leen las reglas o el convenio:
 * se pueden cambiar o volver opcionales, pero no borrar.
 */
export function FormularioKyc({ config, onGuardado }: { config: ConfigKyc; onGuardado: () => Promise<void> }) {
  const [cat, setCat] = useState<Catalogo>(config.catalogo);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);
  const [errores, setErrores] = useState<string[]>([]);
  const [nuevo, setNuevo] = useState<{ tipo: "pregunta" | "documento"; seccion: string } | null>(null);
  const hayCambios = JSON.stringify(cat) !== JSON.stringify(config.catalogo);

  const setPregunta = (id: string, p: Partial<Pregunta>) => setCat((c) => ({ ...c, preguntas: c.preguntas.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const setDoc = (id: string, d: Partial<DocumentoDef>) => setCat((c) => ({ ...c, documentos: c.documentos.map((x) => (x.id === id ? { ...x, ...d } : x)) }));
  function mover<T extends { id: string; seccion: string; orden: number }>(lista: T[], id: string, dir: -1 | 1): T[] {
    const item = lista.find((x) => x.id === id)!;
    const hermanos = lista.filter((x) => x.seccion === item.seccion).sort((a, b) => a.orden - b.orden);
    const otro = hermanos[hermanos.findIndex((x) => x.id === id) + dir];
    if (!otro) return lista;
    return lista.map((x) => (x.id === item.id ? { ...x, orden: otro.orden } : x.id === otro.id ? { ...x, orden: item.orden } : x));
  }

  async function guardar() {
    setGuardando(true);
    setErrores([]);
    setMensaje(null);
    try {
      // Se renumera el orden para que dos con el mismo número no se revuelvan.
      const renumerar = <T extends { seccion: string; orden: number }>(xs: T[]) => {
        const n = new Map<string, number>();
        return [...xs].sort((a, b) => a.orden - b.orden).map((x) => {
          const i = (n.get(x.seccion) ?? 0) + 1;
          n.set(x.seccion, i);
          return { ...x, orden: i };
        });
      };
      const { version } = await llamar<{ version: number }>("adminKycSetCatalogo", {
        catalogo: { ...cat, preguntas: renumerar(cat.preguntas), documentos: renumerar(cat.documentos) },
      });
      setMensaje({ ok: true, texto: `Formulario guardado (versión ${version}).` });
      await onGuardado();
    } catch (e) {
      const det = detallesError(e);
      setErrores(Array.isArray(det?.errores) ? (det.errores as string[]) : [mensajeError(e)]);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <>
      <Notice>
        <strong>PF</strong> persona física, <strong>PFAE</strong> con actividad empresarial, <strong>PM</strong> persona moral. Los cambios aplican a los expedientes que
        todavía se están capturando.
      </Notice>
      {[...cat.secciones]
        .sort((a, b) => a.orden - b.orden)
        .map((s) => {
          const items = [
            ...cat.preguntas.filter((p) => p.seccion === s.id).sort((a, b) => a.orden - b.orden).map((p) => ({ kind: "p" as const, it: p })),
            ...cat.documentos.filter((d) => d.seccion === s.id).sort((a, b) => a.orden - b.orden).map((d) => ({ kind: "d" as const, it: d })),
          ];
          return (
            <Card
              key={s.id}
              titulo={
                <input
                  type="text"
                  className="adm-input-titulo"
                  aria-label="Título de la sección"
                  value={s.titulo}
                  onChange={(e) => setCat((c) => ({ ...c, secciones: c.secciones.map((x) => (x.id === s.id ? { ...x, titulo: e.target.value } : x)) }))}
                />
              }
              acciones={
                <span className="adm-fila__acciones">
                  <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" onClick={() => setNuevo({ tipo: "pregunta", seccion: s.id })}>
                    + Pregunta
                  </button>
                  <button type="button" className="adm-btn adm-btn--secundario adm-btn--chico" onClick={() => setNuevo({ tipo: "documento", seccion: s.id })}>
                    + Documento
                  </button>
                </span>
              }
            >
              {items.map(({ kind, it }, i) => {
                const activo = kind === "p" ? (it as Pregunta).activa : (it as DocumentoDef).activo;
                const etiqueta = kind === "p" ? (it as Pregunta).etiqueta : (it as DocumentoDef).nombre;
                const ayuda = kind === "p" ? (it as Pregunta).ayuda : (it as DocumentoDef).descripcion;
                // Las preguntas y los documentos se ordenan cada uno en su lista.
                const primero = i === 0 || items[i - 1].kind !== kind;
                const ultimo = i === items.length - 1 || items[i + 1].kind !== kind;
                const mov = (dir: -1 | 1) =>
                  setCat((c) => (kind === "p" ? { ...c, preguntas: mover(c.preguntas, it.id, dir) } : { ...c, documentos: mover(c.documentos, it.id, dir) }));
                const idAyuda = `ayuda-${kind}-${it.id}`;
                return (
                  <div key={`${kind}-${it.id}`} className={`adm-fila adm-kyc-item${activo ? "" : " adm-kyc-item--oculto"}`}>
                    <div className="adm-kyc-item__tipo">
                      <Badge tono={kind === "p" ? "neutro" : "ok"}>{kind === "p" ? "Pregunta" : "Documento"}</Badge>
                      {it.sistema && (
                        <Badge tono="neutro" title="Lo usan las reglas o el convenio: se puede cambiar u ocultar, pero no borrar.">
                          Del sistema
                        </Badge>
                      )}
                      {!activo && <Badge tono="warn">Oculto</Badge>}
                    </div>
                    <div className="adm-fila__principal">
                      <input
                        type="text"
                        aria-label={kind === "p" ? "Pregunta" : "Nombre del documento"}
                        value={etiqueta}
                        onChange={(e) => (kind === "p" ? setPregunta(it.id, { etiqueta: e.target.value }) : setDoc(it.id, { nombre: e.target.value }))}
                      />
                      <span className="adm-fila__acciones">
                        <button
                          type="button"
                          className="adm-btn adm-btn--texto adm-btn--chico"
                          disabled={primero}
                          aria-label={`Subir ${etiqueta}`}
                          title="Subir"
                          onClick={() => mov(-1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="adm-btn adm-btn--texto adm-btn--chico"
                          disabled={ultimo}
                          aria-label={`Bajar ${etiqueta}`}
                          title="Bajar"
                          onClick={() => mov(1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="adm-btn adm-btn--secundario adm-btn--chico"
                          onClick={() => (kind === "p" ? setPregunta(it.id, { activa: !activo }) : setDoc(it.id, { activo: !activo }))}
                        >
                          {activo ? "Ocultar" : "Mostrar"}
                        </button>
                        {!it.sistema && (
                          <button
                            type="button"
                            className="adm-btn adm-btn--peligro adm-btn--chico"
                            onClick={() =>
                              setCat((c) =>
                                kind === "p" ? { ...c, preguntas: c.preguntas.filter((x) => x.id !== it.id) } : { ...c, documentos: c.documentos.filter((x) => x.id !== it.id) },
                              )
                            }
                          >
                            Borrar
                          </button>
                        )}
                      </span>
                    </div>
                    <div className="adm-fila__extra">
                      <AplicaEditor aplica={it.aplica} onChange={(a) => (kind === "p" ? setPregunta(it.id, { aplica: a }) : setDoc(it.id, { aplica: a }))} />
                      <Field label={kind === "p" ? "Texto de ayuda" : "Descripción para el concesionario"} htmlFor={idAyuda}>
                        <input
                          id={idAyuda}
                          type="text"
                          placeholder="Opcional"
                          value={ayuda ?? ""}
                          onChange={(e) =>
                            kind === "p" ? setPregunta(it.id, { ayuda: e.target.value || undefined }) : setDoc(it.id, { descripcion: e.target.value || undefined })
                          }
                        />
                      </Field>
                      {kind === "d" && <ComoObtenerEditor doc={it as DocumentoDef} onChange={(comoObtener) => setDoc(it.id, { comoObtener })} />}
                    </div>
                  </div>
                );
              })}
            </Card>
          );
        })}

      <Card titulo="Declaraciones y aviso de privacidad">
        <Field label="Declaración de veracidad">
          <textarea rows={3} value={cat.declaraciones.veracidad} onChange={(e) => setCat((c) => ({ ...c, declaraciones: { ...c.declaraciones, veracidad: e.target.value } }))} />
        </Field>
        <Field label="Texto de la casilla del aviso de privacidad">
          <textarea
            rows={3}
            value={cat.declaraciones.avisoPrivacidadResumen}
            onChange={(e) => setCat((c) => ({ ...c, declaraciones: { ...c.declaraciones, avisoPrivacidadResumen: e.target.value } }))}
          />
        </Field>
        <Field label="Aviso de privacidad (se abre en una ventana)">
          <textarea
            rows={10}
            value={cat.declaraciones.avisoPrivacidadTexto}
            onChange={(e) => setCat((c) => ({ ...c, declaraciones: { ...c.declaraciones, avisoPrivacidadTexto: e.target.value } }))}
          />
        </Field>
      </Card>
      <Card
        titulo="Formulario de fábrica"
        descripcion="Regresa preguntas, documentos y textos a como venían. No se aplica hasta que le des Guardar."
        acciones={
          <button
            type="button"
            className="adm-btn adm-btn--secundario"
            disabled={JSON.stringify(cat) === JSON.stringify(config.catalogoDeFabrica)}
            onClick={() => setCat(config.catalogoDeFabrica)}
          >
            Restaurar
          </button>
        }
      />
      {errores.length > 0 && (
        <Notice tono="error" titulo="No se pudo guardar">
          <ul>
            {errores.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Notice>
      )}
      <BarraGuardar hayCambios={hayCambios} guardando={guardando} mensaje={mensaje} onGuardar={guardar} onDescartar={() => setCat(config.catalogo)} />
      {nuevo && (
        <NuevoElemento
          tipo={nuevo.tipo}
          onClose={() => setNuevo(null)}
          onCrear={(etiqueta, extra) =>
            setCat((c) =>
              nuevo.tipo === "pregunta"
                ? {
                    ...c,
                    preguntas: [
                      ...c.preguntas,
                      {
                        id: idUnico(etiqueta, c.preguntas.map((p) => p.id)),
                        seccion: nuevo.seccion,
                        etiqueta,
                        tipo: extra.tipo,
                        opciones: extra.tipo === "opcion" ? extra.opciones : undefined,
                        aplica: extra.aplica,
                        orden: 999,
                        activa: true,
                      },
                    ],
                  }
                : {
                    ...c,
                    documentos: [
                      ...c.documentos,
                      {
                        id: idUnico(etiqueta, c.documentos.map((d) => d.id)),
                        seccion: nuevo.seccion,
                        nombre: etiqueta,
                        descripcion: extra.descripcion || undefined,
                        ocr: "generico",
                        vigenciaMeses: extra.vigenciaMeses || undefined,
                        aplica: extra.aplica,
                        orden: 999,
                        activo: true,
                      },
                    ],
                  },
            )
          }
        />
      )}
    </>
  );
}

interface Extra {
  tipo: TipoPregunta;
  opciones: string[];
  descripcion: string;
  vigenciaMeses: number;
  aplica: PorTipo;
}

function NuevoElemento({ tipo, onClose, onCrear }: { tipo: "pregunta" | "documento"; onClose: () => void; onCrear: (etiqueta: string, extra: Extra) => void }) {
  const [etiqueta, setEtiqueta] = useState("");
  const [extra, setExtra] = useState<Extra>({ tipo: "texto", opciones: [], descripcion: "", vigenciaMeses: 0, aplica: { PF: "opcional", PFAE: "opcional", PM: "opcional" } });
  const [opciones, setOpciones] = useState("");
  return (
    <Modal onClose={onClose} className="modal-panel--tienda">
      <form
        className="adm-modal"
        onSubmit={(e) => {
          e.preventDefault();
          onCrear(etiqueta.trim(), { ...extra, opciones: opciones.split(",").map((o) => o.trim()).filter(Boolean) });
          onClose();
        }}
      >
        <header className="adm-modal__cabeza">
          <h3>{tipo === "pregunta" ? "Nueva pregunta" : "Nuevo documento"}</h3>
          {tipo === "documento" && (
            <p className="adm-field__ayuda">La lectura automática revisa que sea legible, que no parezca alterado y, si pones antigüedad, su fecha. Legal valida el resto.</p>
          )}
        </header>
        <div className="adm-modal__cuerpo">
          <Field label={tipo === "pregunta" ? "Pregunta" : "Nombre del documento"}>
            <input type="text" required autoFocus value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)} />
          </Field>
          {tipo === "pregunta" ? (
            <>
              <Field label="Tipo de respuesta">
                <select value={extra.tipo} onChange={(e) => setExtra((x) => ({ ...x, tipo: e.target.value as TipoPregunta }))}>
                  {TIPOS_PREGUNTA.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              {extra.tipo === "opcion" && (
                <Field label="Opciones (separadas por coma)">
                  <input type="text" required value={opciones} onChange={(e) => setOpciones(e.target.value)} />
                </Field>
              )}
            </>
          ) : (
            <>
              <Field label="Descripción para el concesionario">
                <input type="text" value={extra.descripcion} onChange={(e) => setExtra((x) => ({ ...x, descripcion: e.target.value }))} />
              </Field>
              <Field label="Antigüedad máxima en meses" ayuda="Déjalo en 0 si no vence.">
                <input type="number" min={0} className="adm-input-corto" value={extra.vigenciaMeses} onChange={(e) => setExtra((x) => ({ ...x, vigenciaMeses: Number(e.target.value) }))} />
              </Field>
            </>
          )}
          <Field label="¿A quién se le pide?">
            <AplicaEditor aplica={extra.aplica} onChange={(a) => setExtra((x) => ({ ...x, aplica: a }))} />
          </Field>
        </div>
        <footer className="adm-modal__pie">
          <button type="button" className="adm-btn adm-btn--secundario" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="adm-btn adm-btn--primario">
            Agregar
          </button>
        </footer>
      </form>
    </Modal>
  );
}

/** Los pasos para conseguir un documento (p. ej. del portal del SAT) y el botón a la página. */
function ComoObtenerEditor({ doc, onChange }: { doc: DocumentoDef; onChange: (c: NonNullable<DocumentoDef["comoObtener"]>) => void }) {
  const c = doc.comoObtener ?? { pasos: [] };
  const idPasos = `como-${doc.id}`;
  const idEnlace = `enlace-${doc.id}`;
  return (
    <>
      <Field label="Cómo obtenerlo (un paso por renglón)" htmlFor={idPasos} ayuda="El concesionario los ve en «Cómo descargar este documento». Vacío no muestra nada.">
        <textarea id={idPasos} rows={Math.min(8, Math.max(2, c.pasos.length + 1))} placeholder="Opcional" value={c.pasos.join("\n")} onChange={(e) => onChange({ ...c, pasos: e.target.value.split("\n") })} />
      </Field>
      <Field label="Enlace a la página donde se descarga" htmlFor={idEnlace}>
        <input id={idEnlace} type="url" placeholder="https://…" value={c.enlace ?? ""} onChange={(e) => onChange({ ...c, enlace: e.target.value.trim() || undefined })} />
      </Field>
    </>
  );
}
