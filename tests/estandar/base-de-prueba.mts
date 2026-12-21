/**
 * La base de las pruebas del agente estándar: un Postgres DE VERDAD, no un doble.
 *
 * Por defecto es PGlite (Postgres compilado a WASM, en memoria, sin instalar nada). Es el
 * mismo motor SQL: los ON CONFLICT, los índices parciales y el FOR UPDATE SKIP LOCKED se
 * ejecutan de verdad. Con un doble en memoria, las pruebas de idempotencia y de doble envío
 * medirían el doble y no la base: el "arnés midiendo un sistema distinto del que corre".
 *
 * ⚠️ PGlite atiende una consulta a la vez. Las corridas superpuestas se intercalan entre
 * cada `await` (que es justo donde suele estar el bug del doble envío: entre "tomé la tanda" y "la marqué
 * enviada"), pero no en paralelo real dentro del motor. Para eso:
 *
 *   TEST_DATABASE_URL=postgres://… npx tsx tests/estandar-envios.mts
 *
 * corre lo mismo contra un Postgres real, con conexiones separadas por corrida, en un schema
 * descartable que se borra al terminar. NUNCA contra la base de un cliente con datos.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Consulta } from "../../lib/agente/estandar/tipos";

// 004 (el estado) y 005 (los pisos de producción), en orden: lo mismo que se corre en un cliente.
const MIGRACIONES = ["004_agente_estandar.sql", "005_agente_produccion.sql"].map((f) => fileURLToPath(new URL("../../db/" + f, import.meta.url)));

export type BaseDePrueba = {
  /** Una conexión. Para corridas en paralelo real, pedir otra con `otra()`. */
  q: Consulta;
  otra: () => Promise<Consulta>;
  /** Una conexión con ajustes del planificador (`enable_hashjoin=off`), para forzar un plan y ver si la consulta lo aguanta. */
  conAjustes: (ajustes: string[]) => Promise<Consulta>;
  cerrar: () => Promise<void>;
  real: boolean;
};

export async function baseDePrueba(): Promise<BaseDePrueba> {
  const sql = MIGRACIONES.map((f) => readFileSync(f, "utf8")).join(";\n");
  const url = process.env.TEST_DATABASE_URL;

  if (url) {
    const { default: pg } = await import("pg");
    const schema = "prueba_" + Math.random().toString(36).slice(2, 10);
    const pools: InstanceType<typeof pg.Pool>[] = [];
    const nueva = async (ajustes: string[] = []): Promise<Consulta> => {
      const pool = new pg.Pool({ connectionString: url, max: 2, options: [`search_path=${schema}`, ...ajustes].map((a) => `-c ${a}`).join(" ") });
      pools.push(pool);
      // Se abre ya: si se abriera en la primera consulta, la segunda corrida llegaría tarde y no competiría con la otra.
      await pool.query("SELECT 1");
      return async (texto, params = []) => (await pool.query(texto, params.length ? (params as any[]) : undefined)).rows as any;
    };
    const q = await nueva();
    await q(`CREATE SCHEMA ${schema}`);
    await q(sql);
    return {
      q, otra: () => nueva(), conAjustes: nueva, real: true,
      cerrar: async () => {
        await q(`DROP SCHEMA ${schema} CASCADE`);
        for (const p of pools) await p.end();
      },
    };
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite();
  await db.exec(sql);
  const q: Consulta = async (texto, params = []) => (await db.query(texto, params as any[])).rows as any;
  // PGlite tiene una sola conexión: los ajustes valen solo para esa consulta.
  const conAjustes = async (ajustes: string[]): Promise<Consulta> => (texto, params = []) =>
    db.transaction(async (tx) => {
      for (const a of ajustes) await tx.exec(`SET LOCAL ${a}`);
      return (await tx.query(texto, params as any[])).rows as any;
    });
  return { q, otra: async () => q, conAjustes, real: false, cerrar: () => db.close() };
}

/** El mismo contador de asserts que usan los otros tests del repo. */
export function contador() {
  let ok = 0;
  const fallas: string[] = [];
  const af = (c: unknown, que: string, d: unknown = "") => {
    if (c) ok++;
    else fallas.push(`${que}${d !== "" ? `  ·  ${typeof d === "string" ? d : JSON.stringify(d)}` : ""}`);
  };
  const fin = (nombre: string) => {
    console.log(`\n${nombre}: ${ok} ok, ${fallas.length} fallas`);
    for (const f of fallas) console.log("  ✗ " + f);
    if (fallas.length) process.exit(1);
  };
  return { af, fin };
}
