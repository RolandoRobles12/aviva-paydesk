import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { LoginPage } from "./pages/LoginPage";
import { RestablecerContrasenaPage } from "./pages/RestablecerContrasenaPage";
import { ConcesionarioLayout } from "./pages/ConcesionarioLayout";
import { SolicitudesPage } from "./pages/SolicitudesPage";
import { ReportePage } from "./pages/ReportePage";
import { ValidarCodigoPage } from "./pages/ValidarCodigoPage";
import { CanceladasPage } from "./pages/CanceladasPage";
import { ValePage } from "./pages/ValePage";
import {
  AprendeGuiaRapida,
  AprendeInicio,
  AprendeLeccion,
  AprendeTiendaLayout,
  AprendeVendedorLayout,
  AyudaPublicaLayout,
} from "./pages/AprendePage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { VendedorClientes, VendedorLayout } from "./pages/VendedorPage";
import { ConocePage } from "./pages/ConocePage";
import { CURSO_VENDEDOR } from "./capacitacion/cursos";
import { RequireAuth } from "./components/RequireAuth";
import { AdminLoginPage } from "./pages/admin/AdminLoginPage";
import { SoloSuperAdmin } from "./lib/adminRol";
import { AdminLayout } from "./pages/admin/AdminLayout";
import { TiendasPage } from "./pages/admin/TiendasPage";
import { DiccionarioPage } from "./pages/admin/DiccionarioPage";
import { InicioPage } from "./pages/admin/InicioPage";
import { CancelacionPage } from "./pages/admin/CancelacionPage";
import { MetricasPage } from "./pages/admin/MetricasPage";
import { DocumentosPorTiendaPage } from "./pages/admin/DocumentosPorTiendaPage";
import { RevisionPage } from "./pages/admin/RevisionPage";
import { BitacoraPage } from "./pages/admin/BitacoraPage";
import { EstadoPage } from "./pages/admin/EstadoPage";
import { NotificacionesPage } from "./pages/admin/NotificacionesPage";
import { CorreoPage } from "./pages/admin/CorreoPage";
import { IaPage } from "./pages/admin/IaPage";
import { EtapasPage } from "./pages/admin/EtapasPage";
import { EtapaFechasPage } from "./pages/admin/EtapaFechasPage";
import { AdminsPage } from "./pages/admin/AdminsPage";
import { SolicitudesAdminPage } from "./pages/admin/SolicitudesAdminPage";
import { EtiquetasPage } from "./pages/admin/EtiquetasPage";
import { ValesPage } from "./pages/admin/ValesPage";
import { ReporteValesPage } from "./pages/admin/ReporteValesPage";
import { UsoPage } from "./pages/admin/UsoPage";
import { UsoGrabacionesPage } from "./pages/admin/UsoGrabacionesPage";
import { UsoGrabacionPage } from "./pages/admin/UsoGrabacionPage";
import { ExpedientePage } from "./pages/kyc/ExpedientePage";
import { ExpedientesKycPage } from "./pages/admin/kyc/ExpedientesKycPage";
import { ExpedienteKycPage } from "./pages/admin/kyc/ExpedienteKycPage";
import { ConfigKycPage } from "./pages/admin/kyc/ConfigKycPage";
import { BandejaPage } from "./pages/admin/BandejaPage";
import { BandejaConfigPage } from "./pages/admin/BandejaConfigPage";

function soloSuper(pagina: React.ReactNode) {
  return <SoloSuperAdmin>{pagina}</SoloSuperAdmin>;
}

/** Ligas viejas a la vista de una tienda: ahora es Solicitudes filtrada a ella. */
function SolicitudesDeTienda() {
  const { concesionarioId } = useParams<{ concesionarioId: string }>();
  return (
    <Navigate to={`/admin/solicitudes?tienda=${encodeURIComponent(concesionarioId ?? "")}`} replace />
  );
}

export function App() {
  return (
    <Routes>
      {/* Concesionario */}
      <Route path="/" element={<LoginPage />} />
      <Route path="/restablecer" element={<RestablecerContrasenaPage />} />

      {/* Cliente final: sin sesión — el token de la URL es lo que autoriza.
          Es el link que HubSpot le manda por WhatsApp. */}
      <Route path="/vale/:token" element={<ValePage />} />

      {/* Expediente KYC del concesionario: sin sesión, el token del enlace que
          le llega por correo es lo que autoriza (functions/src/http/kyc/). */}
      <Route path="/expediente/:token" element={<ExpedientePage />} />

      {/* Capacitación abierta, sin sesión: la liga que se le manda a una
          tienda antes de invitarla, y la que abren las ayudas de los
          formularios. La misma capacitación vive con sesión en
          /solicitudes/aprende, donde además guarda el avance. */}
      {/* "¿Primera vez?" del login: elige entre la guía del personal de
          tienda y la del vendedor. */}
      <Route path="/conoce" element={<ConocePage />} />

      {/* El curso del asesor de ventas, abierto: va antes que /ayuda/:leccionId.
          /ayuda/vendedores era su dirección anterior y redirige aquí. */}
      <Route path="/ayuda/vendedores/*" element={<Navigate to="/ayuda/asesores" replace />} />
      <Route
        path="/ayuda/asesores"
        element={<AyudaPublicaLayout curso={CURSO_VENDEDOR} base="/ayuda/asesores" />}
      >
        <Route index element={<AprendeInicio />} />
        <Route path=":leccionId" element={<AprendeLeccion />} />
      </Route>
      <Route path="/ayuda" element={<AyudaPublicaLayout />}>
        <Route index element={<AprendeInicio />} />
        <Route path="guia-rapida" element={<AprendeGuiaRapida />} />
        <Route path=":leccionId" element={<AprendeLeccion />} />
      </Route>
      <Route
        path="/solicitudes"
        element={
          <RequireAuth redirectTo="/">
            <ConcesionarioLayout />
          </RequireAuth>
        }
      >
        <Route index element={<SolicitudesPage />} />
        <Route path="validar" element={<ValidarCodigoPage />} />
        <Route path="canceladas" element={<CanceladasPage />} />
        <Route path="reporte" element={<ReportePage />} />
        <Route path="aprende" element={<AprendeTiendaLayout />}>
          <Route index element={<AprendeInicio />} />
          <Route path="guia-rapida" element={<AprendeGuiaRapida />} />
          <Route path=":leccionId" element={<AprendeLeccion />} />
        </Route>
      </Route>

      {/* Vendedor externo: solo consulta de etapas. Los permisos los pone
          el servidor (claim vendedorIds); esta ruta solo pinta lo que él
          manda. */}
      <Route
        path="/consulta"
        element={
          <RequireAuth redirectTo="/">
            <VendedorLayout />
          </RequireAuth>
        }
      >
        <Route index element={<VendedorClientes />} />
        <Route path="aprende" element={<AprendeVendedorLayout />}>
          <Route index element={<AprendeInicio />} />
          <Route path=":leccionId" element={<AprendeLeccion />} />
        </Route>
      </Route>

      {/* Admin */}
      <Route path="/admin" element={<AdminLoginPage />} />
      <Route
        path="/admin"
        element={
          <RequireAuth requireAdmin redirectTo="/admin">
            <AdminLayout />
          </RequireAuth>
        }
      >
        <Route path="inicio" element={<InicioPage />} />

        {/* Día a día: cualquier administrador */}
        <Route path="solicitudes" element={<SolicitudesAdminPage />} />
        <Route path="revision" element={<RevisionPage />} />
        <Route path="revision/tiendas" element={<DocumentosPorTiendaPage />} />
        <Route path="tiendas" element={<TiendasPage />} />
        {/* La vista de una tienda es la de Solicitudes, filtrada a ella. */}
        <Route path="tiendas/:concesionarioId" element={<SolicitudesDeTienda />} />
        <Route path="vales" element={<ValesPage />} />
        <Route path="reporte-vales" element={<ReporteValesPage />} />
        <Route path="metricas" element={<MetricasPage />} />
        <Route path="uso" element={<UsoPage />} />
        <Route path="uso/grabaciones" element={<UsoGrabacionesPage />} />
        <Route path="uso/grabaciones/:sesionId" element={<UsoGrabacionPage />} />
        <Route path="expedientes" element={<ExpedientesKycPage />} />
        <Route path="expedientes/:id/:seccion?" element={<ExpedienteKycPage />} />
        <Route path="bandeja/:threadId?" element={<BandejaPage />} />

        {/* Configuración: solo super admins */}
        <Route path="ia" element={soloSuper(<IaPage />)} />
        <Route path="ocr" element={<Navigate to="/admin/ia" replace />} />
        <Route path="notificaciones" element={soloSuper(<NotificacionesPage />)} />
        <Route path="correo" element={soloSuper(<CorreoPage />)} />
        <Route path="etapas" element={soloSuper(<EtapasPage />)} />
        <Route path="diccionario" element={soloSuper(<DiccionarioPage />)} />
        <Route path="etapas-fecha" element={soloSuper(<EtapaFechasPage />)} />
        <Route path="etiquetas" element={soloSuper(<EtiquetasPage />)} />
        <Route path="etapas-cancelacion" element={soloSuper(<CancelacionPage />)} />
        <Route path="administradores" element={soloSuper(<AdminsPage />)} />
        <Route path="estado" element={soloSuper(<EstadoPage />)} />
        <Route path="bitacora" element={soloSuper(<BitacoraPage />)} />
        <Route path="kyc-config/:seccion?" element={soloSuper(<ConfigKycPage />)} />
        <Route path="bandeja-config" element={soloSuper(<BandejaConfigPage />)} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
