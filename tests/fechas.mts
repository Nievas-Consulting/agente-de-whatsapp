/**
 * Que los datos de prueba NO envejezcan.
 *
 * Este test existe por un error silencioso de los arneses de prueba: horarios clavados a
 * fechas fijas que, días después, ya están en el pasado. El agente ofrece turnos vencidos
 * porque el arnés se los da, y el juez lo penaliza por eso.
 *
 * La parte que hace falta subrayar: **un comentario no es un control**. Escribir "ojo, no
 * pongas fechas fijas" arriba del archivo no impidió nada las otras veces. Si algo tiene que
 * mantenerse cierto, lo verifica un test que falla.
 *
 *   npx tsx tests/fechas.mts
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
// @ts-ignore: helper en .mjs a propósito, se usa desde arneses que no compilan TS
import { proximosHabiles, huecosDePrueba, haceDias } from "./fechas-de-prueba.mjs";

let ok = 0;
const fallas: string[] = [];
const af = (c: boolean, q: string, d = "") => {
  if (c) ok++;
  else fallas.push(`${q}${d ? `  ·  ${d}` : ""}`);
};

// ═══════════════════════════════════════════════════════════════════════════
console.log("── Los huecos generados están SIEMPRE en el futuro");
{
  const ahora = Date.now();
  const huecos = huecosDePrueba();
  af(huecos.length === 3, "genera los tres huecos pedidos", String(huecos.length));
  for (const h of huecos) {
    const t = new Date(h.desdeISO).getTime();
    af(t > ahora, `${h.etiqueta} está en el futuro`);
    af(!!h.etiqueta && /\d/.test(h.etiqueta), `${h.desdeISO} trae etiqueta legible`, h.etiqueta);
  }
  console.log("  →", huecos.map((h: { etiqueta: string }) => h.etiqueta).join("  ·  "));
}

console.log("── Y ninguno cae en fin de semana");
// Ofrecer un sábado es tan irreal como ofrecer una fecha pasada: el juez lo marca igual.
for (const d of proximosHabiles(10)) {
  af(d.getDay() !== 0 && d.getDay() !== 6, `${d.toDateString()} es día hábil`);
}

console.log("── Los días hábiles se pueden configurar (hay clientes que atienden sábado)");
{
  const soloSabados = proximosHabiles(3, [6]);
  af(soloSabados.every((d: Date) => d.getDay() === 6), "con [6] devuelve solo sábados");
  af(soloSabados.length === 3, "y devuelve los tres");
}

console.log("── Una lista de días vacía FALLA, no cuelga");
// Un bucle infinito adentro de un test es la peor forma de fallar: no falla, cuelga, y el
// que lo corre cree que algo está lento.
{
  let tiro = false;
  try { proximosHabiles(1, []); } catch { tiro = true; }
  af(tiro, "⭐ tira error en vez de quedarse buscando para siempre");
}

console.log("── haceDias() mira para atrás desde hoy");
{
  const tres = haceDias(3);
  const dif = Math.round((Date.now() - tres.getTime()) / 86_400_000);
  af(dif === 3, "hace 3 días son 3 días", String(dif));
  af(tres.getTime() < Date.now(), "y está en el pasado");
}

// ═══════════════════════════════════════════════════════════════════════════
console.log("\n── ⭐ EL CONTROL: que nadie vuelva a clavar una fecha en los datos de prueba");
//
// Esto es lo que no existía cuando pasó. Recorre los arneses y busca fechas literales.
// Si alguien escribe `new Date("2026-08-11")` o un ISO clavado en una fixtura, este test se
// pone en rojo el día que lo escribe, no tres semanas después cuando los números ya mintieron.
{
  const RAIZ = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
  const MIRAR = ["tests"];
  const EXENTOS = new Set(["fechas.mts"]); // este archivo habla de fechas, no las usa

  // Un año de cuatro dígitos con mes y día: 2026-08-11, 2026/08/11, 11-08-2026.
  const FECHA_LITERAL = /["'`][^"'`]*(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4})[^"'`]*["'`]/g;

  const archivos: string[] = [];
  const recorrer = (dir: string) => {
    let entradas: string[];
    try { entradas = readdirSync(dir); } catch { return; }
    for (const e of entradas) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) recorrer(p);
      else if (/\.(mts|mjs|ts|js)$/.test(e) && !EXENTOS.has(e)) archivos.push(p);
    }
  };
  for (const d of MIRAR) recorrer(join(RAIZ, d));

  af(archivos.length > 0, "encuentra archivos que revisar", `raíz: ${RAIZ}`);

  const encontradas: string[] = [];
  for (const a of archivos) {
    const texto = readFileSync(a, "utf8");
    for (const linea of texto.split("\n")) {
      // Los comentarios pueden nombrar fechas (una bitácora, un "pasó el 2026-08-11").
      if (/^\s*(\/\/|\*|\/\*)/.test(linea)) continue;
      const m = linea.match(FECHA_LITERAL);
      if (m) encontradas.push(`${a.split(/[\\/]/).pop()}: ${m[0]}`);
    }
  }

  af(
    encontradas.length === 0,
    "⭐ ningún dato de prueba tiene una fecha clavada",
    encontradas.join(" · ")
  );
  console.log(`  → ${archivos.length} archivos revisados, ${encontradas.length} fechas fijas`);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log(fallas.length ? `\n❌ ${ok}/${ok + fallas.length}` : `\n✅ ${ok}/${ok}`);
for (const f of fallas) console.log("  · " + f);
if (fallas.length) process.exit(1);
