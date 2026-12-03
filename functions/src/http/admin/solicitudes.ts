import { onCall, HttpsError } from "firebase-functions/v2/https";
import { assertAdmin } from "../../auth/adminGuard";
import { dealsCollection } from "../../firestore/dealsRepository";
import { listConcesionarios } from "../../firestore/concesionariosRepository";
import { getFieldLabels } from "../../firestore/fieldLabelsRepository";
import { getEtapas } from "../../firestore/etapasRepository";
import { getOrigenDisposicion } from "../../firestore/disposicionConfigRepository";
import { getVerificacionesDeDeals } from "../../firestore/verificacionesRepository";
import { getRollout, resolveRolloutForStore } from "../../firestore/rolloutRepository";
import type { PayDeskDeal } from "../../types/deal";

/**
 * Todas las solicitudes de todas las tiendas, para /admin/solicitudes: la
 * vista general donde Aviva da seguimiento (quién espera validar el código,
 * quién no ha subido el comprobante, cuáles están listas para desembolso).
 * La misma pantalla, filtrada a una tienda, es la que antes era "Ver
 * solicitudes" de cada tienda, así que no hay dos listas que mantener.
 *
 * Los cancelados no vienen: no hay seguimiento que darles. El filtrado se
 * hace en el navegador, igual que en el portal de la tienda, para que
 * cambiar de filtro sea inmediato.
 *
 * La verificación de cada documento vive aparte y no viene aquí (serían dos
 * lecturas más por solicitud): la pide `adminVerificacionesSolicitudes`
 * solo para las filas en pantalla.
 */
export const adminListSolicitudes = onCall(
  { region: "us-central1", memory: "1GiB", timeoutSeconds: 120 },
  async (request) => {
    assertAdmin(request);

    const [dealsSnap, concesionarios, labels, rollout, etapas, origenDisposicion] =
      await Promise.all([
        dealsCollection().get(),
        listConcesionarios(),
        getFieldLabels(),
        getRollout(),
        getEtapas(),
        getOrigenDisposicion(),
      ]);

    // Sin `where`: un `cancelado != true` dejaría fuera a los deals que no
    // tienen el campo, que son casi todos.
    const deals = dealsSnap.docs
      .filter((d) => d.get("cancelado") !== true)
      .map((d) => {
      // `actualizadoEn` es un Timestamp de Firestore y no le sirve a la tabla.
        const { actualizadoEn: _omit, ...deal } = d.data() as PayDeskDeal & { actualizadoEn?: unknown };
        return { ...deal, dealId: d.id };
      });

    return {
      deals,
      tiendas: concesionarios.map((c) => ({
        concesionarioId: c.concesionarioId,
        nombre: c.nombre,
        numero: c.numero,
        usuarios: c.usuarios ?? [],
        // Sus solicitudes vienen, pero no cuentan en los pendientes (ver concesionario/prueba.ts).
        prueba: c.prueba === true,
        // Lo que separa lo que se le pide a la tienda de lo histórico.
        rolloutDesde: resolveRolloutForStore(rollout, c.rolloutDesde),
      })),
      labels,
      etapas,
      origenDisposicion,
    };
  },
);

const MAX_VERIFICACIONES = 60;

/** La verificación de los documentos de las solicitudes en pantalla. */
export const adminVerificacionesSolicitudes = onCall<{ dealIds?: string[] }>(
  { region: "us-central1" },
  async (request) => {
    assertAdmin(request);
    const ids = Array.isArray(request.data?.dealIds)
      ? [...new Set(request.data.dealIds.filter((x): x is string => typeof x === "string" && !!x))]
      : [];
    if (ids.length > MAX_VERIFICACIONES) {
      throw new HttpsError("invalid-argument", `Máximo ${MAX_VERIFICACIONES} solicitudes.`);
    }
    const mapa = await getVerificacionesDeDeals(ids);
    return {
      verificaciones: Object.fromEntries(
        ids.map((id) => [
          id,
          {
            cotizacion: mapa.get(`${id}_cotizacion`)?.verificacion ?? null,
            comprobante: mapa.get(`${id}_comprobante`)?.verificacion ?? null,
          },
        ]),
      ),
    };
  },
);
