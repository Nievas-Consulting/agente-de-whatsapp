import { createHash } from "node:crypto";
import { extraerDelPayload } from "../payload";
import { normalizarTelefono, telefonoValido } from "../../telefono";
import { abrirConversacion, leerConversacion } from "./estado";
import { TEXTO_DE_LA_FALLA_FINAL, atenderTurno, conLaConversacion, type DependenciasMotor, type ResultadoTurno } from "./motor";
import type { Consulta, DefinicionAgente } from "./tipos";

/**
 * LA ENTRADA DEL CANAL: lo que pasa entre que ManyChat (o n8n) manda un mensaje y el motor
 * corre un turno. Tres problemas del canal, resueltos en Postgres (sin exigir Redis):
 *
 * 1. DUPLICADOS. ManyChat y n8n reintentan (el mismo "hola" puede llegar dos veces en segundos). Cada
 *    evento entra a `ag_entradas` con su id único; el segundo choca contra el UNIQUE y se descarta.
 *    ⚠️ ManyChat NO manda un id confiable (su `key` es el mismo para todo el contacto): el id lo
 *    genera el nodo de normalización de n8n (`n8n/canal-entrada.json`) y viaja como `id_evento`.
 *    Sin id, se cae a la huella del texto en 60 s, como `webhook.ts`, que es más débil.
 *
 * 2. MENSAJES SEGUIDOS. En WhatsApp la gente escribe "hola" / "una consulta" / "mi hija…": sin
 *    juntar, son tres respuestas. Cada mensaje se guarda, se espera `esperaMs` y, si al despertar
 *    hay uno más nuevo de la misma persona, este se calla: el último junta todos y responde una
 *    vez. La espera se cuenta desde el ÚLTIMO mensaje y se calibra con las pausas
 *    reales del cliente (`medirEsperaDelCanal`). El chat WEB y la sala van sin espera.
 *    Como los mensajes quedan en la base, un reinicio en medio de la espera no los pierde:
 *    `entradasHuerfanas` los encuentra y `procesarHuerfana` les da su turno.
 *
 * 3. AUDIO E IMAGEN. Llegan como URL (ManyChat pone la URL de manybot-files en el texto). Se
 *    reconocen por el FORMATO del canal (no es interpretar a la persona) y pasan por un
 *    `LectorDeAdjuntos` (transcripción, descripción) que el proyecto enchufa. Todo vuelve como
 *    texto al mismo camino: el motor y la verificación no saben si vino escrito o hablado.
 *
 * Y una regla de base: si la conversación la tomó una persona (`estado = 'humano'`), el mensaje
 * se guarda pero el agente no contesta.
 */

export type Adjunto = { tipo: "audio" | "imagen" | "archivo" | "sticker"; url: string; mime?: string };

export type EventoCanal = {
  /**
   * ⚠️ Un id que identifique al MENSAJE en el proveedor (message_id de Meta, mid de Instagram). NUNCA un
   * uuid que n8n genera en cada llegada: ManyChat dispara la automatización con el cuerpo idéntico del
   * mensaje anterior cuando llega un sticker o una tarjeta de contacto, y con un id nuevo por llegada
   * esa repetición entra como mensaje nuevo y se contesta dos veces.
   * Si el proveedor no da id (ManyChat en WhatsApp), se manda null: dedupe por huella y `esEco`.
   */
  idEvento: string | null;
  canal: string;
  contactoRef: string;
  /** El id de la persona en el proveedor (subscriber_id de ManyChat): portón, aviso, relectura. */
  suscriptorRef?: string | null;
  texto: string;
  adjuntos: Adjunto[];
};

/** Transcribe un audio o describe una imagen. null = no se pudo (se le dice al modelo, honesto). */
export type LectorDeAdjuntos = (a: Adjunto) => Promise<string | null>;

const EXT_AUDIO = /\.(ogg|oga|opus|mp3|m4a|wav|aac|amr)(\?|$)/i;
const EXT_IMAGEN = /\.(jpe?g|png|webp|gif|heic)(\?|$)/i;
const ES_URL_SOLA = /^https?:\/\/\S+$/i;

export function tipoDeAdjunto(url: string, mime?: string): Adjunto["tipo"] {
  // Un sticker de WhatsApp por ManyChat es un .webp: es una reacción, no una foto.
  if (/manybot-files/i.test(url) && /\.webp(\?|$)/i.test(url)) return "sticker";
  if (mime?.startsWith("audio/") || EXT_AUDIO.test(url)) return "audio";
  if (mime?.startsWith("image/") || EXT_IMAGEN.test(url)) return "imagen";
  return "archivo";
}

/**
 * Del payload al evento. Acepta el "Full Contact Data" de ManyChat (vía `extraerDelPayload`, la
 * misma tolerancia de `webhook.ts`) y el formato ya normalizado por n8n
 * (`{ id_evento, contacto_ref, texto, adjuntos: [{ url, tipo? }] }`).
 */
export function extraerEvento(b: Record<string, any>, canal = "whatsapp"): EventoCanal {
  const base = extraerDelPayload(b);
  const tel = normalizarTelefono(base.telefono);
  const contactoRef = String(b?.contacto_ref ?? (telefonoValido(tel) ? tel : base.idSuscriptor) ?? "");
  const idEvento = b?.id_evento ?? b?.event_id ?? b?.message_id ?? b?.mid ?? null;

  const adjuntos: Adjunto[] = [];
  for (const a of Array.isArray(b?.adjuntos) ? b.adjuntos : []) {
    if (a?.url) adjuntos.push({ url: String(a.url), tipo: a.tipo ?? tipoDeAdjunto(String(a.url), a.mime), mime: a.mime });
  }
  for (const k of ["attachment_url", "media_url"]) {
    if (typeof b?.[k] === "string" && b[k]) adjuntos.push({ url: b[k], tipo: tipoDeAdjunto(b[k]) });
  }
  let texto = base.texto;
  // ManyChat: un audio o una foto llegan como la URL sola en `last_input_text`.
  if (ES_URL_SOLA.test(texto) && (/manybot-files/i.test(texto) || EXT_AUDIO.test(texto) || EXT_IMAGEN.test(texto))) {
    adjuntos.push({ url: texto, tipo: tipoDeAdjunto(texto) });
    texto = "";
  }
  const suscriptorRef = b?.subscriber_id ?? b?.suscriptor_ref ?? base.idSuscriptor ?? null;
  return { idEvento: idEvento ? String(idEvento) : null, canal, contactoRef, suscriptorRef: suscriptorRef ? String(suscriptorRef) : null, texto, adjuntos };
}

const huella = (e: EventoCanal) =>
  createHash("sha256").update(`${e.canal}|${e.contactoRef}|${e.texto}|${e.adjuntos.map((a) => a.url).join(",")}`).digest("hex").slice(0, 32);

/** Guarda el evento. Duplicado = mismo id de evento (o, sin id, misma huella en 60 s). */
export async function recibirEvento(
  q: Consulta,
  e: EventoCanal,
  o: { esPrueba?: boolean } = {},
): Promise<{ estado: "duplicado"; respuesta?: string } | { estado: "recibido"; entradaId: number; conversacionId: number }> {
  const conversacionId = await abrirConversacion(q, e.canal, e.contactoRef, { ...o, suscriptorRef: e.suscriptorRef ?? null });
  let id = e.idEvento;
  if (!id) {
    const h = huella(e);
    const previa = await q(
      `SELECT 1 FROM ag_entradas WHERE conversacion_id = $1 AND id_evento LIKE $2 AND recibida_en > now() - interval '60 seconds'`,
      [conversacionId, `sin-id:${h}:%`],
    );
    if (previa.length) return { estado: "duplicado" };
    id = `sin-id:${h}:${Date.now()}`;
  }
  const [fila] = await q<{ id: number }>(
    `INSERT INTO ag_entradas (id_evento, conversacion_id, texto, adjuntos) VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (id_evento) DO NOTHING RETURNING id`,
    [id, conversacionId, e.texto, JSON.stringify(e.adjuntos)],
  );
  if (!fila) {
    // Un reintento del canal: si ESTE evento fue el que cerró su tanda y ya tiene respuesta, se
    // devuelve la misma (como webhook.ts), porque probablemente la llamada original se cortó y no
    // salió nada. Si era uno de los juntados, null: la respuesta la trajo el último.
    const [previa] = await q<{ respuesta: string | null }>(
      `SELECT t.respuesta FROM ag_entradas e JOIN ag_turnos t ON t.id = e.turno_id
        WHERE e.id_evento = $1 AND e.id = (SELECT max(id) FROM ag_entradas WHERE turno_id = e.turno_id)`,
      [id],
    );
    return previa?.respuesta ? { estado: "duplicado", respuesta: previa.respuesta } : { estado: "duplicado" };
  }
  return { estado: "recibido", entradaId: fila.id, conversacionId };
}

/** ¿Este es el último mensaje que llegó de la persona? Si no, el más nuevo se encarga. */
export async function esLaUltima(q: Consulta, conversacionId: number, entradaId: number): Promise<boolean> {
  const [f] = await q<{ ultima: number }>(`SELECT max(id) AS ultima FROM ag_entradas WHERE conversacion_id = $1`, [conversacionId]);
  return Number(f?.ultima) === entradaId;
}

/** Toma, de una vez y atómicamente, todo lo que la persona mandó y nadie contestó todavía. */
export async function tomarTanda(q: Consulta, conversacionId: number) {
  const filas = await q<{ id: number; texto: string; adjuntos: Adjunto[]; intentos: number }>(
    `UPDATE ag_entradas SET tomada_en = now(), intentos = intentos + 1 WHERE conversacion_id = $1 AND tomada_en IS NULL
     RETURNING id, texto, adjuntos, intentos`,
    [conversacionId],
  );
  return filas.sort((a, b) => a.id - b.id);
}

/** Junta la tanda en un texto. Los adjuntos pasan por el lector; si no se pudieron leer, se dice. */
export async function textoDeLaTanda(
  tanda: { texto: string; adjuntos: Adjunto[] }[],
  leer?: LectorDeAdjuntos,
): Promise<string> {
  const partes: string[] = [];
  for (const e of tanda) {
    if (e.texto) partes.push(e.texto);
    for (const a of e.adjuntos ?? []) {
      let leido: string | null = null;
      try {
        leido = leer ? await leer(a) : null;
      } catch {
        leido = null;
      }
      if (a.tipo === "sticker") { partes.push("[mandó un sticker]"); continue; }
      const que = a.tipo === "audio" ? "un audio" : a.tipo === "imagen" ? "una imagen" : "un archivo";
      partes.push(leido ? `[${que}] ${leido}` : `[mandó ${que} que no se pudo abrir]`);
    }
  }
  return partes.join("\n");
}

/** Intentos de darle turno a una tanda antes de dejarla con error para una persona. */
export const MAX_INTENTOS = 3;

export type ResultadoEntrada =
  | { accion: "duplicado"; respuesta?: string }
  /** sticker / eco: una reacción o algo que no es texto, sin una pregunta nuestra esperando: no se contesta. */
  | { accion: "juntado" | "sin_tanda" | "humano" | "ocupada" | "sticker" | "eco" }
  | { accion: "respondido"; respuesta: string; turno: ResultadoTurno };

async function turnoDeLaTanda(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  conversacionId: number,
  leer?: LectorDeAdjuntos,
): Promise<ResultadoEntrada> {
  const r = await conLaConversacion(dep.q, conversacionId, async (): Promise<ResultadoEntrada> => {
    const conv = await leerConversacion(dep.q, conversacionId);
    if (conv?.estado === "humano") {
      // La conversación la tiene una persona: se guarda lo que llegó y el agente no habla.
      const tanda = await tomarTanda(dep.q, conversacionId);
      for (const e of tanda) {
        await dep.q(`INSERT INTO ag_mensajes (conversacion_id, direccion, texto, meta) VALUES ($1, 'entrante', $2, $3::jsonb)`,
          [conversacionId, e.texto, JSON.stringify({ adjuntos: e.adjuntos, sin_agente: "humano" })]);
      }
      return { accion: "humano" };
    }
    const tanda = await tomarTanda(dep.q, conversacionId);
    if (!tanda.length) return { accion: "sin_tanda" };
    const texto = await textoDeLaTanda(tanda, leer);
    const [{ inicio }] = await dep.q<{ inicio: Date }>(`SELECT now() AS inicio`);
    let turno: ResultadoTurno;
    try {
      turno = await atenderTurno(agente, dep, { conversacionId, texto });
    } catch (e: any) {
      // El turno se cayó. Los mensajes vuelven a quedar sin tomar para que el barrido de huérfanas
      // les dé otro turno: salvo dos casos, donde reintentar es peor que no contestar:
      //   · el turno ya EJECUTÓ una acción: otro turno la repetiría (otro pedido, otro aviso);
      //   · ya se intentó MAX_INTENTOS veces: falla siempre igual y cada intento paga el modelo.
      // En los dos queda `error` en la entrada, a la vista del monitor (verificador, 2da pasada).
      const [hizo] = await dep.q(
        `SELECT 1 FROM ag_operaciones WHERE conversacion_id = $1 AND tipo = 'accion'
            AND estado IN ('ejecutando', 'ejecutada') AND COALESCE(ejecutada_en, creada_en) >= $2 LIMIT 1`,
        [conversacionId, inicio],
      );
      const falla = String(e?.message ?? e);
      // Se cierran con error: toda la tanda si el turno ejecutó algo (reintentarla repetiría la
      // acción); si no, SOLO los mensajes que ya agotaron sus intentos. Los nuevos que se juntaron
      // con ellos ("hola? me contestás?") vuelven a quedar sin tomar y tienen su propio turno: no
      // se los lleva puestos el mensaje que falla siempre (verificador, 3ra pasada).
      const cerrar = hizo ? tanda : tanda.filter((x) => x.intentos >= MAX_INTENTOS);
      const reintentar = tanda.filter((x) => !cerrar.includes(x));
      const motivo = hizo ? "el turno se cayó después de ejecutar una acción: lo mira una persona"
        : `el turno falló ${MAX_INTENTOS} veces: ${falla}`;
      if (cerrar.length) {
        await dep.q(`UPDATE ag_entradas SET error = $2 WHERE id = ANY($1::int[])`, [cerrar.map((x) => x.id), motivo]);
      }
      if (reintentar.length) {
        await dep.q(`UPDATE ag_entradas SET tomada_en = NULL, error = $2 WHERE id = ANY($1::int[])`, [reintentar.map((x) => x.id), falla]);
      }
      // "Lo mira una persona" tiene que ser verdad: se avisa al equipo (si hay derivación) y queda
      // a la vista en `entradasConError` para el monitor. Sin esto, la persona espera y nadie sabe.
      if (cerrar.length && dep.derivar) {
        try {
          const conv = await leerConversacion(dep.q, conversacionId);
          await dep.derivar({ conversacionId, motivo: "⚠️ el agente no pudo contestar: " + motivo, esPrueba: !!conv?.es_prueba });
        } catch { /* el aviso es mejor esfuerzo; el error queda en la entrada igual */ }
      }
      throw e;
    }
    if (turno.fuente === "falla") return fallaDelTurno(agente, dep, conversacionId, tanda, turno);
    await dep.q(`UPDATE ag_entradas SET turno_id = $2, error = NULL WHERE id = ANY($1::int[])`, [tanda.map((e) => e.id), turno.turnoId]);
    return { accion: "respondido", respuesta: turno.respuesta, turno };
  });
  return r ?? { accion: "ocupada" };
}

/**
 * ⭐ LA FALLA TÉCNICA, del lado del canal ("ningún .catch(log) pelado en el camino de una
 * persona: el error cuenta en /salud y le contesta algo"). El motor ya le dio a la persona el aviso
 * honesto (una vez) y dejó el turno como `falla`. Aquí:
 *   · los mensajes vuelven a quedar sin tomar: el barrido (o el próximo mensaje) les da otro turno;
 *   · al MAX_INTENTOS, se cierran con error, se avisa al equipo y, si el aviso salió, la persona recibe
 *     el respaldo derivado (lo que se le prometió, "te contesto por acá", lo cumple una persona).
 */
async function fallaDelTurno(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  conversacionId: number,
  tanda: { id: number; intentos: number }[],
  turno: ResultadoTurno,
): Promise<ResultadoEntrada> {
  const falla = "falla técnica: " + (turno.detalle.error ?? "el modelo no contestó");
  const agotada = tanda.some((x) => x.intentos >= MAX_INTENTOS);
  if (!agotada) {
    await dep.q(`UPDATE ag_entradas SET tomada_en = NULL, error = $2 WHERE id = ANY($1::int[])`, [tanda.map((x) => x.id), falla]);
    // El reintento vuelve a guardar lo que dijo la persona: el del turno fallido se saca del historial
    // (el turno queda, con su entrada y su error, para /salud).
    await dep.q(`DELETE FROM ag_mensajes WHERE turno_id = $1 AND direccion = 'entrante'`, [turno.turnoId]);
    return { accion: "respondido", respuesta: turno.respuesta, turno };
  }
  const motivo = `el turno falló ${MAX_INTENTOS} veces (${falla})`;
  await dep.q(`UPDATE ag_entradas SET error = $2, turno_id = $3 WHERE id = ANY($1::int[])`, [tanda.map((x) => x.id), motivo, turno.turnoId]);
  // Si no hay a quién pasarla, se cierra honesto: lo que se prometió ("la estoy reintentando") no se cumple solo.
  let respuesta = turno.respuesta;
  let cerrado = false;
  if (dep.derivar) {
    try {
      const conv = await leerConversacion(dep.q, conversacionId);
      const r = await dep.derivar({ conversacionId, motivo: "⚠️ el agente no pudo contestar: " + motivo, esPrueba: !!conv?.es_prueba });
      if (r.ok && agente.textos.respaldo_derivado) {
        respuesta = agente.textos.respaldo_derivado;
        await dep.q(`INSERT INTO ag_mensajes (conversacion_id, turno_id, direccion, texto, meta) VALUES ($1, $2, 'saliente', $3, $4::jsonb)`,
          [conversacionId, turno.turnoId, respuesta, JSON.stringify({ fuente: "respaldo", operaciones_afirmadas: [], entrega: "pendiente", derivacion: r.evidencia ?? null })]);
        cerrado = true;
      }
    } catch { /* el error queda en la entrada igual, a la vista del monitor */ }
  }
  if (!cerrado) {
    respuesta = TEXTO_DE_LA_FALLA_FINAL;
    await dep.q(`INSERT INTO ag_mensajes (conversacion_id, turno_id, direccion, texto, meta) VALUES ($1, $2, 'saliente', $3, $4::jsonb)`,
      [conversacionId, turno.turnoId, respuesta, JSON.stringify({ fuente: "falla", operaciones_afirmadas: [], entrega: "pendiente" })]);
  }
  return { accion: "respondido", respuesta, turno };
}

/** ¿El último mensaje del agente espera una respuesta? (una pregunta, o un resumen para confirmar). */
async function esperaRespuesta(q: Consulta, conversacionId: number): Promise<boolean> {
  const [m] = await q<{ texto: string; confirma: boolean }>(
    `SELECT texto, jsonb_array_length(COALESCE(meta->'pide_confirmacion', '[]'::jsonb)) > 0 AS confirma
       FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente' ORDER BY id DESC LIMIT 1`,
    [conversacionId],
  );
  return !!m && (m.confirma || /[?¿]\s*\S{0,3}\s*$/u.test(m.texto.trim()));
}

/**
 * ¿Esta llegada es el ECO del mensaje anterior? ManyChat dispara la automatización con el cuerpo
 * idéntico del mensaje anterior cuando llega un sticker o una tarjeta de contacto (comportamiento
 * de ManyChat). Señal: el mismo texto que la entrada anterior, fuera de la ventana de
 * reintento (60 s) y dentro de 30 min, y esa anterior YA tuvo respuesta. Si no la tuvo, no es un eco:
 * es la persona insistiendo ("hola?") y se atiende.
 */
async function esEco(q: Consulta, conversacionId: number, entradaId: number, e: EventoCanal): Promise<boolean> {
  if (!e.texto || e.adjuntos.length) return false;
  const [prev] = await q<{ texto: string; seg: number; contestada: boolean }>(
    `SELECT p.texto, extract(epoch FROM now() - p.recibida_en)::float8 AS seg,
            EXISTS (SELECT 1 FROM ag_mensajes m WHERE m.conversacion_id = p.conversacion_id AND m.direccion = 'saliente'
                     AND m.creado_en >= p.recibida_en) AS contestada
       FROM ag_entradas p WHERE p.conversacion_id = $1 AND p.id < $2 ORDER BY p.id DESC LIMIT 1`,
    [conversacionId, entradaId],
  );
  const n = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  return !!prev && n(prev.texto) === n(e.texto) && prev.seg > 60 && prev.seg < 30 * 60 && prev.contestada;
}

/** Un sticker o un eco: si no hay una pregunta nuestra esperando, se guarda y no se contesta. */
async function reaccionSinContenido(q: Consulta, conversacionId: number, entradaId: number, e: EventoCanal): Promise<"sticker" | "eco" | null> {
  const soloSticker = !e.texto && e.adjuntos.length > 0 && e.adjuntos.every((a) => a.tipo === "sticker");
  const eco = !soloSticker && (await esEco(q, conversacionId, entradaId, e));
  if (!soloSticker && !eco) return null;
  // Había una pregunta nuestra esperando: pasa al modelo TAL CUAL. Un "sí" igual al "sí" anterior puede ser
  // una confirmación real (reescribirlo como "sticker" se comía la confirmación).
  if (await esperaRespuesta(q, conversacionId)) return null;
  await q(`UPDATE ag_entradas SET tomada_en = now() WHERE id = $1`, [entradaId]);
  await q(`INSERT INTO ag_mensajes (conversacion_id, direccion, texto, meta) VALUES ($1, 'entrante', $2, $3::jsonb)`,
    [conversacionId, soloSticker ? "[sticker]" : e.texto, JSON.stringify({ sin_agente: soloSticker ? "sticker" : "eco", adjuntos: e.adjuntos })]);
  return soloSticker ? "sticker" : "eco";
}

/**
 * El camino completo de un mensaje del canal. Lo llama la ruta (n8n → app). Devuelve la
 * respuesta para que n8n la mande por ManyChat, o por qué no hay respuesta en ESTA llamada.
 */
export async function procesarEvento(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  evento: EventoCanal,
  o: {
    esperaMs?: number;
    /**
     * La espera se reinicia con cada mensaje, pero con TOPE (65 s reiniciada, tope 2 min): a
     * quien escribe cada 50 s durante cinco minutos no se lo deja sin respuesta hasta que pare. Pasado el
     * tope desde el primer mensaje sin contestar, contesta el que llega aunque no sea el último. Default 120 s.
     */
    topeEsperaMs?: number;
    dormir?: (ms: number) => Promise<void>;
    leerAdjunto?: LectorDeAdjuntos;
    esPrueba?: boolean;
  } = {},
): Promise<ResultadoEntrada> {
  const r = await recibirEvento(dep.q, evento, { esPrueba: o.esPrueba });
  if (r.estado === "duplicado") return { accion: "duplicado", respuesta: r.respuesta };
  const reaccion = await reaccionSinContenido(dep.q, r.conversacionId, r.entradaId, evento);
  if (reaccion) return { accion: reaccion };
  const espera = o.esperaMs ?? 0;
  if (espera > 0) await (o.dormir ?? ((ms) => new Promise<void>((res) => setTimeout(res, ms))))(espera);
  if (!(await esLaUltima(dep.q, r.conversacionId, r.entradaId))) {
    const tope = o.topeEsperaMs ?? 120_000;
    const [f] = await dep.q<{ seg: number | null }>(
      `SELECT extract(epoch FROM now() - min(recibida_en))::float8 AS seg FROM ag_entradas WHERE conversacion_id = $1 AND tomada_en IS NULL`,
      [r.conversacionId],
    );
    if (espera <= 0 || !(f?.seg != null && f.seg * 1000 >= tope)) return { accion: "juntado" };
  }
  return turnoDeLaTanda(agente, dep, r.conversacionId, o.leerAdjunto);
}

/** Conversaciones con mensajes sin tomar hace más de `segundos` (un reinicio a mitad de la espera). */
export async function entradasHuerfanas(q: Consulta, segundos: number): Promise<number[]> {
  const filas = await q<{ conversacion_id: number }>(
    `SELECT DISTINCT conversacion_id FROM ag_entradas
      WHERE tomada_en IS NULL AND recibida_en < now() - ($1 || ' seconds')::interval`,
    [String(segundos)],
  );
  return filas.map((f) => f.conversacion_id);
}

/** Le da su turno a una conversación huérfana. Para un cron (n8n, cada minuto). */
export const procesarHuerfana = (agente: DefinicionAgente, dep: DependenciasMotor, conversacionId: number, leer?: LectorDeAdjuntos) =>
  turnoDeLaTanda(agente, dep, conversacionId, leer);

export type SalidaDelBarrido = { conversacionId: number; canal: string; contactoRef: string; suscriptorRef: string | null; turnoId: number; respuesta: string };

/**
 * EL BARRIDO, para un cron de n8n cada minuto (`/api/agente/barrido`). Le da turno a lo que quedó sin
 * contestar (un reinicio a mitad de la espera, un turno que falló y se reintenta) y devuelve las
 * respuestas para que n8n las MANDE (y después informe la entrega). ⭐ Una función de barrido
 * que nadie corre no sirve: un mensaje huérfano quedaba sin respuesta para siempre.
 */
export async function barrerHuerfanas(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  o: { segundos?: number; leerAdjunto?: LectorDeAdjuntos; tope?: number } = {},
): Promise<SalidaDelBarrido[]> {
  const salidas: SalidaDelBarrido[] = [];
  const convs = (await entradasHuerfanas(dep.q, o.segundos ?? 90)).slice(0, o.tope ?? 20);
  for (const c of convs) {
    let r: ResultadoEntrada;
    try {
      r = await procesarHuerfana(agente, dep, c, o.leerAdjunto);
    } catch {
      continue; // turnoDeLaTanda ya dejó el error en la entrada
    }
    if (r.accion !== "respondido" || !r.respuesta) continue;
    const [k] = await dep.q<{ canal: string; contacto_ref: string; suscriptor_ref: string | null }>(
      `SELECT canal, contacto_ref, suscriptor_ref FROM ag_conversaciones WHERE id = $1`, [c]);
    salidas.push({ conversacionId: c, canal: k!.canal, contactoRef: k!.contacto_ref, suscriptorRef: k!.suscriptor_ref, turnoId: r.turno.turnoId, respuesta: r.respuesta });
  }
  return salidas;
}

/**
 * Los mensajes que el agente NO pudo contestar y quedaron para una persona (turno caído después de
 * ejecutar una acción, o falla repetida). Es lo que tiene que mirar el monitor: la persona del
 * otro lado escribió y no recibió nada.
 */
export async function entradasConError(q: Consulta) {
  return q<{ id: number; conversacion_id: number; texto: string; error: string; recibida_en: Date }>(
    `SELECT id, conversacion_id, texto, error, recibida_en FROM ag_entradas
      WHERE error IS NOT NULL AND turno_id IS NULL AND tomada_en IS NOT NULL ORDER BY id`,
  );
}

// ── la espera de mensajes seguidos: cómo se mide ────────────────────────────

export type MedicionDeEspera = {
  /** Cuántas pausas entre dos mensajes seguidos de la misma persona entraron a la cuenta. */
  pausas: number;
  /** Cuántas caen en cada tramo, en segundos: "0-10", "10-20", … "60-90", "90-120". */
  tramos: Record<string, number>;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  /** La espera que cubre el 90 % de las pausas, redondeada a 5 s hacia arriba, con piso de 10 s. */
  sugerida: number | null;
};

const TRAMOS = [10, 20, 30, 40, 60, 90, 120];

/**
 * La espera para juntar mensajes se elige mirando las pausas REALES entre mensajes seguidos de una
 * persona, no a ojo. Muy corta, salen dos respuestas a dos mensajes seguidos de la misma idea; corta, quien escribe
 * despacio recibe respuestas a mitad de camino. Medidas las pausas reales, el número suele quedar bastante más
 * alto que el que se pone a ojo: este es el número que hay que medir.
 *
 * `series`: por conversación, los instantes en que llegó cada mensaje de la persona, en orden. Una
 * pausa más larga que `maxSeg` ya no es "el mismo mensaje en partes" y no cuenta.
 */
export function medirPausas(series: (Date | string)[][], maxSeg = 120): MedicionDeEspera {
  const pausas: number[] = [];
  for (const s of series) {
    const t = s.map((x) => new Date(x).getTime()).sort((a, b) => a - b);
    for (let i = 1; i < t.length; i++) {
      const seg = (t[i]! - t[i - 1]!) / 1000;
      if (seg > 0 && seg <= maxSeg) pausas.push(seg);
    }
  }
  pausas.sort((a, b) => a - b);
  const pct = (p: number) => (pausas.length ? pausas[Math.min(pausas.length - 1, Math.ceil((p / 100) * pausas.length) - 1)]! : null);
  const tramos: Record<string, number> = {};
  let desde = 0;
  for (const hasta of TRAMOS) {
    tramos[`${desde}-${hasta}`] = pausas.filter((x) => x > desde && x <= hasta).length;
    desde = hasta;
  }
  const p90 = pct(90);
  return {
    pausas: pausas.length, tramos, p50: pct(50), p75: pct(75), p90,
    sugerida: p90 === null ? null : Math.max(10, Math.ceil(p90 / 5) * 5),
  };
}

/**
 * La misma medición sobre lo que ya llegó por el canal (`ag_entradas`), sin la sala ni las
 * conversaciones de prueba. Para un cliente que todavía no está en el molde, se le pasan a
 * `medirPausas` las horas de sus mensajes entrantes desde su propia base o del export de ManyChat.
 */
export async function medirEsperaDelCanal(q: Consulta, o: { dias?: number; maxSeg?: number } = {}): Promise<MedicionDeEspera> {
  const filas = await q<{ conversacion_id: number; recibida_en: Date }>(
    `SELECT e.conversacion_id, e.recibida_en FROM ag_entradas e JOIN ag_conversaciones c ON c.id = e.conversacion_id
      WHERE NOT c.es_prueba AND c.canal <> 'sala' AND e.recibida_en > now() - ($1 || ' days')::interval
      ORDER BY e.conversacion_id, e.recibida_en`,
    [String(o.dias ?? 30)],
  );
  const porConv = new Map<number, Date[]>();
  for (const f of filas) porConv.set(f.conversacion_id, [...(porConv.get(f.conversacion_id) ?? []), f.recibida_en]);
  return medirPausas([...porConv.values()], o.maxSeg);
}
