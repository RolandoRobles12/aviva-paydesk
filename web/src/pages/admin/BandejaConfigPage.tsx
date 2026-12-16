import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BarraGuardar, Card, Cargando, Detalles, Field, Notice, PageHeader, Switch } from "../../components/admin/ui";
import { llamar, mensajeError } from "../../kyc/api";
import { duracion, telefonoBonito, type ConfigBandeja, type RespuestaConfig } from "../../bandeja/tipos";

/** Configuración → Bandeja de WhatsApp. Solo super admins (el backend también lo exige). */
export function BandejaConfigPage() {
  const [datos, setDatos] = useState<RespuestaConfig | null>(null);
  const [form, setForm] = useState<ConfigBandeja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);

  const cargar = useCallback(async () => {
    try {
      const r = await llamar<RespuestaConfig>("adminBandejaGetConfig");
      setDatos(r);
      setForm(r.config);
    } catch (e) {
      setError(mensajeError(e));
    }
  }, []);
  useEffect(() => {
    void cargar();
  }, [cargar]);

  const hayCambios = !!datos && !!form && JSON.stringify(datos.config) !== JSON.stringify(form);
  const set = <K extends keyof ConfigBandeja>(k: K, v: ConfigBandeja[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const cuentas = useMemo(
    () => (datos?.hubspot.cuentas.datos ?? []).filter((c) => !form?.inboxId || !c.inboxId || c.inboxId === form.inboxId),
    [datos, form?.inboxId],
  );

  async function guardar() {
    if (!form) return;
    setGuardando(true);
    setMensaje(null);
    try {
      await llamar("adminBandejaSetConfig", form);
      setMensaje({ ok: true, texto: "Configuración guardada." });
      await cargar();
    } catch (e) {
      setMensaje({ ok: false, texto: mensajeError(e) });
    } finally {
      setGuardando(false);
    }
  }

  if (error) return <Notice tono="error">{error}</Notice>;
  if (!datos || !form) return <Cargando />;
  const hs = datos.hubspot;

  return (
    <>
      <PageHeader
        titulo="Bandeja de WhatsApp"
        descripcion={
          <>
            Qué bandeja de HubSpot se muestra en <Link to="/admin/bandeja">la bandeja de Paydesk</Link> y a nombre de quién salen los mensajes. Cada cambio queda en la bitácora.
          </>
        }
      />

      {datos.faltantes.length > 0 ? (
        <Notice tono="warn" titulo="La bandeja no funciona todavía">
          Falta {datos.faltantes.join(", ")}.
        </Notice>
      ) : datos.sync.error ? (
        <Notice tono="error" titulo="La última sincronización falló">
          {datos.sync.error}
        </Notice>
      ) : datos.sync.ultimaMs ? (
        <Notice tono="ok">
          Conectada. Última sincronización hace {duracion(Date.now() - datos.sync.ultimaMs)}
          {datos.sync.pendientes ? ` · ${datos.sync.pendientes} conversación(es) por reintentar` : ""}.
        </Notice>
      ) : null}

      <Card titulo="Bandeja y número" descripcion="Las conversaciones de WhatsApp de esta bandeja de HubSpot (la de tiendas es la 425667072).">
        <Field label="Bandeja de HubSpot" htmlFor="b-inbox" ayuda={hs.bandejas.error ? `No se pudieron leer las bandejas de HubSpot (${hs.bandejas.error}). Escribe el ID: es el número que aparece en la URL de la bandeja.` : undefined}>
          {hs.bandejas.datos?.length ? (
            <select id="b-inbox" value={form.inboxId} onChange={(e) => set("inboxId", e.target.value)}>
              <option value="">Elige la bandeja</option>
              {hs.bandejas.datos.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.id})
                </option>
              ))}
            </select>
          ) : (
            <input id="b-inbox" type="text" inputMode="numeric" value={form.inboxId} onChange={(e) => set("inboxId", e.target.value.trim())} />
          )}
        </Field>
        <Field
          label="Número de WhatsApp (opcional)"
          htmlFor="b-cuenta"
          ayuda={
            hs.cuentas.error
              ? `No se pudieron leer los números de HubSpot (${hs.cuentas.error}). Escribe el ID de la cuenta del canal (channelAccountId).`
              : "Opcional. Con un número elegido, solo se muestran sus conversaciones; con «Todos», las de cualquier número de WhatsApp de la bandeja, y cada respuesta sale por el número de su conversación."
          }
        >
          {hs.cuentas.datos?.length ? (
            <select id="b-cuenta" value={form.cuentaCanalId} onChange={(e) => set("cuentaCanalId", e.target.value)}>
              <option value="">Todos los números de la bandeja</option>
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.numero ? ` · ${telefonoBonito(c.numero)}` : ""}
                  {c.activa ? "" : " (inactiva)"} ({c.id})
                </option>
              ))}
            </select>
          ) : (
            <input id="b-cuenta" type="text" inputMode="numeric" value={form.cuentaCanalId} onChange={(e) => set("cuentaCanalId", e.target.value.trim())} />
          )}
        </Field>
        <Detalles resumen="Canal">
          <Field label="ID del canal" htmlFor="b-canal" ayuda="WhatsApp es 1007 en HubSpot. No lo cambies salvo que HubSpot lo cambie.">
            <input id="b-canal" type="text" inputMode="numeric" value={form.canalId} onChange={(e) => set("canalId", e.target.value.trim())} />
          </Field>
        </Detalles>
      </Card>

      <Card titulo="Quién envía" descripcion="Todos los mensajes salen a nombre de un mismo usuario de HubSpot; Paydesk guarda quién de Aviva escribió cada uno y lo muestra en la burbuja.">
        <Field
          label="Usuario de HubSpot que envía (actor)"
          htmlFor="b-actor"
          ayuda={
            hs.actor.datos
              ? `Es ${hs.actor.datos.name ?? hs.actor.datos.id}${hs.actor.datos.email ? ` (${hs.actor.datos.email})` : ""}. Necesita acceso a la bandeja.`
              : hs.actor.error
                ? `HubSpot no reconoció ese usuario: ${hs.actor.error}`
                : "Se escribe como A-12345: «A-» y el ID del usuario de HubSpot. Necesita acceso a la bandeja."
          }
        >
          <input id="b-actor" type="text" placeholder="A-12345" value={form.remitenteActorId} onChange={(e) => set("remitenteActorId", e.target.value.trim())} />
        </Field>
        <Switch checked={form.firmar} onChange={(v) => set("firmar", v)}>
          Firmar cada mensaje con el nombre de quien lo escribe («*Ana:*» en la primera línea), para que la tienda sepa con quién habla
        </Switch>
      </Card>

      <Card
        titulo="Asistente de expedientes"
        descripcion="Contesta con IA (Claude) a los concesionarios con expediente en curso, solo sobre su expediente: cómo va y qué le falta, qué es cada documento, su enlace, recibir documentos por el chat (se leen y revisan igual que en el formulario) y pasar con una persona. Solo usa los datos del expediente: no inventa plazos ni requisitos, y lo que no es del expediente no lo contesta y ofrece pasar con una persona."
      >
        <Switch checked={form.botActivo} onChange={(v) => set("botActivo", v)}>
          Prender el asistente. Solo contesta los mensajes que lleguen después de prenderlo. (La bandeja se revisa cada minuto aunque nadie la tenga abierta, con o sin asistente, para mandar los avisos de expedientes que esperan a que la tienda escriba.)
        </Switch>
        <Detalles resumen="Cuándo contesta y cuándo se calla">
          <ul>
            <li>Solo en conversaciones ligadas a un expediente (o a la tienda de un expediente) que no esté cancelado.</li>
            <li>Se calla 12 horas cuando alguien de Aviva escribe en la conversación desde Paydesk, 24 horas cuando la tienda pide hablar con una persona, y mientras alguien lo pause desde la conversación.</li>
            <li>Ve las fotos y PDF que manda la tienda para saber qué documento es; si no está claro, pregunta antes de guardarlo. El resultado de la lectura se lo dice Paydesk con textos fijos.</li>
            <li>Cada conversación dice en la bandeja si el asistente contesta ahí y, si no, por qué.</li>
            <li>Lo que contesta queda en la conversación con el nombre «Asistente de Aviva», y lo que guarda en el expediente queda en su bitácora.</li>
          </ul>
        </Detalles>
      </Card>

      <Card titulo="Plantilla para reabrir la conversación" descripcion="Pasadas 24 horas desde el último mensaje de la tienda, WhatsApp solo acepta plantillas aprobadas, y la API de HubSpot no las envía. Paydesk llena una propiedad del contacto y un workflow de HubSpot manda la plantilla.">
        <Field label="Propiedad del contacto (nombre interno)" htmlFor="b-prop" ayuda="Vacía: la bandeja no ofrece «Enviar plantilla».">
          <input id="b-prop" type="text" placeholder="paydesk_reabrir_whatsapp" value={form.propiedadPlantilla} onChange={(e) => set("propiedadPlantilla", e.target.value.trim())} />
        </Field>
        <Detalles resumen="Cómo armar el workflow en HubSpot">
          <ol>
            <li>
              En HubSpot, crea la propiedad de contacto <code>{form.propiedadPlantilla || "paydesk_reabrir_whatsapp"}</code>, de tipo «Texto de una sola línea». Paydesk le escribe la fecha y hora en que se pidió la plantilla.
            </li>
            <li>
              Crea un workflow basado en contactos. Disparador: «{form.propiedadPlantilla || "paydesk_reabrir_whatsapp"} es conocida», con la reinscripción activada al cambiar la propiedad (si no, solo se mandaría la primera vez).
            </li>
            <li>Acción: «Enviar mensaje de WhatsApp» desde el número de tiendas, con la plantilla aprobada para retomar la conversación.</li>
            <li>Cuando la tienda contesta, la ventana de 24 horas se abre de nuevo y la bandeja deja escribir normal.</li>
          </ol>
        </Detalles>
      </Card>

      <Card titulo="Primera carga">
        <Field label="Días hacia atrás" htmlFor="b-dias" ayuda="La primera vez (o al cambiar de bandeja o número) se traen las conversaciones con actividad en estos días. Lo que ya había se da por leído.">
          <input id="b-dias" type="number" min={1} max={90} value={form.diasIniciales} onChange={(e) => set("diasIniciales", Number(e.target.value) || 1)} />
        </Field>
      </Card>

      <Card titulo="Permisos del private app de HubSpot">
        <p className="adm-field__ayuda">
          El token de Paydesk (<code>HUBSPOT_PRIVATE_APP_TOKEN</code>) necesita, además de los que ya tiene: <code>conversations.read</code>, <code>conversations.write</code>, <code>crm.objects.contacts.read</code> y <code>crm.objects.contacts.write</code> (la última, solo para la plantilla).
        </p>
      </Card>

      <BarraGuardar
        hayCambios={hayCambios}
        guardando={guardando}
        mensaje={mensaje}
        onGuardar={guardar}
        onDescartar={() => {
          setForm(datos.config);
          setMensaje(null);
        }}
      />
    </>
  );
}
