import { cancelarEnvios } from "./envios";
import { anotarHecho, leerConversacion, marcarConversacion } from "./estado";
import type { DependenciasMotor } from "./motor";
import type { Consulta } from "./tipos";

/**
 * LA DERIVACIÓN REAL: que "le paso con una persona" sea verdad.
 *
 * ⭐ Lo que pasaba: la derivación era una fila en la base y nada más.
 * Nadie del equipo recibía un aviso y el agente seguía contestando mientras atendía una persona. Es
 * el "buzón que nadie mira".
 *
 * Una derivación son cuatro cosas, y el motor solo dice que derivó si las dos primeras quedaron hechas
 * (`derivar_a_humano` ejecutada = registro + aviso con evidencia):
 *
 *   1. EL REGISTRO: una fila en `ag_derivaciones`. Una por charla en la ventana (24 h): el mismo
 *      motivo no se vuelve a avisar, otro motivo sale como "Actualización" con el anterior (sin
 *      mails dobles: una por charla, persona y día).
 *   2. EL AVISO: por un `Avisador`, una interfaz con adaptadores (mail por Resend, webhook de n8n,
 *      flujo de ManyChat). No está atado a un proveedor: se prueban en orden y gana el primero que
 *      devuelve evidencia. Si ninguno sale, la derivación queda `sin_aviso` (en /salud), el barrido la
 *      reintenta, y al modelo se le dice que NO avisó (dejar salir el texto igual sería afirmar lo que no pasó).
 *   3. LA PAUSA: la conversación pasa a `estado = 'humano'`; el agente guarda lo que llega y no
 *      contesta (entrada.ts), y se cancelan sus envíos programados (al derivar se cancelan los
 *      toques). Variante `pausar: false` para un negocio donde el agente sigue atendiendo lo demás.
 *   4. EL PORTÓN: la etiqueta en el canal (ManyChat) que es condición de la automatización, para que
 *      la persona del equipo conteste DESDE LA BANDEJA sin que el agente hable encima (la etiqueta
 *      se llama como quiera el negocio, p. ej. `atiende_persona`). Se pone DESPUÉS de que salió el
 *      mensaje del turno (`aplicarPortones`): puesta antes, el portón se come el "te paso con la
 *      persona".
 *
 * Y se reanuda con `reanudarConversacion`: el equipo saca la etiqueta en ManyChat → n8n →
 * /api/agente/humano. Lo que pasó mientras atendía la persona NO le llega al agente (CAPACIDADES:
 * ManyChat no da el historial): la reanudación acepta una NOTA del equipo, que queda como hecho.
 */

export type Aviso = {
  derivacionId: number;
  conversacionId: number;
  canal: string;
  contactoRef: string;
  suscriptorRef: string | null;
  motivo: string;
  /** Si es una actualización: el motivo que ya se había avisado. */
  antes: string | null;
  /** Lo último que escribió la persona, como cita. */
  ultimoMensaje: string | null;
  esPrueba: boolean;
  /** Para que el proveedor deduplique (Idempotency-Key). */
  clave: string;
};

export type ResultadoAviso = { ok: boolean; evidencia?: Record<string, unknown>; error?: string };

/** Un medio para avisarle al equipo. Devuelve evidencia (el id del mail, del flujo). NO tira. */
export type Avisador = { nombre: string; avisar: (a: Aviso) => Promise<ResultadoAviso> };

/** La etiqueta del canal que calla al agente mientras atiende una persona. */
export type Porton = {
  pausar: (c: { conversacionId: number; contactoRef: string; suscriptorRef: string | null }) => Promise<{ ok: boolean; error?: string }>;
  reanudar: (c: { conversacionId: number; contactoRef: string; suscriptorRef: string | null }) => Promise<{ ok: boolean; error?: string }>;
};

export type OpcionesDerivacion = {
  q: Consulta;
  avisadores: Avisador[];
  porton?: Porton;
  /** Default true: la charla pasa a 'humano' y el agente se calla. */
  pausar?: boolean;
  /** Ventana en la que una charla tiene UNA derivación (el mismo motivo no se re-avisa). Default 24 h. */
  ventanaHoras?: number;
  /** En la sala de prueba no se le avisa al equipo de verdad, salvo que esto sea true. */
  avisarEnPruebas?: boolean;
};

const normal = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

async function avisar(o: OpcionesDerivacion, a: Aviso): Promise<{ ok: boolean; por?: string; evidencia?: Record<string, unknown>; error?: string }> {
  if (a.esPrueba && !o.avisarEnPruebas) return { ok: true, por: "prueba", evidencia: { prueba: true } };
  const errores: string[] = [];
  for (const av of o.avisadores) {
    let r: ResultadoAviso;
    try {
      r = await av.avisar(a);
    } catch (e: any) {
      r = { ok: false, error: e?.message ?? String(e) };
    }
    // Un aviso sin evidencia no es un aviso: es el "success" que no prueba nada.
    if (r.ok && r.evidencia && Object.keys(r.evidencia).length) return { ok: true, por: av.nombre, evidencia: r.evidencia };
    errores.push(`${av.nombre}: ${r.ok ? "dijo ok sin evidencia" : r.error ?? "falló sin decir por qué"}`);
  }
  return { ok: false, error: errores.join(" · ") || "no hay ningún medio de aviso configurado" };
}

async function datosDelAviso(q: Consulta, derivacionId: number): Promise<Aviso | null> {
  const [f] = await q<any>(
    `SELECT d.id, d.conversacion_id, d.motivo, d.es_prueba, c.canal, c.contacto_ref, c.suscriptor_ref,
            (SELECT motivo FROM ag_derivaciones a WHERE a.id = d.actualiza_a) AS antes,
            (SELECT texto FROM ag_mensajes m WHERE m.conversacion_id = d.conversacion_id AND m.direccion = 'entrante'
              ORDER BY m.id DESC LIMIT 1) AS ultimo
       FROM ag_derivaciones d JOIN ag_conversaciones c ON c.id = d.conversacion_id WHERE d.id = $1`,
    [derivacionId],
  );
  if (!f) return null;
  return {
    derivacionId: f.id, conversacionId: f.conversacion_id, canal: f.canal, contactoRef: f.contacto_ref,
    suscriptorRef: f.suscriptor_ref, motivo: f.motivo, antes: f.antes, ultimoMensaje: f.ultimo, esPrueba: f.es_prueba,
    clave: `derivacion-${f.id}`,
  };
}

/** Intenta (o reintenta) el aviso de una derivación y deja el resultado en la fila. */
export async function avisarDerivacion(o: OpcionesDerivacion, derivacionId: number) {
  const a = await datosDelAviso(o.q, derivacionId);
  if (!a) return { ok: false, error: "la derivación no existe" };
  const r = await avisar(o, a);
  await o.q(
    `UPDATE ag_derivaciones SET estado = $2, aviso_por = $3, aviso_evidencia = $4::jsonb, aviso_error = $5,
            intentos = intentos + 1, avisada_en = CASE WHEN $2 = 'avisada' THEN now() ELSE avisada_en END
      WHERE id = $1 AND estado IN ('registrada', 'sin_aviso')`,
    [derivacionId, r.ok ? "avisada" : "sin_aviso", r.por ?? null, JSON.stringify(r.evidencia ?? null), r.error ?? null],
  );
  return r;
}

/** La función `derivar` del motor, armada con el registro, los avisadores, la pausa y el portón. */
export function derivacionEstandar(base: OpcionesDerivacion): NonNullable<DependenciasMotor["derivar"]> {
  const ventana = base.ventanaHoras ?? 24;
  return async ({ conversacionId, motivo, esPrueba, pausar }) => {
    // «Contestalo y avisame» (lista-derivacion.ts): esta derivación avisa y no pausa, aunque el agente pause por defecto.
    const o: OpcionesDerivacion = pausar === false ? { ...base, pausar: false } : base;
    const conv = await leerConversacion(o.q, conversacionId);
    if (!conv) return { ok: false, error: "conversación inexistente" };

    // 1. El registro, uno por charla en la ventana.
    const [previa] = await o.q<{ id: number; motivo: string; estado: string; aviso_evidencia: unknown }>(
      `SELECT id, motivo, estado, aviso_evidencia FROM ag_derivaciones
        WHERE conversacion_id = $1 AND estado IN ('avisada', 'sin_aviso', 'registrada') AND atendida_en IS NULL
          AND creada_en > now() - ($2 || ' hours')::interval ORDER BY id DESC LIMIT 1`,
      [conversacionId, String(ventana)],
    );
    if (previa?.estado === "avisada" && normal(previa.motivo) === normal(motivo)) {
      // El mismo motivo ya se avisó: el registro y el aviso ya están hechos. No sale otro mail.
      await pausarSiCorresponde(o, conversacionId, previa.id);
      return { ok: true, evidencia: { derivacion_id: previa.id, ya_avisada: true } };
    }
    let id: number;
    if (previa && previa.estado !== "avisada" && normal(previa.motivo) === normal(motivo)) {
      id = previa.id; // el mismo motivo que no se pudo avisar: se reintenta esa fila, no se crea otra
    } else {
      const [nueva] = await o.q<{ id: number }>(
        `INSERT INTO ag_derivaciones (conversacion_id, motivo, actualiza_a, es_prueba, porton)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [conversacionId, motivo, previa?.estado === "avisada" ? previa.id : null, esPrueba, o.porton && o.pausar !== false ? "pendiente" : "no_aplica"],
      );
      id = nueva!.id;
    }

    // 2. El aviso. Sin aviso, no hay derivación: el modelo no puede decir que pasó la consulta.
    const r = await avisarDerivacion(o, id);
    if (!r.ok) {
      return { ok: false, error: "el equipo NO recibió el aviso (" + (r.error ?? "sin detalle") + "): no digas que le pasaste la consulta" };
    }
    // 3. La pausa (y 4, el portón, queda pendiente hasta que salga el mensaje del turno).
    await pausarSiCorresponde(o, conversacionId, id);
    return { ok: true, evidencia: { derivacion_id: id, aviso_por: r.por, aviso: r.evidencia } };
  };
}

async function pausarSiCorresponde(o: OpcionesDerivacion, conversacionId: number, derivacionId: number) {
  if (o.pausar === false) return;
  await o.q(`UPDATE ag_conversaciones SET estado = 'humano', humano_desde = COALESCE(humano_desde, now()), actualizada_en = now() WHERE id = $1`, [conversacionId]);
  await cancelarEnvios(o.q, conversacionId, "la atiende una persona (derivación #" + derivacionId + ")");
}

/** Intentos de poner la etiqueta antes de dejarla en 'fallo' (a la vista de /salud: ponerla a mano). */
export const MAX_INTENTOS_PORTON = 5;

/**
 * Pone la etiqueta del portón en las derivaciones que la esperan, cuando el mensaje del turno ya salió
 * (ningún saliente de esa charla con entrega 'pendiente') o pasaron `esperaMaxMin` (default 10). La
 * llama la ruta de entrega (n8n informa que mandó) y el barrido.
 */
export async function aplicarPortones(q: Consulta, porton: Porton | undefined, o: { conversacionId?: number; esperaMaxMin?: number } = {}) {
  if (!porton) return { puestos: 0, fallidos: 0 };
  const filas = await q<{ id: number; conversacion_id: number; contacto_ref: string; suscriptor_ref: string | null; porton_intentos: number }>(
    `SELECT d.id, d.conversacion_id, c.contacto_ref, c.suscriptor_ref, d.porton_intentos
       FROM ag_derivaciones d JOIN ag_conversaciones c ON c.id = d.conversacion_id
      WHERE d.porton = 'pendiente' AND c.estado = 'humano' AND ($1::int IS NULL OR d.conversacion_id = $1)
        AND (d.creada_en < now() - ($2 || ' minutes')::interval
             OR NOT EXISTS (SELECT 1 FROM ag_mensajes m WHERE m.conversacion_id = d.conversacion_id AND m.direccion = 'saliente'
                             AND m.meta->>'entrega' = 'pendiente'))`,
    [o.conversacionId ?? null, String(o.esperaMaxMin ?? 10)],
  );
  let puestos = 0;
  let fallidos = 0;
  for (const f of filas) {
    let r: { ok: boolean; error?: string };
    try {
      r = await porton.pausar({ conversacionId: f.conversacion_id, contactoRef: f.contacto_ref, suscriptorRef: f.suscriptor_ref });
    } catch (e: any) {
      r = { ok: false, error: e?.message ?? String(e) };
    }
    const estado = r.ok ? "puesto" : f.porton_intentos + 1 >= MAX_INTENTOS_PORTON ? "fallo" : "pendiente";
    await q(`UPDATE ag_derivaciones SET porton = $2, porton_intentos = porton_intentos + 1, porton_error = $3 WHERE id = $1`, [f.id, estado, r.error ?? null]);
    if (r.ok) puestos++;
    else fallidos++;
  }
  return { puestos, fallidos };
}

/** Reintenta los avisos que no salieron. Para el barrido. */
export async function reintentarAvisos(o: OpcionesDerivacion, maxIntentos = 5) {
  const filas = await o.q<{ id: number }>(
    `SELECT id FROM ag_derivaciones WHERE estado = 'sin_aviso' AND atendida_en IS NULL AND intentos < $1 AND creada_en > now() - interval '24 hours' ORDER BY id LIMIT 20`,
    [maxIntentos],
  );
  let avisadas = 0;
  for (const f of filas) if ((await avisarDerivacion(o, f.id)).ok) avisadas++;
  return { reintentadas: filas.length, avisadas };
}

/**
 * El agente vuelve a atender. Lo dispara el equipo (saca la etiqueta en ManyChat → n8n →
 * /api/agente/humano) o un tablero. La nota del equipo queda como hecho verificado: es la única forma
 * de que el agente sepa lo que pasó mientras atendía la persona (`nota_para_el_agente`).
 * ⚠️ Los envíos programados que se cancelaron al derivar NO reviven: si hace falta un toque, se
 * programa de nuevo.
 */
export async function reanudarConversacion(
  q: Consulta,
  conversacionId: number,
  o: { porton?: Porton; nota?: string | null; quitarEtiqueta?: boolean } = {},
) {
  const conv = await leerConversacion(q, conversacionId);
  if (!conv) return { ok: false, error: "conversación inexistente" };
  await q(`UPDATE ag_conversaciones SET estado = 'activa', humano_desde = NULL, actualizada_en = now() WHERE id = $1 AND estado = 'humano'`, [conversacionId]);
  // Un episodio cerrado: la próxima derivación es OTRA (avisa de nuevo y vuelve a poner el portón), y la red de
  // promesas deja de contar las derivaciones de antes (salida.ts mira `reanudada_en`).
  await q(`UPDATE ag_derivaciones SET atendida_en = now(), estado = CASE WHEN estado = 'avisada' THEN 'atendida' ELSE estado END
            WHERE conversacion_id = $1 AND atendida_en IS NULL`, [conversacionId]);
  await anotarHecho(q, conversacionId, null, "reanudada_en", new Date().toISOString(), "verificado", "equipo");
  if (o.nota?.trim()) await anotarHecho(q, conversacionId, null, "nota_del_equipo", o.nota.trim(), "verificado", "equipo");
  // Si la reanudación la pidió el equipo SACANDO la etiqueta, no hace falta sacarla de nuevo.
  let etiqueta: { ok: boolean; error?: string } | null = null;
  if (o.porton && o.quitarEtiqueta !== false) {
    const [c] = await q<{ contacto_ref: string; suscriptor_ref: string | null }>(`SELECT contacto_ref, suscriptor_ref FROM ag_conversaciones WHERE id = $1`, [conversacionId]);
    try {
      etiqueta = await o.porton.reanudar({ conversacionId, contactoRef: c!.contacto_ref, suscriptorRef: c!.suscriptor_ref });
    } catch (e: any) {
      etiqueta = { ok: false, error: e?.message ?? String(e) };
    }
  }
  return { ok: true, etiqueta };
}

/** El equipo tomó la charla por su cuenta (puso la etiqueta en ManyChat): el agente se calla igual. */
export async function pausarPorElEquipo(q: Consulta, conversacionId: number) {
  await marcarConversacion(q, conversacionId, "humano");
  await q(`UPDATE ag_conversaciones SET humano_desde = COALESCE(humano_desde, now()) WHERE id = $1`, [conversacionId]);
  await cancelarEnvios(q, conversacionId, "la tomó una persona del equipo");
}

/**
 * Variante, apagada por defecto: volver a atender sola una charla en 'humano' después de `horas` sin
 * movimiento. Solo para un negocio que lo pidió: el agente vuelve sin saber qué pasó en el medio, y
 * hay negocios que hacen lo contrario (24 h sin etiqueta = la tomó el equipo).
 */
export async function reanudarVencidas(q: Consulta, horas: number) {
  const filas = await q<{ id: number }>(
    `SELECT c.id FROM ag_conversaciones c
      WHERE c.estado = 'humano' AND c.humano_desde < now() - ($1 || ' hours')::interval
        AND NOT EXISTS (SELECT 1 FROM ag_mensajes m WHERE m.conversacion_id = c.id AND m.creado_en > now() - ($1 || ' hours')::interval)`,
    [String(horas)],
  );
  for (const f of filas) await reanudarConversacion(q, f.id, { quitarEtiqueta: false });
  return filas.map((f) => f.id);
}

// ── avisadores de uso común ─────────────────────────────────────────────────

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * El mail del aviso, armado del aviso (ver docs/agente/PIEZAS.md): el asunto SIEMPRE el mismo (entra a
 * una casilla compartida), todo lo que viene de afuera escapado, y sale igual aunque falten datos ("sin
 * nombre" en vez de perder la derivación). Texto plano del MISMO contenido.
 */
export function armarMailDeAviso(a: Aviso, marca = "el agente") {
  const filas: [string, string][] = [
    ["Motivo", a.antes ? `Actualización · ${a.motivo} (antes: ${a.antes})` : a.motivo],
    ["Canal", a.canal],
    ["Contacto", a.contactoRef || "sin dato"],
    ["Lo último que escribió", a.ultimoMensaje ?? "sin mensaje"],
  ];
  const asunto = `${marca}: una charla para atender`;
  const html =
    `<table role="presentation" width="600" cellpadding="8" style="font-family:Arial,sans-serif;font-size:14px;border-collapse:collapse">` +
    `<tr><td colspan="2" style="font-size:18px;font-weight:bold">${esc(marca)} te pasó una charla</td></tr>` +
    filas.map(([k, v]) => `<tr><td style="color:#555;vertical-align:top">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("") +
    `<tr><td colspan="2" style="color:#888;font-size:12px">Contestá desde la bandeja del canal: mientras la atienda una persona, el agente no habla.</td></tr></table>`;
  const texto = `${marca} te pasó una charla\n\n` + filas.map(([k, v]) => `${k}: ${v}`).join("\n") +
    "\n\nContestá desde la bandeja del canal: mientras la atienda una persona, el agente no habla.";
  return { asunto, html, texto };
}

/**
 * Mail por Resend desde la app. El remitente es de un dominio verificado
 * (`tudominio.com`), el destinatario sale de la config del cliente. ⚠️ El id que devuelve
 * Resend es "aceptado", no "llegó": lo que vale es `last_event = delivered` (`entregaDeResend`).
 */
export function avisoPorResend(o: { apiKey: string; de: string; para: string | string[]; marca?: string; fetch?: typeof fetch }): Avisador {
  const http = o.fetch ?? fetch;
  return {
    nombre: "resend",
    async avisar(a) {
      const para = (Array.isArray(o.para) ? o.para : [o.para]).filter((x) => /@/.test(x));
      if (!para.length) return { ok: false, error: "no hay destinatario del aviso en la config" };
      const m = armarMailDeAviso(a, o.marca);
      const r = await http("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${o.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": a.clave },
        body: JSON.stringify({ from: o.de, to: para, subject: m.asunto, html: m.html, text: m.texto }),
        signal: AbortSignal.timeout(15_000),
      }).catch((e: any) => ({ ok: false, status: 0, json: async () => ({ message: e?.message }) }) as any);
      const d: any = await r.json().catch(() => ({}));
      return r.ok && d?.id ? { ok: true, evidencia: { resend_id: d.id } } : { ok: false, error: `Resend ${r.status}: ${d?.message ?? "sin detalle"}` };
    },
  };
}

/** `last_event` del mail en Resend: lo único que vale como "llegó" es `delivered`. */
export async function entregaDeResend(apiKey: string, id: string, http: typeof fetch = fetch): Promise<string | null> {
  const r = await http(`https://api.resend.com/emails/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${apiKey}` } }).catch(() => null);
  if (!r?.ok) return null;
  return ((await r.json().catch(() => ({}))) as any)?.last_event ?? null;
}

/**
 * Aviso por un webhook (n8n), con su header de seguridad: el estándar es "el sistema ARMA,
 * n8n MANDA" y la key del proveedor vive en la credencial de n8n, nunca en el código. El webhook
 * tiene que contestar 2xx con un id (`{ id }`): sin id no hay evidencia.
 */
export function avisoPorWebhook(o: { url: string; header: { nombre: string; valor: string }; marca?: string; fetch?: typeof fetch }): Avisador {
  const http = o.fetch ?? fetch;
  return {
    nombre: "webhook",
    async avisar(a) {
      const r = await http(o.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", [o.header.nombre]: o.header.valor },
        body: JSON.stringify({ ...armarMailDeAviso(a, o.marca), aviso: a }),
        signal: AbortSignal.timeout(15_000),
      }).catch((e: any) => ({ ok: false, status: 0, json: async () => ({ error: e?.message }) }) as any);
      const d: any = await r.json().catch(() => ({}));
      const id = d?.id ?? d?.executionId;
      return r.ok && id ? { ok: true, evidencia: { webhook_id: String(id) } } : { ok: false, error: `webhook ${r.status}: ${d?.error ?? "sin id en la respuesta"}` };
    },
  };
}
