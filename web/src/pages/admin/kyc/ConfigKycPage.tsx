import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Cargando, Notice, PageHeader, Tabs } from "../../../components/admin/ui";
import { llamar, mensajeError } from "../../../kyc/api";
import type { ConfigKyc } from "../../../kyc/tipos";
import { FormularioKyc } from "./FormularioKyc";
import { ReglasKyc, ConvenioConfigKyc, CorreosKyc } from "./ConfigKycSecciones";

/** Configuración de los expedientes KYC. Solo super admins (el backend también lo exige). */
export function ConfigKycPage() {
  const { seccion = "formulario" } = useParams<{ seccion?: string }>();
  const [config, setConfig] = useState<ConfigKyc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recargar = useCallback(async () => {
    try {
      setConfig(await llamar<ConfigKyc>("adminKycGetConfig"));
    } catch (e) {
      setError(mensajeError(e));
    }
  }, []);
  useEffect(() => {
    void recargar();
  }, [recargar]);

  const base = "/admin/kyc-config";
  return (
    <>
      <PageHeader
        titulo="Expedientes KYC"
        descripcion="Qué se le pide a cada tipo de persona, qué reglas bloquean, el convenio de ZapSign y los textos de los correos. Cada cambio queda en la bitácora."
      />
      <Tabs
        items={[
          { to: base, label: "Formulario" },
          { to: `${base}/reglas`, label: "Reglas" },
          { to: `${base}/convenio`, label: "Convenio y firmantes" },
          { to: `${base}/correos`, label: "Correos y plazos" },
        ]}
      />
      {error && <Notice tono="error">{error}</Notice>}
      {!config ? (
        <Cargando />
      ) : seccion === "reglas" ? (
        <ReglasKyc config={config} onGuardado={recargar} />
      ) : seccion === "convenio" ? (
        <ConvenioConfigKyc config={config} onGuardado={recargar} />
      ) : seccion === "correos" ? (
        <CorreosKyc config={config} onGuardado={recargar} />
      ) : (
        <FormularioKyc key={config.catalogo.version} config={config} onGuardado={recargar} />
      )}
    </>
  );
}
