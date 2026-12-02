import { useState } from "react";
import {
  adminReenviarAvisoDesembolsoCallable,
  type ResultadoReenvioAviso,
} from "../../lib/firebase";
import type { PayDeskDeal } from "../../types/deal";

/**
 * Reenvía a Slack el aviso de "listo para desembolso" de una solicitud,
 * para cuando el automático no llegó. Pide confirmación (el aviso le llega
 * a todo el canal) y luego dice, destino por destino, si llegó o qué falló.
 */
export function AvisoDesembolsoForm({
  deal,
  onClose,
}: {
  deal: PayDeskDeal;
  onClose: () => void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoReenvioAviso | null>(null);

  async function enviar() {
    setEnviando(true);
    setResultado(null);
    try {
      setResultado((await adminReenviarAvisoDesembolsoCallable({ dealId: deal.dealId })).data);
    } catch (err) {
      setResultado({
        ok: false,
        mensaje: err instanceof Error ? err.message : "No se pudo enviar el aviso.",
      });
    } finally {
      setEnviando(false);
    }
  }

  const enviado = resultado?.ok === true;

  return (
    <div className="upload-form">
      <div className="upload-form__titulo">
        <h3>Avisar en Slack: listo para desembolso</h3>
      </div>

      {!enviado && (
        <p>
          Se enviará al canal de Slack el aviso de que la solicitud de{" "}
          <strong>{deal.cliente ?? "este cliente"}</strong> (deal {deal.dealId}) tiene su
          comprobante de entrega verificado y está lista para desembolso. Úsalo cuando el aviso
          automático no llegó.
        </p>
      )}

      {deal.desembolsoFecha && !enviado && (
        <p className="callout callout--warn">
          Esta solicitud ya tiene fecha de desembolso. El aviso lo indicará para que no se
          desembolse dos veces.
        </p>
      )}

      {resultado && !resultado.ok && <p className="form-error">{resultado.mensaje}</p>}

      {resultado?.ok && (
        <ul className="aviso-resultado">
          {resultado.destinos.map((d) => (
            <li key={d.destino} className={d.ok ? "aviso-resultado__ok" : "form-error"}>
              {d.ok ? "✓" : "✕"} <strong>{d.destino}</strong>: {d.mensaje}
            </li>
          ))}
        </ul>
      )}

      <div className="upload-form__actions">
        <button type="button" className="button-secondary" onClick={onClose} disabled={enviando}>
          {enviado ? "Cerrar" : "Cancelar"}
        </button>
        {/* Tras un envío (aunque falle en algún destino) no se ofrece repetir:
            volvería a llegar a los destinos donde sí llegó. */}
        {!enviado && (
          <button type="button" onClick={enviar} disabled={enviando}>
            {enviando ? "Enviando..." : resultado ? "Intentar de nuevo" : "Enviar aviso"}
          </button>
        )}
      </div>
    </div>
  );
}
