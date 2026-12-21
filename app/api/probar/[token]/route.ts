import { reiniciarSala, salaHabilitada, turnoDeLaSala } from "@/lib/agente/estandar/sala";
import { agenteDelProyecto, dependenciasDelProyecto } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * La API de la sala de prueba. Mismo agente y mismo motor que el canal (`proyecto.ts`); la
 * conversación nace `es_prueba`. Sin token de sala válido: 404, igual que la página.
 *
 *   POST { accion: "turno", sesion, texto }  → { respuesta, detalle }
 *   POST { accion: "reiniciar", sesion }     → { ok }
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!salaHabilitada(token)) return new Response("Not found", { status: 404 });

  const b = await req.json().catch(() => ({}));
  const dep = dependenciasDelProyecto();
  if (b?.accion === "reiniciar") {
    await reiniciarSala(dep.q, String(b?.sesion ?? ""));
    return Response.json({ ok: true });
  }
  try {
    const r = await turnoDeLaSala(agenteDelProyecto(), dep, { sesion: String(b?.sesion ?? ""), texto: String(b?.texto ?? "") });
    if ("error" in r) return Response.json({ error: r.error }, { status: r.status });
    return Response.json(r);
  } catch (e: any) {
    console.error("[sala]", e?.message);
    // Nunca se esconden los errores en la sala: se muestran, en rojo, con ?detalle=1.
    return Response.json({ error: "el agente falló: " + (e?.message ?? "sin detalle") }, { status: 500 });
  }
}
