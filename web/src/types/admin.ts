/** A store as shown in the admin catalog. */
export interface AdminConcesionario {
  concesionarioId: string;
  /** Raw HubSpot Kiosco value, e.g. `#0046 - TEQ CR`. Shown so the team can match rows against HubSpot. */
  kiosco: string;
  nombre: string;
  numero: string | null;
  /** Emails invited to sign in to this store. */
  usuarios: string[];
  /** Vendedores externos: solo consultan en qué etapa van los clientes. */
  vendedores: string[];
  /** Per-store rollout cutoff (ISO date), or null to follow the global one. */
  rolloutDesde: string | null;
  /** Tienda de prueba: opera igual, pero no cuenta en métricas, reportes ni pendientes. */
  prueba?: boolean;
}

/** Logical field name → HubSpot internal property name. */
export type FieldDictionary = Record<string, string>;

/** Logical field name → display label shown to a concesionario. Cosmetic only. */
export type FieldLabels = Record<string, string>;

/** Stage-date field → ordered list of extra HubSpot properties to check, beyond the field dictionary's own — first non-empty wins. */
export type StageDateProperties = Record<string, string[]>;

/** Una etapa del avance de un crédito. Las `base` se calculan con campos conocidos; las personalizadas, con una propiedad de fecha de HubSpot. */
export interface EtapaConfig {
  id: string;
  label: string;
  tipo: "base" | "personalizada";
  propiedad?: string;
}

/** Super: todo, incluida configuración y administradores. Operador: el día a día. */
export type AdminRol = "super" | "operador";

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string | null;
  rol: AdminRol;
  /** Epoch millis. */
  grantedAt: number;
  grantedByEmail: string | null;
}

export interface AdminAuditEntry {
  uid: string;
  email: string;
  action: "granted" | "revoked" | "role_changed";
  rol: AdminRol | null;
  performedByEmail: string | null;
  /** Epoch millis. */
  at: number;
}
