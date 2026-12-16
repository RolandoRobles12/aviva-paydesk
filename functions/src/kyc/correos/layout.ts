import { env } from "../../config/env";

/**
 * Shared layout of every email. Nobody builds HTML by hand: a template gives plain
 * values and renderEmail escapes them, lays them out (one column, mobile first) and
 * writes the plain-text part from the same fields. Adapted from aviva-recruiting
 * (functions/src/email/emailLayout.ts); colors are the Aviva design tokens.
 */
const C = {
  text: "#1E2024",
  secondary: "#525252",
  link: "#026149",
  white: "#FFFFFF",
  page: "#F0F5FA",
  border: "#D3DAE0",
  darkPage: "#1E2024",
  darkCard: "#292C30",
  darkBorder: "#4B535E",
  darkText: "#F0F5FA",
  darkSecondary: "#D3DAE0",
  darkLink: "#81E5B1",
  darkButton: "#43D18F",
};

export type NoticeTone = "info" | "success" | "warning" | "error";
const TONES: Record<NoticeTone, { bg: string; text: string; bar: string }> = {
  info: { bg: "#E6F5FA", text: "#103663", bar: "#1B5B96" },
  success: { bg: "#DEFCE9", text: "#014739", bar: "#026149" },
  warning: { bg: "#FFFAD6", text: "#784B08", bar: "#AB770F" },
  error: { bg: "#F7E3E3", text: "#662424", bar: "#A83939" },
};

const FONT = "Fustat,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const type = (weight: number, size: number, lineHeight: string) =>
  `font-family:${FONT};font-size:${size}px;line-height:${lineHeight};font-weight:${weight};`;

export interface EmailParts {
  subject: string;
  preheader: string;
  title: string;
  contextLine?: string;
  greetingName?: string;
  intro: string;
  summary?: {
    rows?: Array<{ label: string; value: string }>;
    listTitle?: string;
    list?: string[];
    note?: string;
  };
  cta?: { label: string; url: string; action: string };
  notices?: Array<{ label: string; tone: NoticeTone; text: string }>;
}

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** https only (http for localhost, the emulator), no credentials. Throws otherwise. */
export function safeUrl(raw: string): string {
  const url = new URL(raw);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) || url.username || url.password) {
    throw new Error(`Enlace no permitido en un correo: ${raw}`);
  }
  return url.toString();
}

const paragraphs = (t: string) =>
  t
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
const body = (html: string) =>
  `<p class="t-main" style="margin:0 0 16px;${type(400, 16, "1.5")}color:${C.text};">${html}</p>`;

function ctaHtml(label: string, url: string): string {
  const href = esc(url);
  return `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:360px;margin:8px auto 16px;">
  <tr><td align="center" bgcolor="${C.link}" class="btn-td" style="border-radius:28px;background:${C.link};">
    <a href="${href}" class="btn-a" style="display:block;padding:16px 24px;${type(700, 16, "24px")}color:${C.white};text-decoration:none;">${esc(label)}</a>
  </td></tr>
</table>
<p class="t-sec" style="margin:0 0 4px;${type(400, 14, "1.5")}color:${C.secondary};">Si el botón no abre, copia y pega este enlace:</p>
<p style="margin:0 0 24px;${type(400, 14, "1.5")}word-break:break-all;"><a href="${href}" class="t-link" style="color:${C.link};text-decoration:underline;">${href}</a></p>`;
}

function summaryHtml(s: NonNullable<EmailParts["summary"]>): string {
  const rows = (s.rows ?? [])
    .map(
      (r) =>
        `<p style="margin:0 0 2px;${type(400, 14, "1.5")}color:${C.secondary};">${esc(r.label)}</p><p style="margin:0 0 12px;${type(700, 16, "1.5")}color:${C.text};">${esc(r.value)}</p>`,
    )
    .join("");
  const list = s.list?.length
    ? `${s.listTitle ? `<p style="margin:0 0 4px;${type(700, 16, "1.5")}color:${C.text};">${esc(s.listTitle)}</p>` : ""}<ul style="margin:0 0 12px;padding-left:20px;${type(400, 16, "1.5")}color:${C.text};">${s.list.map((i) => `<li style="margin:0 0 4px;">${esc(i)}</li>`).join("")}</ul>`
    : "";
  const note = s.note
    ? `<p style="margin:0;${type(400, 14, "1.5")}color:${C.secondary};">${esc(s.note)}</p>`
    : "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 24px;"><tr><td bgcolor="${C.page}" style="background:${C.page};border-radius:12px;padding:16px 16px 4px;">${rows}${list}${note}</td></tr></table>`;
}

function noticeHtml(n: NonNullable<EmailParts["notices"]>[number]): string {
  const t = TONES[n.tone];
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 16px;"><tr><td bgcolor="${t.bg}" style="background:${t.bg};border-left:4px solid ${t.bar};border-radius:8px;padding:12px 16px;${type(400, 14, "1.5")}color:${t.text};"><strong>${esc(n.label)}:</strong> ${esc(n.text)}</td></tr></table>`;
}

const DARK_CSS = `:root { color-scheme: light dark; }
@media (prefers-color-scheme: dark) {
  .bg-page { background:${C.darkPage} !important; }
  .bg-card, .bg-foot { background:${C.darkCard} !important; border-color:${C.darkBorder} !important; }
  .t-main { color:${C.darkText} !important; }
  .t-sec { color:${C.darkSecondary} !important; }
  .t-link { color:${C.darkLink} !important; }
  .btn-td { background:${C.darkButton} !important; }
  .btn-a { color:${C.darkPage} !important; }
}`;

export function renderEmail(parts: EmailParts): { html: string; text: string } {
  const cta = parts.cta ? { ...parts.cta, url: safeUrl(parts.cta.url) } : undefined;
  const year = new Date().getFullYear();
  // A PNG (email clients don't show SVG) of the same lockup as the app bar: the white
  // Aviva wordmark and "Paydesk" on the brand green. Built from web/public/aviva-logo.svg.
  // ?v=: Gmail caches each image URL through its proxy, broken fetches included; bump
  // it when the file changes. The file is served by Hosting: deploy it with the web.
  const logo = `${env.payDeskBaseUrl}/aviva-paydesk-logo.png?v=2`;
  const greeting =
    parts.greetingName === undefined
      ? ""
      : body(`Hola${parts.greetingName ? ` ${esc(parts.greetingName)}` : ""},`);
  const intro = paragraphs(parts.intro)
    .map((p) => body(esc(p).replace(/\r?\n/g, "<br>")))
    .join("");
  const summaryAfter = !!parts.summary?.list?.length;
  const summary = parts.summary ? summaryHtml(parts.summary) : "";

  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(parts.subject)}</title><style>${DARK_CSS}</style></head>
<body class="bg-page" bgcolor="${C.page}" style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${C.page};opacity:0;">${esc(parts.preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="bg-page" bgcolor="${C.page}" style="background:${C.page};"><tr><td align="center" style="padding:12px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="bg-card" bgcolor="${C.white}" style="max-width:600px;background:${C.white};border:1px solid ${C.border};border-radius:16px;overflow:hidden;">
  <tr><td bgcolor="${C.link}" style="background:${C.link};padding:12px 24px;"><img src="${esc(logo)}" width="186" height="46" alt="Aviva Paydesk" style="display:block;border:0;width:186px;height:46px;${type(700, 20, "1.25")}color:${C.white};"></td></tr>
  <tr><td class="bg-card" bgcolor="${C.white}" style="background:${C.white};padding:24px;">
    <h1 class="t-main" style="margin:0 0 ${parts.contextLine ? "4px" : "16px"};${type(700, 24, "1.25")}color:${C.text};">${esc(parts.title)}</h1>
    ${parts.contextLine ? `<p class="t-sec" style="margin:0 0 16px;${type(400, 16, "1.5")}color:${C.secondary};">${esc(parts.contextLine)}</p>` : ""}
    ${greeting}${intro}${summaryAfter ? "" : summary}${cta ? ctaHtml(cta.label, cta.url) : ""}${summaryAfter ? summary : ""}${(parts.notices ?? []).map(noticeHtml).join("")}
  </td></tr>
  <tr><td class="bg-foot" bgcolor="${C.page}" style="background:${C.page};padding:20px 24px;">
    <p class="t-sec" style="margin:0 0 12px;${type(400, 14, "1.5")}color:${C.secondary};">Si tienes dudas, responde a este correo y te ayudamos.</p>
    <p class="t-sec" style="margin:0;${type(400, 14, "1.5")}color:${C.secondary};">Aviva · Alianza Construrama<br>© ${year} Aviva</p>
  </td></tr>
</table></td></tr></table></body></html>`;

  const lines: string[] = [parts.title];
  if (parts.contextLine) lines.push(parts.contextLine);
  lines.push("");
  if (parts.greetingName !== undefined)
    lines.push(`Hola${parts.greetingName ? ` ${parts.greetingName}` : ""},`, "");
  lines.push(...paragraphs(parts.intro).flatMap((p) => [p, ""]));
  const sum: string[] = [];
  if (parts.summary) {
    for (const r of parts.summary.rows ?? []) sum.push(`${r.label}: ${r.value}`);
    if (parts.summary.list?.length) {
      if (parts.summary.listTitle) sum.push(parts.summary.listTitle);
      sum.push(...parts.summary.list.map((i) => `  - ${i}`));
    }
    if (parts.summary.note) sum.push(parts.summary.note);
    sum.push("");
  }
  const ctaText = cta ? [`Para ${cta.action}, abre este enlace:`, cta.url, ""] : [];
  lines.push(...(summaryAfter ? [...ctaText, ...sum] : [...sum, ...ctaText]));
  for (const n of parts.notices ?? []) lines.push(`${n.label.toUpperCase()}: ${n.text}`, "");
  lines.push(
    "-- ",
    "Si tienes dudas, responde a este correo y te ayudamos.",
    "Aviva · Alianza Construrama",
    `© ${year} Aviva`,
  );
  return { html, text: `${lines.join("\n")}\n` };
}
