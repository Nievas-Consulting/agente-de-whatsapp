import { tokenOk } from "@/lib/agente/payload";
import { barrerHuerfanas } from "@/lib/agente/estandar/entrada";
import { aplicarPortones, reintentarAvisos } from "@/lib/agente/estandar/derivacion";
import { lectorDelProyecto } from "@/lib/agente/estandar/lectores";
import { agenteDelProyecto, dependenciasDelProyecto, opcionesDerivacionDelProyecto, portonDelProyecto, responderPorElCanal } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * EL BARRIDO del agente estándar. Lo llama un cron de n8n CADA MINUTO (con su headerAuth):
 *
 *   1. le da turno a los mensajes que quedaron sin contestar (un reinicio a mitad de la espera, un
 *      turno que falló y se reintenta) y MANDA las respuestas por la puerta con el freno (`responderPorElCanal`);
 *   2. pone las etiquetas del portón que esperan (la derivación ya salió);
 *   3. reintenta los avisos al equipo que no salieron.
 *
 * ⭐ Un barrido que existe como función y nadie corre no sirve: un
 * mensaje huérfano quedaba sin respuesta para siempre. /api/agente/salud lo delata ("huérfanas").
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  if (!tokenOk(token || req.headers.get("x-agente-token") || "", esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });

  const dep = dependenciasDelProyecto();
  const espera = Number(process.env.AGENTE_ESPERA_SEG ?? 20);
  const salidas = await barrerHuerfanas(agenteDelProyecto(), dep, { segundos: espera + 60, leerAdjunto: lectorDelProyecto() });
  const enviadas = [];
  for (const s of salidas) enviadas.push({ turno: s.turnoId, ...(await responderPorElCanal(dep.q, { turnoId: s.turnoId, respuesta: s.respuesta })) });
  const portones = await aplicarPortones(dep.q, portonDelProyecto());
  const derivacion = opcionesDerivacionDelProyecto(dep.q);
  const avisos = derivacion ? await reintentarAvisos(derivacion) : { reintentadas: 0, avisadas: 0 };
  return Response.json({ salidas: enviadas, portones, avisos });
}
