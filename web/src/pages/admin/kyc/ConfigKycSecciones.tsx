import { useState } from "react";
import { Link } from "react-router-dom";
import { BarraGuardar, Card, Field, Notice, Switch } from "../../../components/admin/ui";
import { llamar, mensajeError } from "../../../kyc/api";
import type { ConfigKyc, ContratoConfig } from "../../../kyc/tipos";

type Props = { config: ConfigKyc; onGuardado: () => Promise<void> };
type Mensaje = { ok: boolean; texto: string } | null;

/** Guarda con una función admin y deja el resultado para la barra de guardar. */
function useGuardar(onGuardado: () => Promise<void>) {
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<Mensaje>(null);
  async function guardar(fn: string, datos: object, ok: string) {
    setGuardando(true);
    setMensaje(null);
    try {
      await llamar(fn, datos);
      setMensaje({ ok: true, texto: ok });
      await onGuardado();
    } catch (e) {
      setMensaje({ ok: false, texto: mensajeError(e) });
    } finally {
      setGuardando(false);
    }
  }
  return { guardando, mensaje, guardar };
}

type Nivel = "error" | "aviso";
/** Las reglas de functions/src/kyc/reglas con su nivel por defecto. Al agregar una regla, agrégala aquí. */
const REGLAS: { grupo: string; items: { id: string; etiqueta: string; nivel: Nivel }[] }[] = [
  {
    grupo: "Datos capturados",
    items: [
      { id: "rfc_valido", etiqueta: "RFC con formato válido para el tipo de persona", nivel: "error" },
      { id: "curp_valida", etiqueta: "CURP válida (dígito verificador)", nivel: "error" },
      { id: "rfc_curp", etiqueta: "RFC y CURP con los mismos 10 primeros caracteres", nivel: "aviso" },
      { id: "clabe_valida", etiqueta: "CLABE válida (dígito verificador)", nivel: "error" },
      { id: "banco_coincide", etiqueta: "El banco escrito corresponde a la CLABE", nivel: "error" },
      { id: "porcentajes", etiqueta: "Los porcentajes de los socios suman 100 %", nivel: "aviso" },
      { id: "propietario_real", etiqueta: "Hay al menos un socio con 25 % o más", nivel: "aviso" },
    ],
  },
  {
    grupo: "Opinión de cumplimiento y constancia fiscal",
    items: [
      { id: "opinion_cumplimiento.opinion_positiva", etiqueta: "La opinión es positiva", nivel: "error" },
      { id: "opinion_cumplimiento.antiguedad", etiqueta: "Opinión de menos de 3 meses", nivel: "error" },
      { id: "opinion_cumplimiento.por_vencer", etiqueta: "Opinión vence en menos de 15 días", nivel: "aviso" },
      { id: "opinion_cumplimiento.rfc_coincide", etiqueta: "RFC de la opinión coincide", nivel: "error" },
      { id: "constancia_fiscal.antiguedad", etiqueta: "Constancia de menos de 3 meses", nivel: "error" },
      { id: "constancia_fiscal.por_vencer", etiqueta: "Constancia vence en menos de 15 días", nivel: "aviso" },
      { id: "constancia_fiscal.rfc_coincide", etiqueta: "RFC de la constancia coincide", nivel: "error" },
      { id: "constancia_fiscal.estatus_padron", etiqueta: "Estatus ACTIVO en el padrón", nivel: "error" },
      { id: "constancia_fiscal.giro", etiqueta: "Giro registrado en el SAT de materiales para la construcción", nivel: "aviso" },
    ],
  },
  {
    grupo: "Comprobantes",
    items: [
      { id: "comprobante_domicilio.antiguedad", etiqueta: "Comprobante de domicilio de máximo 3 meses", nivel: "error" },
      { id: "comprobante_domicilio.por_vencer", etiqueta: "Comprobante de domicilio vence en menos de 15 días", nivel: "aviso" },
      { id: "comprobante_bancario.clabe_coincide", etiqueta: "La CLABE del comprobante coincide", nivel: "error" },
      { id: "comprobante_bancario.titular_cuenta", etiqueta: "La cuenta está a nombre de quien firma", nivel: "error" },
    ],
  },
  {
    grupo: "Identificaciones y persona moral",
    items: [
      { id: "ine_titular.vigencia", etiqueta: "INE del titular vigente", nivel: "error" },
      { id: "ine_representante.vigencia", etiqueta: "INE del representante vigente", nivel: "error" },
      { id: "ine_representante.ine_reverso", etiqueta: "INE con frente y reverso", nivel: "error" },
      { id: "ine_representante.nombre_coincide", etiqueta: "Nombre de la INE del representante coincide", nivel: "aviso" },
      { id: "acta_constitutiva.inscripcion_rpp", etiqueta: "Acta inscrita en el Registro Público", nivel: "aviso" },
      { id: "poder_representante.facultades", etiqueta: "El poder incluye actos de administración", nivel: "aviso" },
      { id: "acta_constitutiva.es_asamblea", etiqueta: "Lo subido como acta es la constitutiva, no una asamblea", nivel: "aviso" },
      { id: "acta_constitutiva.paginas_faltantes", etiqueta: "El acta viene completa (sin páginas faltantes)", nivel: "aviso" },
      { id: "acta_constitutiva.objeto_social", etiqueta: "El objeto social incluye la venta de materiales para la construcción", nivel: "aviso" },
      { id: "poder_representante.paginas_faltantes", etiqueta: "El poder viene completo (sin páginas faltantes)", nivel: "aviso" },
      { id: "declaracion_propietarios.firma", etiqueta: "Declaración de propietarios firmada", nivel: "error" },
    ],
  },
];

/** Legal decide qué regla bloquea (error), cuál solo avisa y cuál se apaga. */
export function ReglasKyc({ config, onGuardado }: Props) {
  const [o, setO] = useState(config.reglas);
  const { guardando, mensaje, guardar } = useGuardar(onGuardado);
  return (
    <>
      <Notice>
        Un <strong>error</strong> pone el expediente en rojo y se le muestra al concesionario para que lo corrija; un <strong>aviso</strong> lo pone en amarillo para que
        Legal lo revise. El concesionario siempre puede enviar con observaciones; Legal decide.
      </Notice>
      {REGLAS.map((g) => (
        <Card key={g.grupo} titulo={g.grupo}>
          {g.items.map((r) => (
            <div key={r.id} className="adm-fila">
              <div className="adm-fila__principal">
                <span>{r.etiqueta}</span>
                <span className="adm-fila__acciones">
                  <select
                    aria-label={r.etiqueta}
                    value={o[r.id] ?? ""}
                    onChange={(e) =>
                      setO((x) => {
                        const n = { ...x };
                        if (e.target.value) n[r.id] = e.target.value as "error";
                        else delete n[r.id];
                        return n;
                      })
                    }
                  >
                    <option value="">Por defecto ({r.nivel})</option>
                    <option value="error">Error (bloquea)</option>
                    <option value="aviso">Aviso</option>
                    <option value="apagada">Apagada</option>
                  </select>
                </span>
              </div>
            </div>
          ))}
        </Card>
      ))}
      <BarraGuardar
        hayCambios={JSON.stringify(o) !== JSON.stringify(config.reglas)}
        guardando={guardando}
        mensaje={mensaje}
        onGuardar={() => guardar("adminKycSetReglas", { overrides: o }, "Reglas guardadas.")}
        onDescartar={() => setO(config.reglas)}
      />
    </>
  );
}

const AUTH: { id: ContratoConfig["authMode"]; label: string }[] = [
  { id: "assinaturaTela-tokenEmail", label: "Firma en pantalla + código por correo" },
  { id: "assinaturaTela", label: "Solo firma en pantalla" },
  { id: "tokenEmail", label: "Solo código por correo" },
  { id: "assinaturaTela-tokenSms", label: "Firma en pantalla + código por SMS" },
  { id: "tokenSms", label: "Solo código por SMS" },
];

export function ConvenioConfigKyc({ config, onGuardado }: Props) {
  const [c, setC] = useState<ContratoConfig>(config.contrato);
  const contrato = useGuardar(onGuardado);
  const set = <K extends keyof ContratoConfig>(k: K, v: ContratoConfig[K]) => setC((x) => ({ ...x, [k]: v }));
  const setFirmante = (i: number, campo: "nombre" | "email" | "cargo", v: string) =>
    set(
      "firmantesAviva",
      c.firmantesAviva.map((f, j) => (j === i ? { ...f, [campo]: v } : f)),
    );

  return (
    <>
      <Card titulo="ZapSign">
        <Field label="Ambiente" ayuda="Simulado no llama a ZapSign: sirve para probar todo el flujo. Sandbox no tiene validez legal.">
          <select value={c.ambiente} onChange={(e) => set("ambiente", e.target.value as ContratoConfig["ambiente"])}>
            <option value="simulado">Simulado (sin ZapSign)</option>
            <option value="sandbox">Sandbox (pruebas)</option>
            <option value="produccion">Producción</option>
          </select>
        </Field>
        <Field label="Plantilla del convenio estándar" ayuda="En ZapSign: Modelos → abre la plantilla → el token de la URL.">
          <input type="text" className="adm-mono" value={c.plantillas.estandar} onChange={(e) => set("plantillas", { ...c.plantillas, estandar: e.target.value.trim() })} />
        </Field>
        <Field label="Plantilla del MODELO 2.0 (tablet)">
          <input type="text" className="adm-mono" value={c.plantillas.tablet} onChange={(e) => set("plantillas", { ...c.plantillas, tablet: e.target.value.trim() })} />
        </Field>
        <Field label="Cómo se identifican los firmantes" ayuda="Para los firmantes que se agregan después del primero; el del primero se configura en la plantilla de ZapSign.">
          <select value={c.authMode} onChange={(e) => set("authMode", e.target.value as ContratoConfig["authMode"])}>
            {AUTH.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <Switch checked={c.ordenFirmas} onChange={(v) => set("ordenFirmas", v)}>
          Firmar en orden: primero el concesionario, después Aviva
        </Switch>
        <Switch checked={c.correosZapSign} onChange={(v) => set("correosZapSign", v)}>
          Que ZapSign mande los enlaces de firma (si no, salen del correo de Paydesk)
        </Switch>
        <Field label="Carpeta en ZapSign">
          <input type="text" value={c.carpetaZapSign} onChange={(e) => set("carpetaZapSign", e.target.value)} />
        </Field>
        <Field label="Lugar de firma por defecto" ayuda="Se usa si el concesionario no capturó municipio y estado.">
          <input type="text" value={c.lugarFirmaDefault} onChange={(e) => set("lugarFirmaDefault", e.target.value)} />
        </Field>
      </Card>
      <Card titulo="Firmantes de Aviva" descripcion="El apoderado que firma todos los convenios (el texto del convenio menciona a Salvador Hernández Díaz de León).">
        {!c.firmantesAviva.length && <Notice tono="warn">Agrega al menos un firmante de Aviva para poder enviar convenios.</Notice>}
        {c.firmantesAviva.map((f, i) => (
          <div key={i} className="adm-fila">
            <div className="adm-campos-3">
              <Field label="Nombre" htmlFor={`firmante-${i}-nombre`}>
                <input id={`firmante-${i}-nombre`} type="text" value={f.nombre} onChange={(e) => setFirmante(i, "nombre", e.target.value)} />
              </Field>
              <Field label="Correo" htmlFor={`firmante-${i}-email`}>
                <input id={`firmante-${i}-email`} type="email" value={f.email} onChange={(e) => setFirmante(i, "email", e.target.value)} />
              </Field>
              <Field label="Cargo" htmlFor={`firmante-${i}-cargo`}>
                <input id={`firmante-${i}-cargo`} type="text" value={f.cargo ?? ""} onChange={(e) => setFirmante(i, "cargo", e.target.value)} />
              </Field>
            </div>
            <div className="adm-fila__principal">
              <span className="adm-fila__acciones">
                <button
                  type="button"
                  className="adm-btn adm-btn--peligro adm-btn--chico"
                  onClick={() => set("firmantesAviva", c.firmantesAviva.filter((_, j) => j !== i))}
                >
                  Quitar firmante
                </button>
              </span>
            </div>
          </div>
        ))}
        <button
          type="button"
          className="adm-btn adm-btn--secundario adm-btn--chico"
          onClick={() => set("firmantesAviva", [...c.firmantesAviva, { nombre: "Salvador Hernández Díaz de León", email: "", cargo: "Representante legal" }])}
        >
          + Agregar firmante
        </button>
      </Card>
      <BarraGuardar
        hayCambios={JSON.stringify(c) !== JSON.stringify(config.contrato)}
        guardando={contrato.guardando}
        mensaje={contrato.mensaje}
        onGuardar={() => contrato.guardar("adminKycSetConvenio", { contrato: c }, "Convenio y firmantes guardados.")}
        onDescartar={() => setC(config.contrato)}
      />
    </>
  );
}

const NOMBRES: Record<string, string> = {
  invitacion: "Invitación al concesionario",
  observaciones: "Documentos por corregir",
  recordatorio: "Recordatorio",
  vence_antes_de_firmar: "Documentos que vencen antes de la firma",
  firma: "Enlace de firma",
  firmado: "Convenio firmado",
  por_vencer: "Documentos por vencer",
};

export function CorreosKyc({ config, onGuardado }: Props) {
  const [textos, setTextos] = useState(config.correos.overrides);
  const [plazos, setPlazos] = useState(config.general);
  const correos = useGuardar(onGuardado);
  const general = useGuardar(onGuardado);
  return (
    <>
      <Notice>
        Los correos salen de la cuenta conectada en <Link to="/admin/correo">Correo de Paydesk</Link>. Los avisos internos (expediente por revisar, convenio firmado) llegan
        por Slack: actívalos en <Link to="/admin/notificaciones">Avisos en Slack</Link>.
      </Notice>
      <Card
        titulo="Plazos"
        pie={
          <button type="button" className="adm-btn adm-btn--primario" disabled={general.guardando} onClick={() => general.guardar("adminKycSetGeneral", plazos, "Plazos guardados.")}>
            Guardar plazos
          </button>
        }
      >
        <Field label="Vigencia del enlace del concesionario (días)">
          <input type="number" min={1} className="adm-input-corto" value={plazos.diasVigenciaLink} onChange={(e) => setPlazos((x) => ({ ...x, diasVigenciaLink: Number(e.target.value) }))} />
        </Field>
        <Field label="Recordatorio cada (días)" ayuda="0 para no mandar recordatorios.">
          <input type="number" min={0} className="adm-input-corto" value={plazos.diasRecordatorio} onChange={(e) => setPlazos((x) => ({ ...x, diasRecordatorio: Number(e.target.value) }))} />
        </Field>
        <Field label="Avisar documentos por vencer con (días de anticipación)">
          <input type="number" min={1} className="adm-input-corto" value={plazos.diasAvisoVencimiento} onChange={(e) => setPlazos((x) => ({ ...x, diasAvisoVencimiento: Number(e.target.value) }))} />
        </Field>
        {general.mensaje && <Notice tono={general.mensaje.ok ? "ok" : "error"}>{general.mensaje.texto}</Notice>}
      </Card>
      <Card titulo="Textos de los correos" descripcion="Puedes cambiar el asunto y el primer párrafo. Usa {nombre} y {tienda}. Vacío usa el texto de fábrica.">
        {Object.keys(config.correos.defaults).map((k) => (
          <div key={k} className="adm-fila">
            <h3 className="adm-fila__titulo">{NOMBRES[k] ?? k}</h3>
            <Field label="Asunto">
              <input
                type="text"
                placeholder={config.correos.defaults[k].subject}
                value={textos[k]?.subject ?? ""}
                onChange={(e) => setTextos((t) => ({ ...t, [k]: { ...t[k], subject: e.target.value } }))}
              />
            </Field>
            <Field label="Párrafo">
              <textarea
                rows={4}
                placeholder={config.correos.defaults[k].intro}
                value={textos[k]?.bodyText ?? ""}
                onChange={(e) => setTextos((t) => ({ ...t, [k]: { ...t[k], bodyText: e.target.value } }))}
              />
            </Field>
          </div>
        ))}
      </Card>
      <BarraGuardar
        hayCambios={JSON.stringify(textos) !== JSON.stringify(config.correos.overrides)}
        guardando={correos.guardando}
        mensaje={correos.mensaje}
        onGuardar={() => correos.guardar("adminKycSetCorreos", { correos: textos }, "Textos guardados.")}
        onDescartar={() => setTextos(config.correos.overrides)}
      />
    </>
  );
}
