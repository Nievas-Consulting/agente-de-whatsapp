/**
 * Antes de prender el control de texto roto en un agente, se pasa por TODO lo que mandó de verdad.
 *
 *   npx tsx scripts/medir-texto-roto.mts <mensajes.json> [--alfabetos Latin,Cyrillic]
 *
 * <mensajes.json>: un array de textos (o de objetos con `texto`), sacado de la base del cliente en
 * solo lectura (BEGIN READ ONLY) y SIN versionar: son mensajes reales. Imprime cuántos cortaría y cuáles.
 *
 * Referencia: sobre un mes de mensajes reales tiene que marcar casi nada, y lo que marque tiene que ser basura
 * de verdad. Si marca algo bueno, se amplía `alfabetos` o se revisa la
 * señal: no se apaga el control.
 */
import { readFileSync } from "node:fs";
import { cortarTextoRoto } from "../lib/agente/estandar/texto-roto";

const [archivo, ...resto] = process.argv.slice(2);
if (!archivo) {
  console.error("uso: npx tsx scripts/medir-texto-roto.mts <mensajes.json> [--alfabetos Latin,Cyrillic]");
  process.exit(2);
}
const i = resto.indexOf("--alfabetos");
const alfabetos = i >= 0 ? resto[i + 1]!.split(",") : undefined;
const crudos: unknown[] = JSON.parse(readFileSync(archivo, "utf8"));
const textos = crudos.map((x) => (typeof x === "string" ? x : String((x as any)?.texto ?? ""))).filter(Boolean);

let cortados = 0;
let barridos = 0;
for (const t of textos) {
  const r = cortarTextoRoto(t, { alfabetos });
  if (r.barridos) barridos++;
  if (!r.cortado) continue;
  cortados++;
  console.log(`✂️  [${r.senal!.tipo}] «${r.senal!.desde}»\n    original: ${JSON.stringify(t.slice(0, 200))}\n    sale:     ${JSON.stringify(r.texto)}`);
}
console.log(`\n${textos.length} mensajes · ${cortados} se cortarían · ${barridos} con invisibles barridos`);
