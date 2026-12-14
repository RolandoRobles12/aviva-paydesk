import type { ReactNode } from "react";
import type { NivelCheck, Semaforo } from "./tipos";
import "../styles/kyc.css";

const ICONO: Record<NivelCheck, { simbolo: string; etiqueta: string }> = {
  error: { simbolo: "✕", etiqueta: "Error" },
  aviso: { simbolo: "!", etiqueta: "Aviso" },
  ok: { simbolo: "✓", etiqueta: "Correcto" },
  info: { simbolo: "i", etiqueta: "Nota" },
};
const ORDEN: NivelCheck[] = ["error", "aviso", "info", "ok"];

/** Lo que dijeron las reglas, lo más grave primero. El ícono lleva su nombre para no depender del color. */
export function ListaChecks({ checks }: { checks: { nivel: NivelCheck; mensaje: string }[] }) {
  if (!checks.length) return null;
  const orden = [...checks].sort((a, b) => ORDEN.indexOf(a.nivel) - ORDEN.indexOf(b.nivel));
  return (
    <ul className="kyc-checks">
      {orden.map((c, i) => (
        <li key={i}>
          <span className={`kyc-checks__icono kyc-checks__icono--${c.nivel}`} aria-label={ICONO[c.nivel].etiqueta} role="img">
            {ICONO[c.nivel].simbolo}
          </span>
          <span>{c.mensaje}</span>
        </li>
      ))}
    </ul>
  );
}

const SEMAFORO: Record<Semaforo, string> = { verde: "Verde", amarillo: "Amarillo", rojo: "Rojo" };

export function SemaforoKyc({ valor, conTexto = true }: { valor: Semaforo; conTexto?: boolean }) {
  return (
    <span className={`kyc-semaforo kyc-semaforo--${valor}`} title={`Semáforo: ${SEMAFORO[valor]}`}>
      <span className="kyc-semaforo__punto" aria-hidden />
      <span className={conTexto ? undefined : "kyc-oculto"}>{SEMAFORO[valor]}</span>
    </span>
  );
}

export function Aviso({ tono = "info", titulo, children }: { tono?: "info" | "ok" | "warn" | "error"; titulo?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`kyc-aviso kyc-aviso--${tono}`} role={tono === "error" ? "alert" : "status"}>
      {titulo && <strong>{titulo}</strong>}
      {children && (typeof children === "string" ? <p>{children}</p> : children)}
    </div>
  );
}

export function BarraAvance({ valor, max }: { valor: number; max: number }) {
  const pct = max ? Math.round((valor / max) * 100) : 0;
  return (
    <div className="kyc-barra-avance" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function fechaCorta(ms: number | null | undefined, conHora = false): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(
    "es-MX",
    conHora ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", year: "numeric" },
  );
}
