import { useId, type ReactNode } from "react";
import type { Pregunta } from "../../kyc/tipos";
import { bancoDeClabe, errorDeCampo } from "../../kyc/validacion";

type Persona = Record<string, string | number | undefined>;

const INPUT: Partial<Record<Pregunta["tipo"], { type: string; inputMode?: "text" | "email" | "tel" | "numeric" | "url"; autoComplete?: string }>> = {
  email: { type: "email", inputMode: "email", autoComplete: "email" },
  telefono: { type: "tel", inputMode: "tel", autoComplete: "tel" },
  url: { type: "url", inputMode: "url" },
  numero: { type: "number", inputMode: "numeric" },
  fecha: { type: "date" },
  clabe: { type: "text", inputMode: "numeric" },
};

function Etiqueta({ htmlFor, children, requerida }: { htmlFor?: string; children: ReactNode; requerida: boolean }) {
  return (
    <label htmlFor={htmlFor}>
      {children}
      {requerida ? <span className="kyc-obligatorio"> *</span> : <span className="kyc-opcional"> (opcional)</span>}
    </label>
  );
}

/** Una pregunta del formulario según su tipo. `mostrarErrores`: después de intentar avanzar. */
export function CampoPregunta({
  p,
  valor,
  onChange,
  requerida,
  tipoPersona,
  mostrarErrores,
}: {
  p: Pregunta;
  valor: unknown;
  onChange: (v: unknown) => void;
  requerida: boolean;
  tipoPersona: string | null;
  mostrarErrores: boolean;
}) {
  const id = useId();
  const error =
    mostrarErrores || (typeof valor === "string" && valor.length > 0)
      ? errorDeCampo(p, valor, requerida && mostrarErrores, tipoPersona)
      : null;
  const clase = `kyc-campo${error ? " kyc-campo--error" : ""}`;
  const pie = (
    <>
      {p.ayuda && !error && <span className="kyc-campo__ayuda">{p.ayuda}</span>}
      {error && (
        <span className="kyc-campo__error" id={`${id}-e`}>
          {error}
        </span>
      )}
    </>
  );

  if (p.tipo === "si_no") {
    return (
      <fieldset className={`${clase} kyc-fieldset`}>
        <legend>
          {p.etiqueta}
          {requerida && <span className="kyc-obligatorio"> *</span>}
        </legend>
        <div className="kyc-sino">
          {[true, false].map((v) => (
            <button key={String(v)} type="button" aria-pressed={valor === v} onClick={() => onChange(v)}>
              {v ? "Sí" : "No"}
            </button>
          ))}
        </div>
        {pie}
      </fieldset>
    );
  }
  if (p.tipo === "personas") {
    return <ListaPersonas p={p} valor={Array.isArray(valor) ? (valor as Persona[]) : []} onChange={onChange} requerida={requerida} mostrarErrores={mostrarErrores} />;
  }
  if (p.tipo === "opcion") {
    return (
      <div className={clase}>
        <Etiqueta htmlFor={id} requerida={requerida}>
          {p.etiqueta}
        </Etiqueta>
        <select id={id} value={typeof valor === "string" ? valor : ""} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error}>
          <option value="">Elige una opción</option>
          {(p.opciones ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
        {pie}
      </div>
    );
  }
  if (p.tipo === "texto_largo") {
    return (
      <div className={clase}>
        <Etiqueta htmlFor={id} requerida={requerida}>
          {p.etiqueta}
        </Etiqueta>
        <textarea id={id} rows={3} maxLength={2000} value={typeof valor === "string" ? valor : ""} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} />
        {pie}
      </div>
    );
  }
  const t = INPUT[p.tipo] ?? { type: "text" };
  const mayusculas = p.tipo === "rfc" || p.tipo === "curp";
  const digitos = typeof valor === "string" ? valor.replace(/\D/g, "") : "";
  const banco = p.tipo === "clabe" && digitos.length >= 3 ? bancoDeClabe(digitos).nombre : null;
  return (
    <div className={clase}>
      <Etiqueta htmlFor={id} requerida={requerida}>
        {p.etiqueta}
      </Etiqueta>
      <input
        id={id}
        type={t.type}
        inputMode={t.inputMode}
        autoComplete={t.autoComplete}
        className={mayusculas ? "kyc-mayusculas" : undefined}
        maxLength={p.tipo === "clabe" || p.tipo === "curp" ? 18 : p.tipo === "rfc" ? 13 : 500}
        value={valor === undefined || valor === null ? "" : String(valor)}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-e` : undefined}
        onChange={(e) =>
          onChange(p.tipo === "numero" ? (e.target.value === "" ? "" : Number(e.target.value)) : mayusculas ? e.target.value.toUpperCase() : e.target.value)
        }
      />
      {banco && !error && <span className="kyc-campo__ayuda">Banco: {banco}</span>}
      {pie}
    </div>
  );
}

function ListaPersonas({ p, valor, onChange, requerida, mostrarErrores }: { p: Pregunta; valor: Persona[]; onChange: (v: unknown) => void; requerida: boolean; mostrarErrores: boolean }) {
  const campos = p.campos ?? [];
  const max = p.maxPersonas ?? 10;
  const personas: Persona[] = valor.length ? valor : requerida ? [{}] : [];
  const set = (i: number, campo: string, v: string) => onChange(personas.map((x, j) => (j === i ? { ...x, [campo]: v } : x)));
  return (
    <fieldset className="kyc-campo kyc-fieldset">
      <legend>
        {p.etiqueta}
        {requerida ? <span className="kyc-obligatorio"> *</span> : <span className="kyc-opcional"> (opcional)</span>}
      </legend>
      {p.ayuda && <span className="kyc-campo__ayuda">{p.ayuda}</span>}
      {personas.map((persona, i) => (
        <div key={i} className="kyc-persona">
          <div className="kyc-persona__cabeza">
            <span>Persona {i + 1}</span>
            {(personas.length > 1 || !requerida) && (
              <button type="button" className="kyc-btn kyc-btn--texto" onClick={() => onChange(personas.filter((_, j) => j !== i))}>
                Quitar
              </button>
            )}
          </div>
          <div className="kyc-dos-columnas">
            {campos.map((c) => (
              <CampoPersona
                key={c.id}
                etiqueta={c.tipo === "porcentaje" ? `${c.etiqueta} (%)` : c.etiqueta}
                tipo={c.tipo}
                obligatorio={c.obligatorio}
                valor={persona[c.id]}
                mostrarErrores={mostrarErrores}
                onChange={(v) => set(i, c.id, v)}
              />
            ))}
          </div>
        </div>
      ))}
      {personas.length < max && (
        <div>
          <button type="button" className="kyc-btn kyc-btn--secundario kyc-btn--chico" onClick={() => onChange([...personas, {}])}>
            + Agregar persona
          </button>
        </div>
      )}
    </fieldset>
  );
}

function CampoPersona({ etiqueta, tipo, obligatorio, valor, mostrarErrores, onChange }: { etiqueta: string; tipo: string; obligatorio: boolean; valor: unknown; mostrarErrores: boolean; onChange: (v: string) => void }) {
  const id = useId();
  const tipoPregunta = (tipo === "porcentaje" ? "numero" : tipo) as Pregunta["tipo"];
  const error =
    mostrarErrores || (valor !== undefined && valor !== "")
      ? errorDeCampo({ tipo: tipoPregunta, min: tipo === "porcentaje" ? 0 : undefined, max: tipo === "porcentaje" ? 100 : undefined }, valor, obligatorio && mostrarErrores)
      : null;
  return (
    <div className={`kyc-campo${error ? " kyc-campo--error" : ""}`}>
      <Etiqueta htmlFor={id} requerida={obligatorio}>
        {etiqueta}
      </Etiqueta>
      <input
        id={id}
        type={tipo === "email" ? "email" : tipo === "telefono" ? "tel" : tipo === "porcentaje" || tipo === "numero" ? "number" : "text"}
        inputMode={tipo === "porcentaje" || tipo === "numero" ? "decimal" : undefined}
        value={valor === undefined ? "" : String(valor)}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
      />
      {error && <span className="kyc-campo__error">{error}</span>}
    </div>
  );
}
