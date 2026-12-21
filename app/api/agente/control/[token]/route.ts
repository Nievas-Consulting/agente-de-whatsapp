import { puertaDelControl } from "@/lib/agente/estandar/control";
import { consultaDelProyecto } from "@/lib/agente/estandar/proyecto";
import { cambiarControl, estadoDelFreno } from "@/lib/agente/estandar/freno";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * LOS CONTROLES DEL DUEÑO, sin desplegar de nuevo. Se abren en el navegador, con su clave propia
 * (CONTROL_TOKEN, nunca AGENTE_TOKEN):
 *
 *   /api/agente/control/<CONTROL_TOKEN>                                  cómo está, en llano
 *   /api/agente/control/<CONTROL_TOKEN>?envios=apagar                    el interruptor general: no sale NADA
 *   /api/agente/control/<CONTROL_TOKEN>?envios=encender
 *   /api/agente/control/<CONTROL_TOKEN>?prueba_agregar=5491122334455      un contacto de prueba (teléfono, solo los números, o id de ManyChat)
 *   /api/agente/control/<CONTROL_TOKEN>?prueba_quitar=5491122334455
 *   /api/agente/control/<CONTROL_TOKEN>?tope_dia=300                     el tope de envíos a clientes en 24 h
 *   /api/agente/control/<CONTROL_TOKEN>?modo_prueba=apagar               explica qué pasa; con &confirmo=si, lo apaga
 *   /api/agente/control/<CONTROL_TOKEN>?modo_prueba=encender
 *
 * Todo queda en `ag_freno_config` y `ag_freno_contactos_prueba` (db/006_freno_envios.sql).
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  // Clave PROPIA de lo que abre una persona (CONTROL_TOKEN), nunca AGENTE_TOKEN: ver lib/agente/estandar/control.ts.
  const { token } = await ctx.params;
  const puerta = puertaDelControl(token);
  if (!puerta.ok) return Response.json({ error: puerta.error }, { status: puerta.status });
  const p = new URL(req.url).searchParams;
  const q = consultaDelProyecto();
  const val = (k: string) => (p.get(k) ?? "").trim().toLowerCase();
  const accion = (k: string) => (val(k) === "apagar" || val(k) === "encender" ? (val(k) as "apagar" | "encender") : undefined);
  try {
    const cambio = await cambiarControl(q, {
      envios: accion("envios"),
      modoPrueba: accion("modo_prueba"),
      confirmo: val("confirmo") === "si" || val("confirmo") === "sí",
      topeDia: p.has("tope_dia") ? Number(p.get("tope_dia")) : undefined,
      agregarPrueba: p.get("prueba_agregar") || undefined,
      quitarPrueba: p.get("prueba_quitar") || undefined,
    });
    return Response.json({ ...cambio, estado: await estadoDelFreno(q) });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 400 });
  }
}
