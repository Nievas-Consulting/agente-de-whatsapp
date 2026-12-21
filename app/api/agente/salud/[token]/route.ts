import { tokenOk } from "@/lib/agente/payload";
import { estadoDeSalud } from "@/lib/agente/estandar/salud";
import { medirEsperaDelCanal } from "@/lib/agente/estandar/entrada";
import { consultaDelProyecto, revisarZona } from "@/lib/agente/estandar/proyecto";
import { estadoDelFreno } from "@/lib/agente/estandar/freno";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * /salud del agente: lo que hay que mirar todos los días, contado en la base.
 * 200 con `ok` y `alertas` mientras la base conteste (los números no cambian el código de estado, para
 * que un hipo no reinicie el contenedor en bucle); 503 si la base no contesta. Lleva token
 * porque los números dicen cuánto se atiende.
 */
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const esperado = process.env.AGENTE_TOKEN;
  if (!esperado) return Response.json({ error: "no configurado" }, { status: 500 });
  const { token } = await ctx.params;
  if (!tokenOk(token || req.headers.get("x-agente-token") || "", esperado)) return Response.json({ error: "no autorizado" }, { status: 401 });
  try {
    const q = consultaDelProyecto();
    // ?espera=1 suma la medición de las pausas reales entre mensajes seguidos (30 días): con eso se elige
    // AGENTE_ESPERA_SEG, no a ojo.
    const espera = new URL(req.url).searchParams.get("espera") === "1" ? { espera: await medirEsperaDelCanal(q) } : {};
    const salud = await estadoDeSalud(q);
    // El freno de envíos: apagado, tope del día alcanzado o envíos frenados también son alertas.
    const freno = await estadoDelFreno(q).catch(() => null);
    // La zona del negocio (AGENTE_ZONA): mal escrita, el agente saluda y fecha con la hora de otro lugar.
    const zona = revisarZona();
    const alertas = [...salud.alertas, ...(freno ? freno.alertas : ["no se pudo leer el freno de envíos: ¿se aplicó db/006_freno_envios.sql?"]),
      ...(zona.alerta ? [zona.alerta] : [])];
    return Response.json({ ...salud, ok: alertas.length === 0, alertas, freno, zona: zona.zona, ...espera });
  } catch (e: any) {
    return Response.json({ ok: false, alertas: ["la base no contesta"], error: String(e?.message ?? e).slice(0, 200) }, { status: 503 });
  }
}
