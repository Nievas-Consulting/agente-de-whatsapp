import { tokenOk } from "@/lib/agente/payload";
import { extraerEvento, procesarEvento } from "@/lib/agente/estandar/entrada";
import { agenteDelProyecto, dependenciasDelProyecto, responderPorElCanal } from "@/lib/agente/estandar/proyecto";
import { anotarEntrante, EXPLICACION, habilitado } from "@/lib/agente/estandar/freno";
import { lectorDelProyecto } from "@/lib/agente/estandar/lectores";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
// La espera para juntar mensajes seguidos + el turno: tiene que entrar holgado.
export const maxDuration = 300; // la espera medida (hasta 2 min de tope) + el turno con reintentos del modelo

/**
 * La entrada del AGENTE ESTÁNDAR desde el canal. La llama n8n, no ManyChat directo:
 *
 *   ManyChat ─► n8n (responde 200 al toque, normaliza; `id_evento` SOLO si el proveedor da uno: nunca un uuid por llegada)
 *            ─► POST /api/agente/entrada/<token>  { id_evento, contacto_ref | phone, subscriber_id, texto, adjuntos }
 *            ─► la APP manda la respuesta por ManyChat, POR LA PUERTA CON EL FRENO (`responderPorElCanal`),
 *               y anota la entrega. n8n NO manda nada: así hay una sola puerta de salida.
 *            ◄─ { respuesta, turno, enviado, motivo? }   (para el registro de n8n; no se reenvía)
 *   cron de n8n cada minuto ─► POST /api/agente/barrido/<token> (huérfanas, reintentos, portones, avisos)
 *
 * Antes de correr el modelo: si los envíos están apagados o la persona no es un contacto de prueba (modo
 * prueba), no se procesa nada y no se gasta (`habilitado`, `db/006_freno_envios.sql`).
 *
 * ¿Por qué no ManyChat directo? Su External Request corta a los ~10 s y la espera para juntar
 * mensajes seguidos es más larga (puede pasar los 45 s). n8n no tiene ese límite y ya es el
 * puente del canal en el estándar.
 *
 * `respuesta: null` NO es un error: el mensaje se juntó con otro más nuevo (que trae la
 * respuesta), era un reintento, o la conversación la tiene una persona. n8n no manda nada.
 *
 * Token igual que `webhook.ts`: en la URL o en el header, comparado en tiempo constante.
 * ⚠️ Y el webhook de n8n que está delante lleva su propio headerAuth (docs/SEGURIDAD.md).
 */
const TOPE_POR_MINUTO = 20;

export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  const recibido = token || req.headers.get("x-agente-token") || (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!tokenOk(recibido, esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });

  const b = await req.json().catch(() => ({}));
  const evento = extraerEvento(b, String(b?.canal ?? "whatsapp"));
  if (!evento.contactoRef) return Response.json({ error: "falta el contacto" }, { status: 400 });

  const dep = dependenciasDelProyecto();
  // El interruptor general y el modo prueba, antes de gastar en el modelo.
  const bloqueo = await habilitado(dep.q, [evento.suscriptorRef, evento.contactoRef]).catch(() => "freno_sin_respuesta_de_la_base");
  if (bloqueo) return Response.json({ respuesta: null, motivo: bloqueo, explicacion: EXPLICACION[bloqueo] ?? bloqueo });
  // Tope por persona: con el token se podría recorrer contactos; una persona real no manda 20 por minuto.
  const [{ n }] = await dep.q<{ n: number }>(
    `SELECT count(*)::int AS n FROM ag_entradas e JOIN ag_conversaciones c ON c.id = e.conversacion_id
      WHERE c.canal = $1 AND c.contacto_ref = $2 AND e.recibida_en > now() - interval '1 minute'`,
    [evento.canal, evento.contactoRef],
  );
  if (n >= TOPE_POR_MINUTO) return Response.json({ error: "demasiados mensajes seguidos" }, { status: 429 });

  try {
    const r = await procesarEvento(agenteDelProyecto(), dep, evento, {
      // ⚠️ La espera se MIDE con las pausas reales del cliente (entrada.ts, medirEsperaDelCanal), no se
      // pone a ojo: según el negocio, va de unos pocos segundos a más de un minuto.
      esperaMs: Number(process.env.AGENTE_ESPERA_SEG ?? 20) * 1000,
      topeEsperaMs: Number(process.env.AGENTE_ESPERA_TOPE_SEG ?? 120) * 1000,
      // Los audios se entienden desde el día uno (mucha gente manda audios desde el primer mensaje).
      leerAdjunto: lectorDelProyecto(),
    });
    // El freno anota cada mensaje de la persona (sin esto corta charlas sanas). Un reintento del canal no es
    // un mensaje nuevo: no se anota, y así el freno ve el reenvío como lo que es.
    if (r.accion !== "duplicado") await anotarEntrante(dep.q, evento.suscriptorRef ?? evento.contactoRef);
    // `respuesta: null` con fuente "falla": la persona ya tiene el aviso honesto, no sale nada más.
    if (r.accion === "respondido") {
      const salida = r.respuesta ? await responderPorElCanal(dep.q, { turnoId: r.turno.turnoId, respuesta: r.respuesta }) : { enviado: false };
      return Response.json({ respuesta: r.respuesta || null, turno: r.turno.turnoId, fuente: r.turno.fuente, ...salida });
    }
    // Un reintento del evento que cerró su tanda: si la original ya salió, no se toca nada (ni se reenvía ni se
    // pisa su entrega); si no salió, sale ahora, por la misma puerta.
    if (r.accion === "duplicado" && r.respuesta) {
      const [t] = await dep.q<{ turno_id: number; entrega: string | null }>(
        `SELECT m.turno_id, m.meta->>'entrega' AS entrega FROM ag_mensajes m JOIN ag_conversaciones c ON c.id = m.conversacion_id
          WHERE c.canal = $1 AND c.contacto_ref = $2 AND m.direccion = 'saliente' AND m.texto = $3 AND m.turno_id IS NOT NULL
          ORDER BY m.id DESC LIMIT 1`, [evento.canal, evento.contactoRef, r.respuesta]);
      if (t?.entrega === "aceptado") return Response.json({ respuesta: r.respuesta, motivo: "reintento", enviado: false, detalle: "ya había salido" });
      const salida = t ? await responderPorElCanal(dep.q, { turnoId: t.turno_id, respuesta: r.respuesta }) : { enviado: false };
      return Response.json({ respuesta: r.respuesta, motivo: "reintento", ...salida });
    }
    return Response.json({ respuesta: null, motivo: r.accion });
  } catch (e: any) {
    console.error("[agente-estandar]", e?.message);
    return Response.json({ error: "el agente no pudo responder" }, { status: 500 });
  }
}
