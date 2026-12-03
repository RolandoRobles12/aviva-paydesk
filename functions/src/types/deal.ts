/** Estatus shown for the "Cotización" and "Comprobante de entrega" columns (section 5.1). */
export type UploadStatus = "pendiente" | "completado";

/**
 * Shape of a `paydesk_deals/{dealId}` Firestore document (section 7).
 * Field values are already translated from HubSpot's raw property strings
 * into the types the frontend needs (dates as ISO strings, numbers as
 * numbers) by hubspot/deals.ts.
 *
 * `concesionarioId` is the opaque, URL-safe id derived from the deal's
 * Kiosco value (see concesionario/identity.ts); `kiosco` keeps the raw
 * HubSpot value for traceability. The page groups deals by
 * `concesionarioId` so a store sees every one of their clients'
 * solicitudes in a single table (one page per concesionario, not one page
 * per deal).
 */
/** Un documento en espera de (o rechazado por) un administrador. Ver hubspot/uploads.ts. */
export interface RevisionDocumento {
  /** `aprobando`: un administrador la tomó y se está aplicando (ver tomarRevision). */
  estado: "pendiente" | "aprobando" | "rechazado";
  /** Dónde vive el archivo en Storage, para aplicarlo si se aprueba. */
  storagePath: string;
  fileName: string;
  mimeType: string | null;
  /** Lo que la tienda capturó junto con el archivo (fechas, monto, firma). */
  capturado: Record<string, string>;
  subidoEn: string;
  comentario?: string;
  resueltoPor?: string;
  resueltoEn?: string;
  /**
   * La tienda la mandó a revisión ella misma ("Solicitar verificación
   * manual") después de varios rechazos automáticos, porque cree que el
   * documento sí es correcto.
   */
  solicitudManual?: boolean;
}

export interface PayDeskDeal {
  dealId: string;
  concesionarioId: string | null;
  /**
   * `dealstage` de HubSpot. Se guarda para poder saber que un crédito se
   * canceló: HubSpot es la fuente de verdad de eso, y la única señal es el
   * cambio de etapa (confirmado con el negocio — no hay cancelación sin
   * movimiento de etapa).
   */
  dealstage: string | null;
  /**
   * Si el crédito ya no existe, calculado al sincronizar contra la lista
   * de etapas de cancelación.
   *
   * Se guarda ya resuelto en vez de dejar que el frontend compare ids
   * porque la tabla de la tienda se alimenta de un listener directo a
   * Firestore: mandarle los ids de etapa al cliente sería filtrar
   * configuración interna y, peor, dejar la regla viviendo en dos lados.
   */
  cancelado: boolean;
  kiosco: string | null;
  cliente: string | null;
  fechaSolicitud: string | null; // ISO date
  montoAprobado: number | null;
  /** Date the deal entered the KYC pipeline stage in HubSpot — not a status label. */
  estatusKyc: string | null; // ISO date

  cotizacionEstatus: UploadStatus;
  cotizacionUrl: string | null;
  cotizacionFechaEntregaAcordada: string | null; // ISO date
  cotizacionMontoTotalCompra: number | null;

  creditoLiberadoFecha: string | null; // ISO date
  /**
   * La fecha que muestra la columna "Disposición del crédito", ya
   * resuelta según el origen configurado en /admin/etapas (ver
   * vale/disposicion.ts): la de Paydesk o la de HubSpot. Las dos crudas
   * se guardan aparte para poder cambiar de origen sin perder ninguna.
   */
  disposicionCreditoFecha: string | null; // ISO date
  /** Cuándo la tienda confirmó la disposición del vale en la caja. */
  disposicionPaydeskFecha?: string | null; // ISO
  /** Cuándo el deal entró a la etapa de disposición en HubSpot. Ausente en deals sin sincronizar desde este cambio. */
  disposicionHubspotFecha?: string | null; // ISO

  comprobanteEntregaEstatus: UploadStatus;
  comprobanteUrl: string | null;
  comprobanteFechaEntrega: string | null; // ISO date
  comprobanteFirmaClienteConfirmada: boolean | null;

  desembolsoFecha: string | null; // ISO

  /**
   * Ruta en Storage del documento vigente. "Ver archivo" pide una liga
   * temporal a partir de ella (http/getArchivoUrl.ts). Ausente en deals de
   * antes de este cambio, que todavía guardan una URL en `cotizacionUrl` /
   * `comprobanteUrl` hasta correr la migración (adminMigrarLigasArchivos).
   *
   * El resultado de la verificación NO vive aquí: este documento lo lee la
   * tienda directo de Firestore. Ver firestore/verificacionesRepository.ts.
   */
  cotizacionPath?: string | null;
  comprobantePath?: string | null;
  /**
   * Documento subido que la verificación marcó como sospechoso y espera a
   * un administrador (`pendiente`), o que un administrador rechazó
   * (`rechazado`). `null`/ausente cuando no hay nada en revisión.
   */
  cotizacionRevision?: RevisionDocumento | null;
  comprobanteRevision?: RevisionDocumento | null;
  /**
   * Rechazos automáticos seguidos del documento (ver hubspot/uploads.ts).
   * Al llegar a RECHAZOS_PARA_REVISION_MANUAL la tienda puede pedir que
   * una persona lo revise. Vuelve a 0 en cuanto un documento se acepta o
   * queda en revisión. Ausente = 0.
   */
  cotizacionRechazosAuto?: number;
  comprobanteRechazosAuto?: number;

  /**
   * Fecha (ISO) de cada etapa personalizada que el admin definió, por id de
   * etapa. Ausente en deals sincronizados antes de existir las etapas
   * personalizadas: el frontend lo trata como "sin fecha".
   */
  etapasExtra?: Record<string, string | null>;

  /** Cuándo entró el deal a la etapa de cancelación, según HubSpot. */
  canceladoFecha: string | null; // ISO date
  /**
   * Qué alcanzó a pasar con el vale antes de que el crédito muriera.
   *
   * Es la única distinción honesta entre "cancelado" y "expirado": la
   * expiración no tiene etapa propia en HubSpot, así que Paydesk no puede
   * saber el motivo. Lo que sí sabe de cierto es si el cliente llegó al
   * mostrador — y eso responde mejor la pregunta:
   *
   * - `nunca-leido` — nadie escaneó el vale. El cliente no llegó.
   * - `leido-sin-usar` — llegó, y algo falló en la caja. Este caso no lo
   *   capturaba ninguna de las dos etiquetas y es el más revelador.
   * - `utilizado` — alcanzó a disponer antes de la cancelación; hay
   *   material entregado.
   * - `sin-vale` — el crédito murió antes de que se emitiera vale.
   *
   * Se resuelve al cancelar y ya no cambia: un vale cancelado no se puede
   * volver a usar.
   */
  valeResumen: "nunca-leido" | "leido-sin-usar" | "utilizado" | "sin-vale" | null;

  actualizadoEn: FirebaseFirestore.Timestamp;
  creadoEn: FirebaseFirestore.Timestamp;
}

/**
 * Shape of a `paydesk_concesionarios/{concesionarioId}` document — one per
 * Construrama store, created automatically the first time a deal for that
 * Kiosco syncs. Holds the store's display name and who can sign in to it.
 *
 * Identity itself lives in Firebase Auth (email/password) plus
 * `paydesk_concesionario_users/{uid}`, which is the reverse index (uid →
 * every store that uid can see) that custom claims are computed from —
 * see concesionario/userSync.ts. `usuarios` here is only the forward
 * direction (this store's invited emails), edited from the admin catalog.
 */
export interface PayDeskConcesionario {
  concesionarioId: string;
  /** Raw HubSpot Kiosco value, e.g. `#0046 - TEQ CR`. Internal, never shown to the store. */
  kiosco: string;
  /**
   * Store name shown to the concesionario. Seeded from the Kiosco value
   * (`Construrama TEQ`) and overridable from the admin catalog with the
   * store's real name.
   */
  nombre: string;
  /** Store number from the Kiosco option, e.g. `0046`. */
  numero: string | null;

  /** Emails invited to sign in to this store, lowercased. A store can have more than one. */
  usuarios: string[];

  /**
   * Tienda de prueba (un kiosco de pruebas): opera igual, pero sus datos no
   * cuentan en métricas ni reportes. Ver concesionario/prueba.ts.
   */
  prueba?: boolean;

  /**
   * Vendedores de esta tienda, en minúsculas: personal que solo vende y
   * entra a dar seguimiento a los clientes aprobados (monto y etapa), sin
   * subir documentos ni usar la caja. Un correo que es vendedor no puede
   * tener acceso completo en ninguna tienda, y al revés.
   */
  vendedores?: string[];

  /**
   * This store's own rollout cutoff (ISO date), when it went live in a
   * different wave than the rest. Null falls back to the global date —
   * see firestore/rolloutRepository.ts.
   */
  rolloutDesde?: string | null;

  actualizadoEn: FirebaseFirestore.Timestamp;
  creadoEn: FirebaseFirestore.Timestamp;
}

/** The subset of a concesionario that is safe to send to a client. */
export interface PayDeskConcesionarioPublico {
  concesionarioId: string;
  nombre: string;
  numero: string | null;
}

/**
 * Un deal tal como sale del mapeo de HubSpot: sin los campos que pone
 * Firestore (`creadoEn`, `actualizadoEn`) y sin `cancelado`, que se
 * resuelve al guardar contra la lista de etapas de cancelación —
 * dealsRepository es el único que sabe esa lista, y así el mapeo no tiene
 * que volverse asíncrono para consultarla.
 */
export type DealSincronizado = Omit<
  PayDeskDeal,
  "actualizadoEn" | "creadoEn" | "cancelado" | "valeResumen"
>;
