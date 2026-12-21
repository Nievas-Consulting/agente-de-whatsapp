import { tokenOk } from "@/lib/agente/payload";
import { correrEnvios } from "@/lib/agente/estandar/envios";
import { dependenciasDelProyecto, opcionesEnviosDelProyecto } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Los ENVÍOS PROGRAMADOS (seguimientos, recordatorios, toques). Lo llama un cron de n8n cada minuto, con su
 * headerAuth. Las reglas viven en `envios.ts`: reserva atómica, idempotencia por fila y ventana, relectura del
 * portón de ManyChat justo antes (`releerManyChat`), lo que el toque afirma contra lo que salió, el horario del
 * negocio, nada tarde y nada a quien ya compró. Sin MANYCHAT_TOKEN no hay por dónde mandar: 501.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  if (!tokenOk(token || req.headers.get("x-agente-token") || "", esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });
  const { q } = dependenciasDelProyecto();
  const o = opcionesEnviosDelProyecto(q);
  if (!o) return Response.json({ error: "sin canal para mandar (falta MANYCHAT_TOKEN)" }, { status: 501 });
  return Response.json(await correrEnvios(q, o));
}
