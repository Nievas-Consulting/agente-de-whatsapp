import type { Avisador, Porton } from "./derivacion";
import type { Envio, OpcionesCorrida } from "./envios";
import type { Consulta } from "./tipos";
import type { PuertaDeSalida, TipoEnvio } from "./freno";

/**
 * EL CANAL MANYCHAT: lo que el agente estándar necesita de su API, detrás de una interfaz chica.
 *
 * Lo verificado está en CAPACIDADES.md (ManyChat); aquí queda lo que cambia el código:
 *   · `success` = ManyChat lo ACEPTÓ, no que llegó (audios y PDF por sendContent dan success y no salen;
 *     sin saldo en el monedero, también). Por eso nada de aquí se llama "entregado".
 *   · La pausa de la bandeja NO saca al agente: frena lo que entra pero no lo que mandamos por API, y
 *     vence sola. Lo confiable es una ETIQUETA que sea condición de la automatización
 *     Y que nuestro envío lea antes de mandar: el portón (`portonPorEtiqueta`).
 *   · `getInfo` caído = no se sabe si la atiende una persona → no se manda (fail-closed).
 *   · Lo que la persona del equipo escribe desde la bandeja no le llega al agente y no se puede leer
 *     después. Si `last_input_text` no es lo último que vio el agente, alguien más está atendiendo
 *     (en la práctica, sin falsos positivos): `alguienMasLaAtiende`.
 *   · El id que usa ManyChat es el `subscriber_id` (se guarda en `ag_conversaciones.suscriptor_ref`).
 */

export type InfoManyChat = { etiquetas: string[]; ultimoTexto: string | null };

export type ClienteManyChat = {
  info: (suscriptor: string) => Promise<InfoManyChat | null>;
  ponerEtiqueta: (suscriptor: string, etiqueta: string) => Promise<boolean>;
  sacarEtiqueta: (suscriptor: string, etiqueta: string) => Promise<boolean>;
  ponerCampo: (suscriptor: string, campo: string, valor: string) => Promise<boolean>;
  /** Pasa por la puerta (el freno): si el freno dice que no, devuelve false y no sale nada. */
  mandarFlujo: (suscriptor: string, flujo: string, tipo?: TipoEnvio) => Promise<boolean>;
  /**
   * Un texto por `sendContent`, con `content.type` del canal (sin él, ManyChat asume Messenger).
   * Solo dentro de la ventana de 24 h; afuera va una plantilla (`mandarFlujo`). ⚠️ Medios (audio, PDF) por aquí
   * dan success y no salen (CAPACIDADES): este método manda solo texto.
   */
  mandarTexto: (suscriptor: string, texto: string, canal?: "whatsapp" | "instagram" | "facebook", tipo?: TipoEnvio) => Promise<boolean>;
};

/**
 * ⭐ `puerta` es obligatoria: ningún mensaje sale de aquí sin pasar por el freno (`freno.ts`, `puertaConFreno`).
 * En el proyecto, el cliente se arma en un solo lugar (`canalDelProyecto` de `proyecto.ts`).
 */
export function clienteManyChat(o: { token: string; puerta: PuertaDeSalida; base?: string; fetch?: typeof fetch; timeoutMs?: number }): ClienteManyChat {
  const http = o.fetch ?? fetch;
  const base = (o.base ?? "https://api.manychat.com").replace(/\/$/, "");
  // status: el HTTP del canal; null = sin respuesta (timeout, red). 2xx con status distinto de "success" = ManyChat dijo que no (400).
  const llamarConEstado = async (metodo: "GET" | "POST", ruta: string, cuerpo?: unknown): Promise<{ d: any; status: number | null }> => {
    try {
      const r = await http(base + ruta, {
        method: metodo,
        headers: { Authorization: `Bearer ${o.token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
      });
      const d: any = await r.json().catch(() => null);
      // Éxito = 2xx Y status "success". Cualquier otra cosa es falla (ManyChat a veces contesta 200 con error).
      if (r.ok && d?.status === "success") return { d, status: r.status };
      return { d: null, status: r.ok ? 400 : r.status };
    } catch {
      return { d: null, status: null };
    }
  };
  const llamar = async (metodo: "GET" | "POST", ruta: string, cuerpo?: unknown) => (await llamarConEstado(metodo, ruta, cuerpo)).d;
  // La única forma de mandar algo a una persona: por la puerta.
  const salir = async (s: string, tipo: TipoEnvio, plantilla: string, texto: string, ruta: string, cuerpo: unknown) =>
    (await o.puerta({ persona: s, tipo, plantilla, texto }, async () => (await llamarConEstado("POST", ruta, cuerpo)).status)).salio;
  return {
    async info(s) {
      const d = await llamar("GET", `/fb/subscriber/getInfo?subscriber_id=${encodeURIComponent(s)}`);
      if (!d || !Array.isArray(d.data?.tags)) return null; // sin la lista de etiquetas no se sabe: null
      return { etiquetas: d.data.tags.map((t: any) => String(t?.name ?? "")), ultimoTexto: d.data.last_input_text ?? null };
    },
    ponerEtiqueta: async (s, e) => !!(await llamar("POST", "/fb/subscriber/addTagByName", { subscriber_id: s, tag_name: e })),
    sacarEtiqueta: async (s, e) => !!(await llamar("POST", "/fb/subscriber/removeTagByName", { subscriber_id: s, tag_name: e })),
    ponerCampo: async (s, c, v) => !!(await llamar("POST", "/fb/subscriber/setCustomFieldByName", { subscriber_id: s, field_name: c, field_value: v })),
    mandarFlujo: (s, f, tipo = "programado") => salir(s, tipo, f, f, "/fb/sending/sendFlow", { subscriber_id: s, flow_ns: f }),
    mandarTexto: (s, texto, canal = "whatsapp", tipo = "respuesta") => salir(s, tipo, "", texto, "/fb/sending/sendContent", {
      subscriber_id: s,
      data: { version: "v2", content: { ...(canal === "facebook" ? {} : { type: canal }), messages: [{ type: "text", text: texto }] } },
    }),
  };
}

const tiene = (etiquetas: string[], e: string) => etiquetas.some((x) => x.toLowerCase() === e.toLowerCase());

/**
 * El portón: la etiqueta que calla al agente (`atiende_persona` por defecto; si la cuenta ya la usa al revés,
 * presente = "la tiene el agente": `modo: "presente_habla"`). En ManyChat, la automatización que
 * llama a n8n lleva la condición sobre esta etiqueta (UI, no hay API para flujos); aquí se pone al derivar
 * y se saca al reanudar.
 */
export function portonPorEtiqueta(mc: ClienteManyChat, o: { etiqueta?: string; modo?: "presente_calla" | "presente_habla" } = {}): Porton {
  const etiqueta = o.etiqueta ?? "atiende_persona";
  const calla = (o.modo ?? "presente_calla") === "presente_calla";
  const sinSuscriptor = { ok: false, error: "la charla no tiene subscriber_id de ManyChat" };
  return {
    async pausar({ suscriptorRef }) {
      if (!suscriptorRef) return sinSuscriptor;
      const ok = calla ? await mc.ponerEtiqueta(suscriptorRef, etiqueta) : await mc.sacarEtiqueta(suscriptorRef, etiqueta);
      return ok ? { ok } : { ok, error: `ManyChat no ${calla ? "puso" : "sacó"} la etiqueta ${etiqueta}` };
    },
    async reanudar({ suscriptorRef }) {
      if (!suscriptorRef) return sinSuscriptor;
      const ok = calla ? await mc.sacarEtiqueta(suscriptorRef, etiqueta) : await mc.ponerEtiqueta(suscriptorRef, etiqueta);
      return ok ? { ok } : { ok, error: `ManyChat no ${calla ? "sacó" : "puso"} la etiqueta ${etiqueta}` };
    },
  };
}

/** ¿El portón deja hablar al agente con estas etiquetas? null (getInfo caído) = no. */
export function portonDejaPasar(etiquetas: string[] | null, o: { etiqueta?: string; modo?: "presente_calla" | "presente_habla" } = {}) {
  if (!etiquetas) return false;
  const presente = tiene(etiquetas, o.etiqueta ?? "atiende_persona");
  return (o.modo ?? "presente_calla") === "presente_calla" ? !presente : presente;
}

/**
 * ¿Alguien más está atendiendo? `last_input_text` se actualiza aunque la charla esté pausada: si no está
 * CONTENIDO en lo último que vio el agente (contiene, no igual: el debounce junta varios mensajes y
 * ManyChat solo conoce el último), la persona escribió algo que nunca nos llegó. Los adjuntos no se
 * comparan (ManyChat guarda el link, nosotros la transcripción).
 */
export function alguienMasLaAtiende(ultimoDeManyChat: string | null, ultimoQueVioElAgente: string | null): boolean {
  if (!ultimoDeManyChat || !ultimoQueVioElAgente) return false;
  if (/^https?:\/\/\S+$/i.test(ultimoDeManyChat.trim())) return false;
  const n = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  return !n(ultimoQueVioElAgente).includes(n(ultimoDeManyChat));
}

/**
 * La relectura de ManyChat para `correrEnvios`, justo antes de la tanda: el portón (etiqueta), getInfo
 * caído (fail-closed) y `alguienMasLaAtiende`. La etiqueta frena TODOS los caminos de salida del agente
 * (respuestas, seguimientos, campañas).
 */
export function releerManyChat(q: Consulta, mc: ClienteManyChat, o: { etiqueta?: string; modo?: "presente_calla" | "presente_habla" } = {}): NonNullable<OpcionesCorrida["releer"]> {
  return async (envios: Envio[]) => {
    const motivos = new Map<number, string>();
    for (const e of envios) {
      const [c] = await q<{ suscriptor_ref: string | null; ultimo: string | null }>(
        `SELECT c.suscriptor_ref,
                (SELECT texto FROM ag_mensajes m WHERE m.conversacion_id = c.id AND m.direccion = 'entrante' ORDER BY m.id DESC LIMIT 1) AS ultimo
           FROM ag_conversaciones c WHERE c.id = $1`,
        [e.conversacion_id],
      );
      if (!c?.suscriptor_ref) { motivos.set(e.id, "sin subscriber_id: no se puede mirar el portón"); continue; }
      const info = await mc.info(c.suscriptor_ref);
      if (!info) { motivos.set(e.id, "ManyChat no contestó getInfo: no se sabe si la atiende una persona"); continue; }
      if (!portonDejaPasar(info.etiquetas, o)) { motivos.set(e.id, "la atiende una persona (etiqueta del portón)"); continue; }
      if (alguienMasLaAtiende(info.ultimoTexto, c.ultimo)) motivos.set(e.id, "alguien más la está atendiendo (ManyChat tiene un mensaje que el agente no vio)");
    }
    return motivos;
  };
}

/**
 * Aviso por ManyChat: el motivo a un campo del contacto y `sendFlow` a un flujo que SOLO
 * marca la conversación como abierta y se la asigna a la persona. ⚠️ Antes de prenderlo, mirar el flujo
 * en la UI: si tiene un mensaje, le llega al CONTACTO a cualquier hora. Y «Notificar a los asignados»
 * en esa cuenta salía solo por mail (CAPACIDADES). Va como segundo avisador, después del mail.
 */
export function avisoPorFlujoManyChat(mc: ClienteManyChat, o: { flujo: string; campo: string }): Avisador {
  return {
    nombre: "manychat",
    async avisar(a) {
      if (!a.suscriptorRef) return { ok: false, error: "la charla no tiene subscriber_id de ManyChat" };
      if (!(await mc.ponerCampo(a.suscriptorRef, o.campo, (a.antes ? "Actualización · " : "") + a.motivo))) return { ok: false, error: "ManyChat no guardó el motivo" };
      if (!(await mc.mandarFlujo(a.suscriptorRef, o.flujo, "interno"))) return { ok: false, error: "ManyChat no mandó el flujo del aviso" };
      return { ok: true, evidencia: { manychat_flujo: o.flujo, suscriptor: a.suscriptorRef } };
    },
  };
}

/**
 * El `enviar` de `correrEnvios` por ManyChat: con `datos.flujo`, la plantilla (fuera de la ventana de 24 h);
 * si no, el texto. La evidencia es lo que ManyChat ACEPTÓ (success), no que llegó.
 */
export function enviarPorManyChat(q: Consulta, mc: ClienteManyChat): NonNullable<OpcionesCorrida["enviar"]> {
  return async (e) => {
    const [c] = await q<{ suscriptor_ref: string | null; canal: string }>(`SELECT suscriptor_ref, canal FROM ag_conversaciones WHERE id = $1`, [e.conversacion_id]);
    if (!c?.suscriptor_ref) return { ok: false, error: "la charla no tiene subscriber_id de ManyChat" };
    const flujo = typeof e.datos?.flujo === "string" ? e.datos.flujo : null;
    if (!flujo && !e.texto) return { ok: false, error: "el envío no tiene texto ni flujo" };
    const canal = c.canal === "instagram" ? "instagram" : "whatsapp";
    const ok = flujo ? await mc.mandarFlujo(c.suscriptor_ref, flujo, "programado") : await mc.mandarTexto(c.suscriptor_ref, e.texto!, canal, "programado");
    return ok ? { ok, evidencia: { manychat: flujo ? "sendFlow" : "sendContent", aceptado: true } } : { ok, error: "no salió: lo frenó el freno de envíos (ver /api/agente/control) o ManyChat no lo aceptó (¿saldo del monedero? ¿fuera de la ventana de 24 h?)" };
  };
}
