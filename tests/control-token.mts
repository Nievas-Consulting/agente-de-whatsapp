/**
 * LA CLAVE DE LOS CONTROLES: lo que abre una persona en el navegador (control y migrar) va con CONTROL_TOKEN, nunca
 * con AGENTE_TOKEN (la de las máquinas). Sin red y sin claves reales: las de la prueba se generan acá y no se imprimen.
 *
 *   npx tsx tests/control-token.mts
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { contador } from "./estandar/base-de-prueba.mts";
import { puertaDelControl } from "../lib/agente/estandar/control";
import { GET as control } from "../app/api/agente/control/[token]/route";
import { GET as migrar } from "../app/api/agente/migrar/[token]/route";

const { af, fin } = contador();
const raiz = fileURLToPath(new URL("..", import.meta.url));
const clave = () => randomBytes(24).toString("base64url");
const AGENTE = clave();
const CONTROL = clave();

// La base de la ruta: una en memoria, en el lugar del pool del proyecto (consultaDelProyecto lo reusa).
const db = new PGlite();
for (const f of ["004_agente_estandar.sql", "005_agente_produccion.sql", "006_freno_envios.sql"]) await db.exec(readFileSync(path.join(raiz, "db", f), "utf8"));
(globalThis as any).__poolAgente = { query: (sql: string, params: unknown[] = []) => db.query(sql, params as any[]) };

const pedir = (ruta: typeof control, token: string, extra = "") =>
  ruta(new Request(`http://local/api/agente/x/${encodeURIComponent(token)}${extra}`), { params: Promise.resolve({ token }) });

console.log("── La puerta");
{
  process.env.AGENTE_TOKEN = AGENTE;
  process.env.CONTROL_TOKEN = CONTROL;
  af(puertaDelControl(CONTROL).ok, "con CONTROL_TOKEN, abre");
  af(!puertaDelControl(AGENTE).ok, "⭐ con AGENTE_TOKEN, NO abre");
  af(!puertaDelControl("").ok && !puertaDelControl(undefined).ok, "sin clave, no");
  process.env.CONTROL_TOKEN = "";
  const vacia = puertaDelControl("");
  af(!vacia.ok && vacia.status === 503 && /falta CONTROL_TOKEN/.test(vacia.error), "CONTROL_TOKEN vacía: no abre y dice por qué");
  delete process.env.CONTROL_TOKEN;
  af(!puertaDelControl(AGENTE).ok, "sin CONTROL_TOKEN, AGENTE_TOKEN tampoco abre");
  process.env.CONTROL_TOKEN = AGENTE;
  const igual = puertaDelControl(AGENTE);
  af(!igual.ok && igual.status === 503 && /igual a AGENTE_TOKEN/.test(igual.error), "⭐ CONTROL_TOKEN igual a AGENTE_TOKEN: no abre y dice por qué");
  af(!igual.ok && !igual.error.includes(AGENTE), "el mensaje no muestra la clave");
}

console.log("── La ruta de control, de punta a punta");
{
  process.env.AGENTE_TOKEN = AGENTE;
  process.env.CONTROL_TOKEN = CONTROL;
  const conAgente = await pedir(control, AGENTE, "?envios=apagar");
  af(conAgente.status === 401, "⭐ /control con AGENTE_TOKEN: 401");
  const [apagado] = (await db.query<{ valor: number }>("SELECT valor FROM ag_freno_config WHERE clave = 'envios_encendidos'")).rows;
  af(!apagado || Number(apagado.valor) !== 0, "y no apagó nada");

  const ok = await pedir(control, CONTROL, "?envios=apagar");
  const cuerpo = await ok.json();
  af(ok.status === 200 && cuerpo.estado?.envios_encendidos === false, "/control con CONTROL_TOKEN: abre y apaga", cuerpo);
  await pedir(control, CONTROL, "?envios=encender");
  af(!JSON.stringify(cuerpo).includes(CONTROL) && !JSON.stringify(cuerpo).includes(AGENTE), "la respuesta no muestra ninguna clave");

  process.env.CONTROL_TOKEN = "";
  const vacia = await pedir(control, "");
  af(vacia.status === 503 && /falta CONTROL_TOKEN/.test((await vacia.json()).error), "/control con CONTROL_TOKEN vacía: no abre y dice por qué");
  process.env.CONTROL_TOKEN = AGENTE;
  const igual = await pedir(control, AGENTE, "?envios=apagar");
  af(igual.status === 503 && /igual a AGENTE_TOKEN/.test((await igual.json()).error), "/control con las dos iguales: no abre y dice por qué");
}

console.log("── La ruta de migrar, con la misma puerta");
{
  process.env.AGENTE_TOKEN = AGENTE;
  process.env.CONTROL_TOKEN = CONTROL;
  af((await pedir(migrar, AGENTE)).status === 401, "⭐ /migrar con AGENTE_TOKEN: 401");
  af((await pedir(migrar, CONTROL)).status === 200, "/migrar con CONTROL_TOKEN: abre");
  process.env.CONTROL_TOKEN = AGENTE;
  af((await pedir(migrar, AGENTE)).status === 503, "/migrar con las dos iguales: no abre");
}

console.log("── Las rutas de las máquinas siguen con AGENTE_TOKEN y no aceptan CONTROL_TOKEN");
for (const r of ["entrada", "entrega", "barrido", "envios", "humano", "salud"]) {
  const src = readFileSync(path.join(raiz, "app/api/agente", r, "[token]/route.ts"), "utf8");
  af(src.includes("process.env.AGENTE_TOKEN") && !src.includes("CONTROL_TOKEN"), `${r}: AGENTE_TOKEN`);
}
for (const r of ["control", "migrar"]) {
  const src = readFileSync(path.join(raiz, "app/api/agente", r, "[token]/route.ts"), "utf8");
  af(!src.includes("process.env.AGENTE_TOKEN") && src.includes("puertaDelControl"), `${r}: CONTROL_TOKEN`);
}

await db.close();
fin("control-token");
