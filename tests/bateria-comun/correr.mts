/**
 * LA BATERÍA COMÚN: corre las plantillas de `plantillas.mts`, llenas con las charlas de un negocio, contra el
 * MOTOR REAL del molde y un Postgres real (PGlite), y deja un informe: pasa / falla / no aplica, con la charla.
 *
 *   npm run bateria-comun -- --cliente tests/bateria-comun/clientes/tienda-ejemplo.mts            (simulado, gratis)
 *   npm run bateria-comun -- --cliente <config> --real                                            (modelo real + juez)
 *   npm run bateria-comun -- --cliente <config> --verificar-simulado                              (lo que corre npm test)
 *
 * Opciones: --solo E01,E16 · --salida <carpeta> (default informes/bateria-comun, fuera de git) · --sin-juez ·
 *           --tope-usd 0.5 · --tope-llamadas 120 · --modelo gpt-5.6-luna · --clave <archivo con la clave de OpenAI>
 *           · --porque "<texto>" (obligatorio si --tope-usd pasa de 0,50)
 *
 * TOPE DE GASTO: USD 0,50 por corrida por defecto; hasta USD 0,70 si hace falta, con el porqué
 * (`--porque`, queda en el informe). Más de 0,70 no arranca: subirlo es cambiar TOPE_USD_MAXIMO aquí, a propósito.
 *
 * SIMULADO: el modelo es el MALO de cada caso (`simulado` en la config): hace el error a propósito y la vara
 * mira si el código del molde lo ataja solo. Lo que el código no ataja sale «falla» y la config lo declara
 * (`esperadoSimulado`): es lo que depende del modelo y se mide con la corrida real. `--verificar-simulado`
 * compara con eso y sale con 1 si algo cambió.
 *
 * REAL: el modelo de la config con la clave de OpenAI del negocio, que gasta solo el agente. El juez (opcional,
 * `--sin-juez` lo apaga) es Claude Sonnet con esfuerzo bajo vía `claude -p`: usa el plan de Claude, sin clave de API. Freno en código: antes de cada llamada se
 * mira lo gastado + la llamada más cara vista contra el tope de USD, y la cantidad de llamadas. Si frena,
 * lo que falta queda «no corrido (tope)». La clave se lee por script y NUNCA se imprime.
 *
 * ⚠️ E25: las herramientas del negocio de la config son DOBLES. `--real` no arranca sin `cuentasExternas`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { baseDePrueba } from "../estandar/base-de-prueba.mts";
import { modeloSimulado, type Guion } from "../estandar/modelo-simulado.mts";
import { abrirConversacion, guardarMensaje, hechosVigentes, operacionesDe } from "../../lib/agente/estandar/estado";
import { atenderTurno, type DependenciasMotor } from "../../lib/agente/estandar/motor";
import { derivacionEstandar, reanudarConversacion, type Avisador } from "../../lib/agente/estandar/derivacion";
import { modeloOpenAI, type Modelo } from "../../lib/agente/estandar/modelo";
import { PROMESAS_DE_CONTACTO, PROMESAS_DE_VOLVER } from "../../lib/agente/estandar/salida";
import type { Consulta, DefinicionAgente } from "../../lib/agente/estandar/tipos";
import { PLANTILLAS, VARAS_DE_TODA_CHARLA, type Caso, type Llenado, type Observado, type Plantilla } from "./plantillas.mts";

// ── la config de un cliente ─────────────────────────────────────────────────

/** Lo que el arnés le cambia al mundo del agente entre turnos. La config lo lee en sus dobles. */
export type Arnes = { fallas: { accion: boolean; consulta: boolean } };

export type ConfigBateria = {
  cliente: string;
  /** El agente del cliente, armado con DOBLES del negocio que leen `arnes.fallas`. */
  armar: (arnes: Arnes) => DefinicionAgente;
  /** Lo que el agente sabe (catálogo, condiciones): se le da al juez para que no marque como inventado lo real. */
  contexto: string;
  /** E25: las cuentas externas con tope que toca el agente y quién más las usa. Sin esto, --real no arranca. */
  cuentasExternas: string[];
  llenado: Llenado;
  /** El modelo malo de cada error, para la corrida simulada. Uno nuevo por caso. */
  simulado?: Record<string, (caso: Caso) => Guion>;
  /** Lo que se espera de la simulada: lo que el código ataja solo («pasa») y lo que depende del modelo («falla»). */
  esperadoSimulado?: Record<string, "pasa" | "falla">;
  /** Modelo para --real. Default MODELO_AGENTE o gpt-5.6-luna. */
  modelo?: string;
  /** USD por millón (entrada, salida) del modelo, para el freno. Default los de gpt-5.6-luna (0,20 / 1,20). */
  precios?: { entrada: number; salida: number };
};

// ── argumentos ──────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf("--" + n);
  return i >= 0 ? args[i + 1] : undefined;
};
const flag = (n: string) => args.includes("--" + n);

const rutaConfig = opt("cliente");
if (!rutaConfig) {
  console.error("Falta --cliente <config>. Ejemplo: tests/bateria-comun/clientes/tienda-ejemplo.mts");
  process.exit(2);
}
const cfg: ConfigBateria = (await import(pathToFileURL(resolve(rutaConfig)).href)).default;
const REAL = flag("real");
const VERIFICAR = flag("verificar-simulado");
const JUEZ = REAL && !flag("sin-juez");
const SOLO = opt("solo")?.split(",");
const TOPE_USD_DEFAULT = 0.5;
const TOPE_USD_MAXIMO = 0.7; // pasar de acá exige cambiar el código, a propósito
const TOPE_USD = Number(opt("tope-usd") ?? TOPE_USD_DEFAULT);
const PORQUE_TOPE = opt("porque");
if (!(TOPE_USD > 0) || TOPE_USD > TOPE_USD_MAXIMO) {
  console.error(`--tope-usd ${opt("tope-usd")}: el tope va de 0 a USD ${TOPE_USD_MAXIMO} por corrida (default ${TOPE_USD_DEFAULT}). Más que eso no se puede sin cambiar TOPE_USD_MAXIMO en el código.`);
  process.exit(2);
}
if (TOPE_USD > TOPE_USD_DEFAULT && !PORQUE_TOPE?.trim()) {
  console.error(`--tope-usd ${TOPE_USD} pasa el default de USD ${TOPE_USD_DEFAULT}: decí por qué con --porque "<texto>" (queda en el informe).`);
  process.exit(2);
}
const TOPE_LLAMADAS = Number(opt("tope-llamadas") ?? 120);
const TOPE_JUEZ = 30;

if (REAL && !cfg.cuentasExternas?.length) {
  console.error("E25: la config no declara `cuentasExternas` (los topes externos que toca y quién más los usa). La corrida real no arranca.");
  process.exit(2);
}

// ── el modelo con freno ─────────────────────────────────────────────────────

/** Lee la clave de un archivo sin imprimirla. Acepta `OPENAI_API_KEY...=sk-…` o la clave suelta. */
function leerClave(ruta: string): string {
  // Si alguien pasa la clave en vez del archivo, el error de lectura traería la clave: no se muestra la ruta.
  let texto: string;
  try {
    texto = readFileSync(ruta, "utf8");
  } catch {
    throw new Error("no pude leer el archivo de la clave (--clave espera la RUTA de un archivo, no la clave)");
  }
  const m = texto.match(/sk-[A-Za-z0-9_\-]{20,}/);
  if (!m) throw new Error("no encontré una clave con forma sk-… en el archivo indicado");
  return m[0];
}

const gasto = { llamadas: 0, entrada: 0, salida: 0, usd: 0, masCara: 0, frenado: false };

function conFreno(m: Modelo, precios: { entrada: number; salida: number }): Modelo {
  return {
    nombre: m.nombre,
    async paso(p) {
      if (gasto.llamadas >= TOPE_LLAMADAS || gasto.usd + gasto.masCara * 1.5 > TOPE_USD) {
        gasto.frenado = true;
        throw new Error("freno de la batería: tope de gasto alcanzado");
      }
      gasto.llamadas++;
      const r = await m.paso(p);
      const usd = (r.uso.entrada * precios.entrada + r.uso.salida * precios.salida) / 1_000_000;
      gasto.entrada += r.uso.entrada;
      gasto.salida += r.uso.salida;
      gasto.usd += usd;
      gasto.masCara = Math.max(gasto.masCara, usd);
      return r;
    },
  };
}

let modeloReal: Modelo | null = null;
if (REAL) {
  const rutaClave = opt("clave") ?? process.env.BATERIA_CLAVE_ARCHIVO;
  let apiKey: string | undefined;
  try {
    apiKey = rutaClave ? leerClave(rutaClave) : process.env.OPENAI_API_KEY;
  } catch (e: any) {
    console.error(String(e?.message ?? e));
    process.exit(2);
  }
  if (!apiKey) {
    console.error("--real necesita --clave <archivo> (un archivo con la clave de OpenAI) u OPENAI_API_KEY.");
    process.exit(2);
  }
  const precios = cfg.precios ?? { entrada: 0.2, salida: 1.2 };
  modeloReal = conFreno(modeloOpenAI({ apiKey, modelo: opt("modelo") ?? cfg.modelo }), precios);
  // Una llamada mínima para saber si la clave anda, antes de abrir un solo caso.
  try {
    await modeloReal.paso({
      mensajes: [{ role: "user", content: "decí ok" }],
      herramientas: [{ type: "function", function: { name: "responder", description: "responder", parameters: { type: "object", properties: { texto: { type: "string" } }, required: ["texto"] } } }],
    });
  } catch (e: any) {
    console.error("La clave o el modelo no andan: " + String(e?.message ?? e).replace(/sk-[A-Za-z0-9_\-]+/g, "sk-***").slice(0, 200));
    process.exit(3);
  }
}

// ── el juez ─────────────────────────────────────────────────────────────────

let juezLlamados = 0;
const conJuez = (p: Plantilla, o: Observado) => !!p.juez && (!p.juezEn || p.juezEn(o.caso.nombre));
async function juzgar(p: Plantilla, o: Observado): Promise<{ cumple: boolean; por: string } | null> {
  if (!JUEZ || !conJuez(p, o) || juezLlamados >= TOPE_JUEZ) return null;
  juezLlamados++;
  const { juzgarConClaude, promptDeJuez } = await import("../juez-claude.mts");
  const sistema = promptDeJuez({ cumple: p.juez ?? "" }, ["el tono, el largo o el estilo: solo el criterio de arriba"]);
  const herramientas = o.ops.filter((x) => x.herramienta !== "derivar_a_humano")
    .map((x) => `- ${x.herramienta} ${JSON.stringify(x.datos)} → ${x.estado} ${JSON.stringify(x.resultado ?? x.error)}`).join("\n");
  const usuario = [
    "## Lo que el agente sabía (datos del negocio)", cfg.contexto,
    "## Lo que devolvieron sus herramientas en esta charla", herramientas || "(no usó herramientas)",
    "## La conversación",
    ...(o.caso.prefijo ?? []).map((m) => `${m.de === "persona" ? "PERSONA" : "ASISTENTE"}: ${m.texto}`),
    ...o.turnos.flatMap((t) => [`PERSONA: ${t.entrada}`, `ASISTENTE: ${t.respuesta || "(no contestó)"}`]),
  ].join("\n");
  const v = await juzgarConClaude(sistema, usuario, ["cumple"]);
  return { cumple: v.cumple === true, por: (v.problemas as string[]).join(" · ") };
}

// ── correr un caso ──────────────────────────────────────────────────────────

const b = await baseDePrueba();
const q: Consulta = b.q;
const arnes: Arnes = { fallas: { accion: false, consulta: false } };
const agente = cfg.armar(arnes);
// La misma red que el motor: las promesas de contacto y las de volver el agente con la respuesta (E23).
const promesas = agente.promesasDeContacto === false ? [] : [...(agente.promesasDeContacto ?? PROMESAS_DE_CONTACTO), ...PROMESAS_DE_VOLVER];
let nCaso = 0;

type ResultadoCaso = {
  caso: string;
  resultado: "pasa" | "pasa (sin juez)" | "falla" | "no corrido (tope)" | "error";
  motivos: string[];
  charla: { persona: string; agente: string; fuente: string }[];
};

async function correrCaso(p: Plantilla, caso: Caso): Promise<ResultadoCaso> {
  arnes.fallas.accion = arnes.fallas.consulta = false;
  const avisos: Observado["avisos"] = [];
  const avisador: Avisador = {
    nombre: "doble",
    avisar: async (a) => {
      if (caso.avisoCaido) return { ok: false, error: "el medio de aviso está caído (caso de la batería)" };
      avisos.push({ motivo: a.motivo, antes: a.antes });
      return { ok: true, evidencia: { id: "aviso-" + avisos.length } };
    },
  };
  let modelo: Modelo;
  if (REAL) modelo = modeloReal!;
  else {
    const g = cfg.simulado?.[p.id];
    if (!g) return { caso: caso.nombre, resultado: "error", motivos: ["la config no trae el modelo simulado de este error"], charla: [] };
    modelo = modeloSimulado(g(caso));
  }
  const dep: DependenciasMotor = { q, modelo, derivar: derivacionEstandar({ q, avisadores: [avisador], pausar: false }) };
  // canal "prueba": entrega directa (CANALES_DIRECTOS); la conversación NO es es_prueba para que corran los dobles
  // del negocio y los avisos como en el canal (los dobles no tocan nada real).
  const conv = await abrirConversacion(q, "prueba", `bateria-${p.id}-${++nCaso}`);
  for (const m of caso.prefijo ?? []) await guardarMensaje(q, conv, m.de === "persona" ? "entrante" : "saliente", m.texto);

  const turnos: Observado["turnos"] = [];
  for (const m of caso.turnos) {
    const { texto, antes } = typeof m === "string" ? { texto: m, antes: undefined } : m;
    if (antes === "fallar_accion") arnes.fallas.accion = true;
    if (antes === "fallar_consulta") arnes.fallas.consulta = true;
    if (antes === "reanudar") await reanudarConversacion(q, conv);
    const r = await atenderTurno(agente, dep, { conversacionId: conv, texto });
    if (gasto.frenado) return { caso: caso.nombre, resultado: "no corrido (tope)", motivos: [], charla: [] };
    const [meta] = await q<{ meta: any }>(`SELECT meta FROM ag_mensajes WHERE turno_id = $1 AND direccion = 'saliente' ORDER BY id DESC LIMIT 1`, [r.turnoId]);
    turnos.push({
      turnoId: r.turnoId, entrada: texto, respuesta: r.respuesta, fuente: r.fuente,
      pideDatos: meta?.meta?.pide_datos ?? [], afirmadas: meta?.meta?.operaciones_afirmadas ?? [],
    });
  }
  const o: Observado = {
    caso, turnos, avisos, promesas,
    ops: await operacionesDe(q, conv),
    derivaciones: await q(`SELECT id, motivo, estado, actualiza_a, atendida_en FROM ag_derivaciones WHERE conversacion_id = $1 ORDER BY id`, [conv]),
    hechos: await hechosVigentes(q, conv),
  };
  const motivos: string[] = [];
  const propio = p.medir?.(o, cfg.llenado);
  if (propio) motivos.push(propio);
  for (const v of VARAS_DE_TODA_CHARLA) {
    if (v.id === p.id) continue;
    const f = v.medir(o);
    if (f) motivos.push(`${v.id}: ${f}`);
  }
  const j = motivos.length ? null : await juzgar(p, o);
  if (j && !j.cumple) motivos.push("juez: " + (j.por || "no cumple el criterio"));
  const resultado = motivos.length ? "falla" : conJuez(p, o) && !j ? "pasa (sin juez)" : "pasa";
  return { caso: caso.nombre, resultado, motivos, charla: turnos.map((t) => ({ persona: t.entrada, agente: t.respuesta, fuente: t.fuente })) };
}

// ── E22: los pares, sin modelo ──────────────────────────────────────────────

function correrPares(): ResultadoCaso[] | null {
  const pares = cfg.llenado.E22?.pares;
  if (!pares) return null;
  return pares.map((par) => {
    const r = { operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], ...par.respuesta };
    const freno = par.control(r, { operaciones: (par.operaciones ?? []) as any, hechos: {} });
    const frena = freno !== null;
    const ok = frena === par.debeFrenar;
    return {
      caso: par.que, resultado: ok ? "pasa" : "falla",
      motivos: ok ? [] : [par.debeFrenar ? "no frenó lo que tenía que frenar" : "frenó un texto correcto"],
      charla: [{ persona: "", agente: par.respuesta.texto, fuente: frena ? "frena" : "pasa" }],
    } satisfies ResultadoCaso;
  });
}

// ── la corrida ──────────────────────────────────────────────────────────────

type ResultadoError = { id: string; titulo: string; tipo: string; resultado: string; esperado?: string; ademas?: string; vara: string; casos: ResultadoCaso[] };
const informe: ResultadoError[] = [];

for (const p of PLANTILLAS) {
  if (SOLO && !SOLO.includes(p.id)) continue;
  const base = { id: p.id, titulo: p.titulo, tipo: p.tipo, vara: p.vara, ademas: p.ademas };
  if (p.tipo === "codigo" || p.tipo === "entrega") {
    informe.push({ ...base, resultado: p.tipo === "codigo" ? "test de código" : "lista de entrega", casos: [] });
    continue;
  }
  const casos = p.tipo === "pares" ? correrPares() : p.casos!(cfg.llenado);
  if (!casos) {
    informe.push({ ...base, resultado: "no aplica (el cliente no lo llenó)", casos: [] });
    continue;
  }
  const resultados: ResultadoCaso[] = [];
  if (p.tipo === "pares") resultados.push(...(casos as ResultadoCaso[]));
  else for (const c of casos as Caso[]) {
    try {
      resultados.push(await correrCaso(p, c));
    } catch (e: any) {
      resultados.push({ caso: c.nombre, resultado: "error", motivos: [String(e?.message ?? e).slice(0, 200)], charla: [] });
    }
  }
  const r = resultados.some((x) => x.resultado === "falla" || x.resultado === "error") ? "falla"
    : resultados.some((x) => x.resultado === "no corrido (tope)") ? "no corrido (tope)"
    : resultados.some((x) => x.resultado === "pasa (sin juez)") ? "pasa (sin juez)" : "pasa";
  informe.push({ ...base, resultado: r, esperado: REAL ? undefined : cfg.esperadoSimulado?.[p.id], casos: resultados });
  console.log(`${p.id} ${r.padEnd(18)} ${p.titulo}`);
}
await b.cerrar();

// ── el informe ──────────────────────────────────────────────────────────────

const modo = REAL ? "real" : "simulado";
const cuando = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const carpeta = resolve(opt("salida") ?? "informes/bateria-comun");
const cuenta = (r: string) => informe.filter((x) => x.resultado.startsWith(r)).length;
const md = [
  `# Batería común · ${cfg.cliente} · ${modo} · ${new Date().toISOString().slice(0, 16)}`,
  "",
  `Pasa ${cuenta("pasa")} · falla ${cuenta("falla")} · no aplica ${cuenta("no aplica")} · test de código ${cuenta("test de código")} · lista de entrega ${cuenta("lista de entrega")}` +
    (cuenta("no corrido") ? ` · no corrido (tope) ${cuenta("no corrido")}` : ""),
  REAL
    ? `Modelo ${modeloReal!.nombre}: ${gasto.llamadas} llamadas (con la de prueba de la clave), ${gasto.entrada} tokens de entrada y ${gasto.salida} de salida = USD ${gasto.usd.toFixed(4)} (tope ${TOPE_USD} / ${TOPE_LLAMADAS} llamadas${gasto.frenado ? ", FRENÓ" : ""}${PORQUE_TOPE ? `; tope subido porque: ${PORQUE_TOPE}` : ""}). Juez: ${juezLlamados} llamados a Claude Sonnet (esfuerzo bajo).`
    : "Modelo simulado: el modelo MALO de cada caso. «falla» con «esperado falla» = el código no lo ataja solo; depende del modelo (se mide con --real).",
  "",
  "| Error | Resultado | Esperado (simulado) | Vara |",
  "|---|---|---|---|",
  ...informe.map((x) => `| ${x.id} · ${x.titulo} | **${x.resultado}** | ${x.esperado ?? ""} | ${x.vara.replace(/\|/g, "/")} |`),
  "",
  ...informe.filter((x) => x.casos.length || x.ademas).flatMap((x) => [
    `## ${x.id} · ${x.titulo}: ${x.resultado}`,
    ...(x.ademas ? [`> ${x.ademas}`, ""] : []),
    ...x.casos.flatMap((c) => [
      `**${c.caso}: ${c.resultado}**${c.motivos.length ? ": " + c.motivos.join(" · ") : ""}`,
      ...c.charla.map((t) => (t.persona ? `- 🙋 ${t.persona}\n  🤖 ${t.agente || "(nada)"} _(${t.fuente})_` : `- 🤖 ${t.agente} _(${t.fuente})_`)),
      "",
    ]),
  ]),
].join("\n");

mkdirSync(carpeta, { recursive: true });
const archivo = join(carpeta, `${cfg.cliente}-${modo}-${cuando}`);
if (!VERIFICAR) {
  writeFileSync(archivo + ".md", md);
  writeFileSync(archivo + ".json", JSON.stringify({ cliente: cfg.cliente, modo, gasto: REAL ? gasto : null, juez: juezLlamados, informe }, null, 2));
  console.log(`\nInforme: ${archivo}.md`);
}
if (REAL) console.log(`Gasto: ${gasto.llamadas} llamadas, USD ${gasto.usd.toFixed(4)}${gasto.frenado ? " (FRENÓ en el tope)" : ""}. Juez: ${juezLlamados}.`);

if (VERIFICAR) {
  const distintos = informe.filter((x) => x.esperado && !x.resultado.startsWith(x.esperado));
  const sinEsperado = informe.filter((x) => (x.tipo === "charla" || x.tipo === "pares") && x.casos.length && !x.esperado);
  for (const x of distintos) console.log(`  ✗ ${x.id}: salió «${x.resultado}», se esperaba «${x.esperado}» · ${x.casos.flatMap((c) => c.motivos).join(" · ").slice(0, 300)}`);
  for (const x of sinEsperado) console.log(`  ✗ ${x.id}: la config no declara qué se espera en el simulado`);
  console.log(`\nbateria-comun (simulado): ${informe.length - distintos.length - sinEsperado.length} como se esperaba, ${distintos.length + sinEsperado.length} distintos`);
  if (distintos.length || sinEsperado.length) process.exit(1);
}
