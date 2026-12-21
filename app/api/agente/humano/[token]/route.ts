import { tokenOk } from "@/lib/agente/payload";
import { pausarPorElEquipo, reanudarConversacion } from "@/lib/agente/estandar/derivacion";
import { dependenciasDelProyecto, portonDelProyecto } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * El equipo toma o devuelve una charla. Lo llama n8n desde una automatización de ManyChat que se
 * dispara al PONER o SACAR la etiqueta del portón en la bandeja (UI de ManyChat; no hay API para flujos):
 *
 *   POST { canal, contacto_ref | subscriber_id, accion: "pausar" | "reanudar", nota? }
 *
 * · pausar: el agente se calla y se cancelan sus envíos programados. La persona del equipo contesta
 *   desde la BANDEJA de ManyChat, no desde la app nativa: desde ahí no pausa nada.
 * · reanudar: vuelve a atender lo que escriba la persona. `nota` es lo que el equipo resolvió: el agente
 *   no ve lo que pasó en la bandeja y la lee como un hecho.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  if (!tokenOk(token || req.headers.get("x-agente-token") || "", esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });

  const b = await req.json().catch(() => ({}));
  const dep = dependenciasDelProyecto();
  const [c] = await dep.q<{ id: number }>(
    `SELECT id FROM ag_conversaciones WHERE canal = $1 AND (contacto_ref = $2 OR suscriptor_ref = $3) ORDER BY id DESC LIMIT 1`,
    [String(b?.canal ?? "whatsapp"), String(b?.contacto_ref ?? ""), String(b?.subscriber_id ?? "")],
  );
  if (!c) return Response.json({ error: "no hay una charla con ese contacto" }, { status: 404 });
  if (b?.accion === "pausar") {
    await pausarPorElEquipo(dep.q, c.id);
    return Response.json({ ok: true, conversacion: c.id, estado: "humano" });
  }
  if (b?.accion === "reanudar") {
    // La sacó el equipo en ManyChat: no hace falta volver a sacarla (salvo que lo pida quitar_etiqueta).
    const r = await reanudarConversacion(dep.q, c.id, {
      porton: portonDelProyecto(), nota: b?.nota ? String(b.nota).slice(0, 1000) : null, quitarEtiqueta: b?.quitar_etiqueta === true,
    });
    return Response.json({ ...r, conversacion: c.id, estado: "activa" });
  }
  return Response.json({ error: "accion tiene que ser pausar o reanudar" }, { status: 400 });
}
