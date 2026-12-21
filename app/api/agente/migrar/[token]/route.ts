import { readFileSync } from "node:fs";
import path from "node:path";
import { puertaDelControl } from "@/lib/agente/estandar/control";
import { consultaDelProyecto } from "@/lib/agente/estandar/proyecto";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * LAS MIGRACIONES, desde adentro del servidor: la base nunca se abre a internet y no hace falta un flujo de n8n
 * (su nodo Postgres no acepta el `$f$` de las funciones del freno). Se abre en el navegador, con la clave de los
 * controles (CONTROL_TOKEN, nunca AGENTE_TOKEN):
 *
 *   /api/agente/migrar/<CONTROL_TOKEN>              qué hay: tablas, si el Postgres trae pgvector
 *   /api/agente/migrar/<CONTROL_TOKEN>?aplicar=1    corre 004, 005 y 006, en orden (son idempotentes: correrlas dos veces no rompe)
 *   /api/agente/migrar/<CONTROL_TOKEN>?aplicar=1&rag=1   además 002 (búsqueda en documentos largos), solo si hay pgvector
 *
 * Los archivos viajan en la imagen (`COPY db ./db` en el Dockerfile).
 */
const ORDEN = ["004_agente_estandar.sql", "005_agente_produccion.sql", "006_freno_envios.sql"];

export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  // Clave PROPIA de lo que abre una persona (CONTROL_TOKEN), nunca AGENTE_TOKEN: ver lib/agente/estandar/control.ts.
  const { token } = await ctx.params;
  const puerta = puertaDelControl(token);
  if (!puerta.ok) return Response.json({ error: puerta.error }, { status: puerta.status });
  const p = new URL(req.url).searchParams;
  const q = consultaDelProyecto();
  const estado = async () => {
    const [v] = await q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_available_extensions WHERE name = 'vector'`);
    const tablas = (await q<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'ag\_%' ORDER BY 1`)).map((x) => x.t);
    return {
      pgvector: v!.n > 0,
      tablas,
      ...(v!.n > 0 ? {} : { aviso: "Este Postgres no trae pgvector: la búsqueda en documentos largos (002) no se puede instalar. El resto del agente funciona igual. Para tenerla, el Postgres tiene que usar la imagen pgvector/pgvector:pg17." }),
    };
  };
  if (p.get("aplicar") !== "1") return Response.json(await estado());
  const archivos = [...ORDEN];
  const hecho: string[] = [];
  try {
    if (p.get("rag") === "1") {
      if (!(await estado()).pgvector) return Response.json({ error: "este Postgres no trae pgvector: 002 no se aplica", ...(await estado()) }, { status: 400 });
      archivos.unshift("002_rag.sql");
    }
    for (const f of archivos) {
      await q(readFileSync(path.join(process.cwd(), "db", f), "utf8"));
      hecho.push(f);
    }
    return Response.json({ aplicadas: hecho, ...(await estado()) });
  } catch (e: any) {
    return Response.json({ aplicadas: hecho, error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
  }
}
