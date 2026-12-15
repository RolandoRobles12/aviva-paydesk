/**
 * Los correos que manda Paydesk, como texto y HTML. Funciones puras: se
 * prueban sin mandar nada.
 */
export interface Correo {
  asunto: string;
  texto: string;
  html: string;
  /** Archivos adjuntos (por ejemplo, el convenio firmado). Opcional. */
  adjuntos?: { nombre: string; tipo: string; contenido: Buffer }[];
}

const NOMBRE = "Aviva Paydesk";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Invitación (quien todavía no tiene contraseña) o restablecer (quien ya
 * tenía): misma liga, distinto texto. La liga es de Paydesk y dura
 * `horas` (ver firestore/ligasContrasenaRepository.ts).
 */
export function correoContrasena(p: {
  email: string;
  url: string;
  horas: number;
  tieneContrasena: boolean;
  /** Nombre de la tienda, cuando se sabe (lo manda un admin desde una tienda). */
  tienda?: string | null;
}): Correo {
  const invitacion = !p.tieneContrasena;
  const asunto = invitacion
    ? `Tu acceso a ${NOMBRE}: crea tu contraseña`
    : `Restablece tu contraseña de ${NOMBRE}`;
  const intro = invitacion
    ? `Aviva te dio acceso a Paydesk${p.tienda ? ` para ${p.tienda}` : ""} con la cuenta ${p.email}. Usa esta liga para crear tu contraseña:`
    : `Pediste cambiar la contraseña de Paydesk de la cuenta ${p.email}. Usa esta liga para crear una nueva:`;
  const boton = invitacion ? "Crear mi contraseña" : "Crear nueva contraseña";
  const vigencia = `La liga sirve una sola vez y vence en ${p.horas} horas. Si ya venció, entra a Paydesk y toca “¿Olvidaste tu contraseña?” para recibir otra.`;
  const seguridad = "Aviva nunca te va a pedir tu contraseña por teléfono, WhatsApp o correo.";
  const ignorar = invitacion
    ? "Si no esperabas este correo, puedes ignorarlo."
    : "Si no lo pediste tú, ignora este correo: tu contraseña no cambia.";

  const texto = ["Hola:", "", intro, "", p.url, "", vigencia, "", seguridad, ignorar, "", `Equipo ${NOMBRE}`].join("\n");

  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#f0f5fa;font-family:Arial,Helvetica,sans-serif;color:#1e2024">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#026149;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">${NOMBRE}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.5">
<p style="margin:0 0 12px">Hola:</p>
<p style="margin:0 0 20px">${esc(intro)}</p>
<p style="margin:0 0 20px"><a href="${esc(p.url)}" style="display:inline-block;background:#0a845b;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${boton}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#555">Si el botón no abre, copia esta liga en tu navegador:<br><a href="${esc(p.url)}" style="color:#0a845b;word-break:break-all">${esc(p.url)}</a></p>
<p style="margin:0 0 12px">${esc(vigencia)}</p>
<p style="margin:0;font-size:13px;color:#555">${esc(seguridad)} ${esc(ignorar)}</p>
</td></tr></table>
</td></tr></table></body></html>`;

  return { asunto, texto, html };
}

export function correoPrueba(enviadoPor: string): Correo {
  const texto = `Este es un correo de prueba de ${NOMBRE}, enviado por ${enviadoPor}. Si lo ves, las invitaciones y los correos para restablecer contraseña van a salir de esta cuenta.`;
  return {
    asunto: `Prueba de correo de ${NOMBRE}`,
    texto,
    html: `<!doctype html><html lang="es"><body style="font-family:Arial,Helvetica,sans-serif;color:#1e2024"><p>${esc(texto)}</p></body></html>`,
  };
}

/** Una cabecera con acentos, como la pide el estándar (RFC 2047). */
function cabecera(s: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

function base64Lineas(s: string): string {
  return Buffer.from(s, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
}

/** El mensaje completo (MIME) que recibe la API de Gmail. */
export function armarMime(de: string, para: string, correo: Correo): string {
  if (/[\r\n]/.test(para) || /[\r\n]/.test(de)) throw new Error("Dirección de correo inválida.");
  const limite = `paydesk-${Date.now().toString(36)}`;
  const alternativa = [
    `--${limite}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lineas(correo.texto),
    `--${limite}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lineas(correo.html),
    `--${limite}--`,
  ];
  const encabezados = [
    `From: ${cabecera(NOMBRE)} <${de}>`,
    `To: ${para}`,
    `Subject: ${cabecera(correo.asunto)}`,
    "MIME-Version: 1.0",
  ];
  if (!correo.adjuntos?.length) {
    return [...encabezados, `Content-Type: multipart/alternative; boundary="${limite}"`, "", ...alternativa, ""].join("\r\n");
  }
  // Con adjuntos: multipart/mixed que lleva la alternativa (texto y HTML) y luego cada archivo.
  const mixto = `${limite}-m`;
  const partes = [...encabezados, `Content-Type: multipart/mixed; boundary="${mixto}"`, "", `--${mixto}`, `Content-Type: multipart/alternative; boundary="${limite}"`, "", ...alternativa];
  for (const a of correo.adjuntos) {
    const nombre = a.nombre.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "");
    partes.push(
      `--${mixto}`,
      `Content-Type: ${a.tipo}; name="${nombre}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${nombre}"`,
      "",
      a.contenido.toString("base64").replace(/.{76}(?=.)/g, "$&\r\n"),
    );
  }
  partes.push(`--${mixto}--`, "");
  return partes.join("\r\n");
}
