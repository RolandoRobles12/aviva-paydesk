import type { ReactNode } from "react";

/** Lo que leyó Claude de un documento, legible (objetos y listas anidados incluidos). */
const ETIQUETAS: Record<string, string> = {
  tipoDetectado: "Tipo detectado", nombreCompleto: "Nombre", curp: "CURP", fechaNacimiento: "Fecha de nacimiento", vigenciaHasta: "Vigencia",
  lados: "Lados visibles", numeroDocumento: "Número / clave", rfc: "RFC", nombreORazonSocial: "Nombre o razón social",
  regimenCapital: "Régimen de capital", regimenesFiscales: "Regímenes fiscales", codigoPostal: "Código postal", domicilio: "Domicilio",
  fechaEmision: "Fecha de emisión", estatusPadron: "Estatus en el padrón", idCif: "idCIF", sentido: "Sentido", folio: "Folio", emisor: "Emisor",
  titular: "Titular", banco: "Banco", clabe: "CLABE", numeroCuenta: "Cuenta", fechaDocumento: "Fecha", razonSocial: "Razón social",
  tipoSociedad: "Tipo de sociedad", numeroEscritura: "Escritura No.", fechaEscritura: "Fecha de escritura", notario: "Notario",
  numeroNotaria: "Notaría No.", lugarNotaria: "Lugar", inscripcionRegistro: "Inscripción en el Registro Público", folioMercantil: "Folio mercantil",
  fechaInscripcion: "Fecha de inscripción", lugar: "Lugar", datosAdicionales: "Datos", socios: "Socios", propietarios: "Propietarios",
  porcentaje: "%", administracion: "Administración", administradores: "Administradores", cargo: "Cargo", apoderados: "Apoderados",
  facultades: "Facultades", ejercicio: "Ejercicio", pleitosCobranzas: "Pleitos y cobranzas", actosAdministracion: "Actos de administración",
  actosDominio: "Actos de dominio", titulosCredito: "Títulos de crédito", otorgarPoderes: "Otorgar poderes", poderdante: "Poderdante",
  limitaciones: "Limitaciones", fecha: "Fecha", firmante: "Firmante", tieneFirma: "Tiene firma", nivelesDebajoDirector: "Niveles debajo del Director",
  puestos: "Puestos", numero: "Número", descripcion: "Descripción", nombres: "Nombres", fechas: "Fechas", nombre: "Nombre",
  senalesAlteracion: "Señales de alteración", observaciones: "Observaciones", nacionalidad: "Nacionalidad", municipio: "Municipio",
  entidadFederativa: "Estado", actividadesEconomicas: "Actividades económicas", actividad: "Actividad",
  paginasFaltantes: "Páginas faltantes", constitucion: "Escritura constitutiva que cita", objetoIncluyeMateriales: "El objeto incluye materiales para la construcción",
};

function valor(v: unknown): ReactNode {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Sí" : "No";
  if (Array.isArray(v)) {
    if (!v.length) return "—";
    if (v.every((x) => typeof x !== "object")) return v.join(", ");
    return (
      <ul>
        {v.map((x, i) => (
          <li key={i}>
            <DatosExtraidos datos={x as Record<string, unknown>} />
          </li>
        ))}
      </ul>
    );
  }
  if (typeof v === "object") return <DatosExtraidos datos={v as Record<string, unknown>} />;
  return String(v);
}

export function DatosExtraidos({ datos }: { datos: Record<string, unknown> }) {
  return (
    <dl className="adm-datos">
      {Object.entries(datos)
        .filter(([k]) => k !== "legible")
        .map(([k, v]) => (
          <div key={k} style={{ display: "contents" }}>
            <dt>{ETIQUETAS[k] ?? k}</dt>
            <dd>{valor(v)}</dd>
          </div>
        ))}
    </dl>
  );
}
