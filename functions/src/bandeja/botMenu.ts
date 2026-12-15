/**
 * El bot de expedientes en la bandeja de WhatsApp: un menú de números, sin IA,
 * para que el concesionario pregunte el estado de su expediente, pida su enlace,
 * mande documentos por el chat o pida hablar con una persona. Es rígido a
 * propósito: solo dice lo que el expediente dice, con textos fijos.
 *
 * Este archivo son las reglas puras (qué contestar a cada mensaje y a qué paso se
 * pasa); bot.ts las ejecuta con HubSpot, Firestore y la subida de documentos.
 */

/** Un documento que el concesionario puede mandar por el chat. */
export interface DocumentoPendiente {
  slotId: string;
  nombre: string;
}

export interface ArchivoRecibido {
  fileId: string;
  nombre: string;
  tipo: "imagen" | "archivo" | "audio" | "video" | "ubicacion";
}

export type PasoBot =
  | { paso: "menu" }
  | { paso: "elegir_documento"; opciones: DocumentoPendiente[]; archivos: ArchivoRecibido[] }
  | { paso: "esperando_archivo"; documento: DocumentoPendiente; archivos: ArchivoRecibido[] };

/** Lo que el bot necesita saber del expediente para contestar. */
export interface ContextoBot {
  /** El primer nombre del contacto. */
  nombre: string;
  enlace: string;
  /** Sin tipo de persona no se sabe qué documentos aplican: se manda al formulario. */
  tienePersona: boolean;
  /** Lo que se puede mandar ahora (vacío si el expediente no acepta documentos). */
  pendientes: DocumentoPendiente[];
  /** El texto del estado (opción 1), ya armado con lo que falta. */
  estado: string;
}

/** Lo que Claude entendió de un mensaje escrito con palabras (botIntencion.ts); solo elige entre opciones fijas. */
export interface Intencion {
  tipo: "estado" | "documento" | "enlace" | "persona" | "saludo" | "otro";
  /** Con «documento»: cuál de los pendientes, si lo dijo. */
  documentoSlotId: string | null;
}

export interface MensajeEntrante {
  texto: string;
  archivos: ArchivoRecibido[];
  intencion?: Intencion | null;
}

export type AccionBot =
  | { tipo: "subir"; documento: DocumentoPendiente; archivos: ArchivoRecibido[] }
  | { tipo: "pausar" };

export interface RespuestaBot {
  textos: string[];
  siguiente: PasoBot;
  accion?: AccionBot;
}

/** Cuántos archivos se juntan para un documento (páginas o lados de la INE). */
export const MAX_ARCHIVOS_BOT = 5;

export const OPCIONES_MENU = [
  "1️⃣ Ver el estado de mi expediente",
  "2️⃣ Enviar un documento",
  "3️⃣ Recibir mi enlace del expediente",
  "4️⃣ Hablar con una persona de Aviva",
];

export function textoMenu(nombre: string, saludo: boolean): string {
  const inicio = saludo
    ? `Hola${nombre ? ` ${nombre}` : ""} 👋 Soy el asistente de Aviva para tu expediente. Responde con el número de lo que necesitas:`
    : "Responde con el número de lo que necesitas:";
  return [inicio, "", ...OPCIONES_MENU].join("\n");
}

function listaDocumentos(opciones: DocumentoPendiente[]): string {
  return [
    "¿Qué documento vas a enviar? Responde con el número:",
    "",
    ...opciones.map((d, i) => `${i + 1}. ${d.nombre}`),
    "",
    "0. Volver al menú",
  ].join("\n");
}

const pedirArchivo = (d: DocumentoPendiente) =>
  `Envía la foto o el PDF de *${d.nombre}*. Si son varias páginas (por ejemplo, los dos lados de la INE), mándalas todas y al final responde *1* para guardarlo.`;

const recibidos = (n: number, d: DocumentoPendiente) =>
  `Recibí ${n} ${n === 1 ? "archivo" : "archivos"} para *${d.nombre}*. Responde *1* para guardarlo, o manda la siguiente página.`;

const SOLO_FOTOS = "Solo puedo guardar fotos o archivos PDF. Las notas de voz y los audios no se guardan en el expediente.";

/** El número que escribió (1, «1.», «opción 2»…), o null. */
export function numeroDe(texto: string): number | null {
  const m = /^\s*(?:opci[oó]n\s*)?(\d{1,2})\s*[.)]?\s*$/i.exec(texto);
  return m ? Number(m[1]) : null;
}

export const PIDE_MENU = /^\s*(men[uú]|inicio|hola|buen[oa]s?\b.*|ayuda)\s*[!.¡]*\s*$/i;

/**
 * Si vale la pena preguntarle a Claude qué quiso decir: en el menú o al elegir
 * documento, con texto que no es un número ni «menú».
 */
export function necesitaInterpretar(paso: PasoBot, texto: string): boolean {
  const t = texto.trim();
  return paso.paso !== "esperando_archivo" && t.length >= 3 && numeroDe(t) === null && !PIDE_MENU.test(t);
}

const NUMERO_DE_INTENCION: Partial<Record<Intencion["tipo"], number>> = { estado: 1, documento: 2, enlace: 3, persona: 4 };

const guardables = (archivos: ArchivoRecibido[]) => archivos.filter((a) => a.tipo === "imagen" || a.tipo === "archivo");

/**
 * Qué contestar a un mensaje. `primero`: es el primer mensaje que el bot atiende
 * en esta conversación (saluda).
 */
export function responder(paso: PasoBot, m: MensajeEntrante, ctx: ContextoBot, primero = false): RespuestaBot {
  const texto = m.texto.trim();
  const intencion = m.intencion ?? null;
  const nuevos = guardables(m.archivos);
  // Dijo con palabras qué documento es: se va directo a ese documento.
  const elegido = intencion?.documentoSlotId ? ctx.pendientes.find((d) => d.slotId === intencion.documentoSlotId) : undefined;
  if (elegido && ctx.tienePersona && paso.paso !== "esperando_archivo") {
    const archivos = [...(paso.paso === "elegir_documento" ? paso.archivos : []), ...nuevos].slice(0, MAX_ARCHIVOS_BOT);
    return archivos.length
      ? { textos: [recibidos(archivos.length, elegido)], siguiente: { paso: "esperando_archivo", documento: elegido, archivos } }
      : { textos: [pedirArchivo(elegido)], siguiente: { paso: "esperando_archivo", documento: elegido, archivos: [] } };
  }
  // En el menú, una intención clara cuenta como su número; un saludo, como pedir el menú.
  const n = numeroDe(texto) ?? (paso.paso === "menu" && intencion ? (NUMERO_DE_INTENCION[intencion.tipo] ?? null) : null);
  const noGuardables = m.archivos.length > nuevos.length;
  const menu = (saludo = false, antes: string[] = []): RespuestaBot => ({
    textos: [...antes, textoMenu(ctx.nombre, saludo)],
    siguiente: { paso: "menu" },
  });

  // Mandaron archivos sin decir qué documento son: se guardan y se pregunta.
  if (paso.paso !== "esperando_archivo" && nuevos.length) {
    const archivos = [...(paso.paso === "elegir_documento" ? paso.archivos : []), ...nuevos].slice(0, MAX_ARCHIVOS_BOT);
    if (!ctx.tienePersona)
      return menu(false, [`Para recibir documentos primero completa tus datos en tu enlace:\n${ctx.enlace}`]);
    if (!ctx.pendientes.length)
      return menu(false, ["Recibí tu archivo, pero tu expediente no tiene documentos pendientes por ahora."]);
    if (ctx.pendientes.length === 1) {
      const documento = ctx.pendientes[0];
      return { textos: [recibidos(archivos.length, documento)], siguiente: { paso: "esperando_archivo", documento, archivos } };
    }
    return {
      textos: [`Recibí ${archivos.length === 1 ? "tu archivo" : `${archivos.length} archivos`}.`, listaDocumentos(ctx.pendientes)],
      siguiente: { paso: "elegir_documento", opciones: ctx.pendientes, archivos },
    };
  }

  if (paso.paso === "esperando_archivo") {
    if (nuevos.length) {
      const archivos = [...paso.archivos, ...nuevos];
      if (archivos.length > MAX_ARCHIVOS_BOT)
        return {
          textos: [`Ese documento lleva máximo ${MAX_ARCHIVOS_BOT} archivos. Responde *1* para guardar los primeros ${MAX_ARCHIVOS_BOT}, o *0* para cancelar.`],
          siguiente: { ...paso, archivos: archivos.slice(0, MAX_ARCHIVOS_BOT) },
        };
      return { textos: [recibidos(archivos.length, paso.documento)], siguiente: { ...paso, archivos } };
    }
    if (noGuardables) return { textos: [SOLO_FOTOS, pedirArchivo(paso.documento)], siguiente: paso };
    const confirma = n === 1 || /^\s*(listo|ya|es todo|eso es todo|guardar|guárdalo|guardalo)\s*[.!]*\s*$/i.test(texto);
    if (confirma && paso.archivos.length)
      return {
        textos: [`Guardando *${paso.documento.nombre}*… en un momento te digo cómo quedó.`],
        siguiente: { paso: "menu" },
        accion: { tipo: "subir", documento: paso.documento, archivos: paso.archivos },
      };
    if (confirma) return { textos: ["Todavía no recibo ningún archivo. " + pedirArchivo(paso.documento)], siguiente: paso };
    if (n === 0 || PIDE_MENU.test(texto)) return menu();
    return { textos: [pedirArchivo(paso.documento) + " Para volver al menú responde *0*."], siguiente: paso };
  }

  if (paso.paso === "elegir_documento") {
    if (n !== null && n >= 1 && n <= paso.opciones.length) {
      const documento = paso.opciones[n - 1];
      if (paso.archivos.length)
        return { textos: [recibidos(paso.archivos.length, documento)], siguiente: { paso: "esperando_archivo", documento, archivos: paso.archivos } };
      return { textos: [pedirArchivo(documento)], siguiente: { paso: "esperando_archivo", documento, archivos: [] } };
    }
    if (n === 0 || PIDE_MENU.test(texto)) return menu();
    if (noGuardables) return { textos: [SOLO_FOTOS, listaDocumentos(paso.opciones)], siguiente: paso };
    return { textos: ["No encontré esa opción.", listaDocumentos(paso.opciones)], siguiente: paso };
  }

  // Menú
  if (primero) {
    // Al saludar, si ya escribió una opción válida se atiende de una vez.
    if (n === null || n < 1 || n > 4) return menu(true, noGuardables ? [SOLO_FOTOS] : []);
  }
  switch (n) {
    case 1:
      return { textos: [ctx.estado, textoMenu(ctx.nombre, false)], siguiente: { paso: "menu" } };
    case 2:
      if (!ctx.tienePersona)
        return menu(false, [`Primero completa tus datos (tipo de persona y datos de la tienda) en tu enlace; después puedes mandar los documentos por aquí o desde ahí:\n${ctx.enlace}`]);
      if (!ctx.pendientes.length) return menu(false, ["Tu expediente no tiene documentos pendientes por ahora. 🙌"]);
      return { textos: [listaDocumentos(ctx.pendientes)], siguiente: { paso: "elegir_documento", opciones: ctx.pendientes, archivos: [] } };
    case 3:
      return menu(false, [`Este es tu enlace para capturar tus datos y subir tus documentos (es personal, no lo compartas):\n${ctx.enlace}`]);
    case 4:
      return {
        textos: ["Listo, una persona del equipo de Aviva te contestará por aquí en horario de oficina. Cuando quieras volver al menú, escribe *menú*."],
        siguiente: { paso: "menu" },
        accion: { tipo: "pausar" },
      };
  }
  if (intencion?.tipo === "saludo") return menu(true);
  return menu(false, noGuardables ? [SOLO_FOTOS] : ["No entendí tu mensaje. 🙂"]);
}
