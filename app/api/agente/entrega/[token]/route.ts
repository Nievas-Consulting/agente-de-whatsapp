import { tokenOk } from "@/lib/agente/payload";
import { marcarEntrega } from "@/lib/agente/estandar/estado";
import { aplicarPortones } from "@/lib/agente/estandar/derivacion";
import { dependenciasDelProyecto, portonDelProyecto } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Lo que n8n informa DESPUÉS de mandar la respuesta de un turno: `{ turno, ok, detalle }`.
 *
 * ⚠️ `ok` es lo que dijo ManyChat (2xx + status "success"): ACEPTADO, no "llegó". Pero un
 * `ok: false` sí es un hecho: la persona no recibió ese mensaje, y entonces un resumen que iba ahí no
 * cuenta como visto (estado.resumenMostrado) y /salud lo cuenta. Sin este informe, el mensaje queda
 * "pendiente" y a los 10 min aparece como "sin confirmar".
 *
 * Y con la entrega informada se pone la etiqueta del portón de una derivación de ese turno: recién
 * ahora, para que el portón no se coma el "te paso con una persona".
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  if (!tokenOk(token || req.headers.get("x-agente-token") || "", esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });

  const b = await req.json().catch(() => ({}));
  const turno = Number(b?.turno);
  if (!Number.isInteger(turno) || turno <= 0) return Response.json({ error: "falta el turno" }, { status: 400 });
  const dep = dependenciasDelProyecto();
  const marcados = await marcarEntrega(dep.q, turno, { ok: b?.ok === true, detalle: b?.detalle ? String(b.detalle).slice(0, 500) : undefined });
  const [t] = await dep.q<{ conversacion_id: number }>(`SELECT conversacion_id FROM ag_turnos WHERE id = $1`, [turno]);
  const portones = t ? await aplicarPortones(dep.q, portonDelProyecto(), { conversacionId: t.conversacion_id }) : null;
  return Response.json({ marcados, portones });
}
