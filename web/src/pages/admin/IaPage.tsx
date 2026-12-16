import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  adminIaGetConfigCallable,
  adminIaProbarCallable,
  adminIaSetConfigCallable,
  type ConfigIA,
  type EsfuerzoIA,
  type ModeloIA,
  type ModoOcr,
  type RespuestaConfigIA,
} from "../../lib/firebase";
import {
  BarraGuardar,
  Card,
  Cargando,
  Detalles,
  Field,
  MensajeInline,
  Notice,
  OpcionesTarjeta,
  PageHeader,
  Switch,
  type Opcion,
} from "../../components/admin/ui";

const MODOS: Opcion<ModoOcr>[] = [
  {
    valor: "automatico",
    titulo: "Automática",
    etiqueta: "Recomendado",
    descripcion:
      "Lo que cuadra se acepta solo, lo ilegible o del tipo equivocado se rechaza, y lo sospechoso se manda a Revisión de documentos.",
  },
  {
    valor: "apagado",
    titulo: "Apagada",
    descripcion: "Solo para emergencias: todos los documentos se aceptan sin revisar.",
  },
];

const modelos = (sonnet: string, haiku: string): Opcion<ModeloIA>[] => [
  { valor: "sonnet", titulo: "Claude Sonnet", etiqueta: "Recomendado", descripcion: sonnet },
  { valor: "haiku", titulo: "Claude Haiku", descripcion: haiku },
];

const MODELOS_VERIFICACION = modelos(
  "Lee mejor fotos difíciles y detecta mejor documentos alterados.",
  "Más barato y rápido, pero puede pasar por alto detalles finos.",
);
const MODELOS_EXPEDIENTES = modelos(
  "Lee mejor escrituras largas, actas y fotos difíciles.",
  "Mucho más barato y rápido; puede equivocarse más en documentos largos.",
);
const MODELOS_ASISTENTE = modelos(
  "Sigue mejor las reglas (solo el expediente, sin inventar) y reconoce mejor qué documento mandaron.",
  "Más barato y rápido, pero entiende peor las preguntas ambiguas y las fotos.",
);

const quitarRespuesta = (r: RespuestaConfigIA): ConfigIA => ({
  modelos: r.modelos,
  verificacion: r.verificacion,
  asistente: { activo: r.asistente.activo },
});

/**
 * Configuración → IA: todo lo que hace Claude en Paydesk, en un solo lugar. La
 * conexión es una sola (la llave de Claude del proyecto); aquí se elige qué está
 * prendido y con qué modelo (functions/src/ia/config.ts y http/admin/ia.ts).
 */
export function IaPage() {
  const [datos, setDatos] = useState<RespuestaConfigIA | null>(null);
  const [config, setConfig] = useState<ConfigIA | null>(null);
  const [original, setOriginal] = useState<ConfigIA | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [prueba, setPrueba] = useState<{ ok: boolean; mensaje: string } | null>(null);
  const [probando, setProbando] = useState(false);

  useEffect(() => {
    adminIaGetConfigCallable()
      .then(({ data }) => {
        setDatos(data);
        setConfig(quitarRespuesta(data));
        setOriginal(quitarRespuesta(data));
      })
      .catch((err) => setError(err instanceof Error ? err.message : "No se pudo cargar la configuración."));
  }, []);

  async function probar() {
    setProbando(true);
    setPrueba(null);
    try {
      setPrueba((await adminIaProbarCallable()).data);
    } catch (err) {
      setPrueba({ ok: false, mensaje: err instanceof Error ? err.message : "No se pudo probar." });
    } finally {
      setProbando(false);
    }
  }

  async function guardar() {
    if (!config) return;
    setGuardando(true);
    setMsg(null);
    try {
      await adminIaSetConfigCallable(config);
      setOriginal(config);
      setMsg({ ok: true, texto: "Guardado. Aplica en un par de minutos." });
    } catch (err) {
      setMsg({ ok: false, texto: err instanceof Error ? err.message : "No se pudo guardar." });
    } finally {
      setGuardando(false);
    }
  }

  const modelo = <K extends keyof ConfigIA["modelos"]>(uso: K, cambios: Partial<ConfigIA["modelos"][K]>) =>
    config && setConfig({ ...config, modelos: { ...config.modelos, [uso]: { ...config.modelos[uso], ...cambios } } });
  const faltaBandeja = datos?.asistente.bandejaFaltante ?? [];

  return (
    <section>
      <PageHeader
        titulo="IA"
        descripcion="Paydesk usa Claude para leer documentos y para contestar por WhatsApp. Aquí se elige qué está prendido y con qué modelo. Todo usa la misma conexión con Claude."
      />
      {error && <Notice tono="error">{error}</Notice>}
      {!config && !error && <Cargando />}

      {config && (
        <>
          <Card
            titulo="Conexión con Claude"
            descripcion="Prueba la llave de Claude del proyecto y los modelos elegidos abajo. Si la conexión falla, los documentos no se pierden: se guardan y pasan a revisión manual."
          >
            <div className="adm-page-head__acciones">
              <button type="button" className="adm-btn adm-btn--secundario" onClick={probar} disabled={probando}>
                {probando ? "Probando..." : "Probar conexión"}
              </button>
              {prueba && <MensajeInline ok={prueba.ok}>{prueba.mensaje}</MensajeInline>}
            </div>
          </Card>

          <Card
            titulo="Verificación de cotizaciones y comprobantes"
            descripcion={
              <>
                Cuando una tienda sube una cotización o un comprobante, Claude lo lee y lo compara con la solicitud. Lo
                sospechoso llega a <Link to="/admin/revision">Revisión de documentos</Link>.
              </>
            }
          >
            <OpcionesTarjeta
              nombre="modo"
              valor={config.verificacion.modo}
              opciones={MODOS}
              onChange={(modo) => setConfig({ ...config, verificacion: { modo } })}
            />
            <Field label="Modelo">
              <OpcionesTarjeta
                nombre="modelo-verificacion"
                valor={config.modelos.verificacion.modelo}
                opciones={MODELOS_VERIFICACION}
                onChange={(m) => modelo("verificacion", { modelo: m })}
              />
            </Field>
          </Card>

          <Card
            titulo="Lectura de documentos de expedientes KYC"
            descripcion="Claude lee cada documento que sube el concesionario (en su enlace o por WhatsApp) y Paydesk revisa lo que encontró con las reglas del expediente."
          >
            <Field label="Modelo">
              <OpcionesTarjeta
                nombre="modelo-expedientes"
                valor={config.modelos.expedientes.modelo}
                opciones={MODELOS_EXPEDIENTES}
                onChange={(m) => modelo("expedientes", { modelo: m })}
              />
            </Field>
            <Field label="Esfuerzo" ayuda="Más esfuerzo lee con más cuidado, pero tarda más y cuesta más.">
              <select
                value={config.modelos.expedientes.effort}
                onChange={(e) => modelo("expedientes", { effort: e.target.value as EsfuerzoIA })}
              >
                <option value="low">Bajo (más rápido)</option>
                <option value="medium">Medio</option>
                <option value="high">Alto (más preciso)</option>
              </select>
            </Field>
          </Card>

          <Card
            titulo="Asistente de expedientes en WhatsApp"
            descripcion="Contesta en la Bandeja de WhatsApp a los concesionarios con expediente en curso, solo sobre su expediente: cómo va y qué le falta, qué es cada documento, su enlace, recibir documentos por el chat y pasar con una persona."
          >
            {faltaBandeja.length > 0 && (
              <Notice tono="warn">
                Para prenderlo, primero configura la <Link to="/admin/bandeja-config">Bandeja de WhatsApp</Link>: falta{" "}
                {faltaBandeja.join(" y ")}.
              </Notice>
            )}
            <Switch
              checked={config.asistente.activo}
              onChange={(activo) => setConfig({ ...config, asistente: { activo } })}
            >
              Prender el asistente. Solo contesta los mensajes que lleguen después de prenderlo.
            </Switch>
            <Field label="Modelo">
              <OpcionesTarjeta
                nombre="modelo-asistente"
                valor={config.modelos.asistente.modelo}
                opciones={MODELOS_ASISTENTE}
                onChange={(m) => modelo("asistente", { modelo: m })}
              />
            </Field>
            <Detalles resumen="Cuándo contesta y qué no hace">
              <ul>
                <li>Solo en conversaciones ligadas a un expediente (o a la tienda de un expediente) que esté en curso.</li>
                <li>
                  Solo usa los datos del expediente: no inventa plazos, fechas ni requisitos. Lo que no es del expediente no lo
                  contesta y ofrece pasar con una persona.
                </li>
                <li>
                  Ve las fotos y PDF que manda la tienda para saber qué documento es; si no está claro, pregunta antes de
                  guardarlo. El resultado de la lectura se lo dice Paydesk con textos fijos.
                </li>
                <li>
                  Se calla 12 horas cuando alguien de Aviva escribe en la conversación desde Paydesk, 24 horas cuando la tienda
                  pide hablar con una persona, y mientras alguien lo pause desde la conversación.
                </li>
                <li>Cada conversación dice en la bandeja si el asistente contesta ahí y, si no, por qué.</li>
              </ul>
            </Detalles>
          </Card>

          <BarraGuardar
            hayCambios={JSON.stringify(config) !== JSON.stringify(original)}
            guardando={guardando}
            mensaje={msg}
            onGuardar={guardar}
            onDescartar={() => {
              setConfig(original);
              setMsg(null);
            }}
          />
        </>
      )}
    </section>
  );
}
