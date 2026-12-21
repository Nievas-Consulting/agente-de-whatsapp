#!/usr/bin/env node
/**
 * secretos-reales.mjs: LA SEGUNDA PASADA del control de secretos.
 *
 * ── QUÉ HACE, Y POR QUÉ NO ALCANZA CON grep-secretos.sh ───────────────────────────────────
 * `grep-secretos.sh` busca cosas con FORMA de secreto (`sk-`, `xoxb-`, un DSN con password).
 * Este script hace lo contrario: toma los valores REALES que el proyecto tiene en sus archivos
 * de credenciales (`.mcp.json`, `.env*`, `.secrets/`) y busca esos valores exactos dentro de
 * todo lo versionado.
 *
 * ── EL ERROR QUE LO ORIGINÓ ───────────────────────────────────────────────────────────────
 * Una búsqueda por patrones puede dar un repositorio por limpio y dejar pasar secretos vivos:
 *  · una password de Postgres en un script y en un `CLAUDE.md`, desde el commit inicial (el patrón que
 *    la habría cazado, `postgres://usuario:password@`, no estaba);
 *  · una API key escrita como texto suelto en un documento viejo;
 *  · una API key repetida en varios scripts.
 * Buscar patrones encuentra lo que PARECE un secreto. Comparar contra los valores reales
 * encuentra lo que ES un secreto. Son dos pasadas distintas y hacen falta las dos.
 *
 * ── LA PRECISIÓN IMPORTA TANTO COMO LA COBERTURA ──────────────────────────────────────────
 * La primera versión tomaba cualquier cadena larga de los archivos de credenciales y ladraba por
 * ids de herramientas, carpetas de Drive y hasta nombres de variables. **Un detector que ladra
 * siempre se ignora**, y el día que acierta ya nadie lo mira. Por eso un valor entra a la
 * comparación solo si (a) tiene formato inequívoco de credencial, (b) su CLAVE dice que lo es
 * (`*_TOKEN`, `*_KEY`, `password`…), o (c) es el password de un DSN.
 *
 * ── USO ───────────────────────────────────────────────────────────────────────────────────
 *   node scripts/secretos-reales.mjs                                   (desde la carpeta del proyecto)
 *   node …/secretos-reales.mjs [carpeta] --secretos <archivo> [--secretos <otro>]
 *     suma archivos de credenciales que viven FUERA del repo (los secretos de un servidor de
 *     pruebas en ~/.ssh, por ejemplo): se leen como un `.env` y sus valores se buscan igual.
 *     Si un archivo no existe, sale con 2 (un archivo mal escrito no puede dar "limpio").
 * Sale con código 1 si encuentra algo. Nunca imprime el valor completo: solo path, línea y los
 * primeros 6 caracteres, para poder identificarlo sin volver a filtrarlo en un log o un chat.
 *
 * 🔴 ── Córrelo DESPUÉS DEL `git add`, NO ANTES ─────────────────────────────────────────────
 * Mira `git ls-files`, o sea **solo lo que git ya conoce**. Un archivo nuevo con un secreto
 * adentro, todavía sin `git add`, le da INVISIBLE y el script dice "limpio". Es un falso
 * negativo silencioso, que es el peor modo de falla posible en un detector de secretos: te
 * deja tranquilo justo cuando tenías que preocuparte.
 * Se comprueba plantando un canario a propósito: con el archivo
 * sin agregar no mordió; con el archivo agregado, sí. **El orden correcto es
 * `git add -A` → correr los tres detectores → `git commit` → `git push`.**
 */
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ARGS = process.argv.slice(2);
/** Archivos de credenciales de afuera del repo (--secretos <archivo>, se puede repetir). */
const EXTRAS = ARGS.flatMap((a, i) => (ARGS[i - 1] === "--secretos" ? [a] : []));
if (ARGS.length && ARGS[ARGS.length - 1] === "--secretos") { console.error("secretos-reales: --secretos va con un archivo."); process.exit(2); }
const RAIZ = ARGS.find((a, i) => a !== "--secretos" && ARGS[i - 1] !== "--secretos") || process.cwd();

/** Formatos inequívocos: si un valor tiene esta pinta, es una credencial venga de donde venga. */
const FORMATOS = [
  /xox[bapes]-[A-Za-z0-9-]{10,}/g,
  /shpat_[0-9a-fA-F]{16,}/g,
  /sk-[A-Za-z0-9_-]{20,}/g,
  /key_[0-9a-f]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /[0-9]{6,8}:[0-9a-f]{32}/g,
];
/** Nombres de clave que declaran que el valor es un secreto. */
const CLAVE_SECRETA = /(token|secret|password|passwd|api[_-]?key|apikey|_key$|bearer|credential|clave|dsn|connection_string|^valor$|^value$)/i;
/** Valores de ejemplo: no son secretos aunque estén en un archivo de credenciales. */
const PLACEHOLDER = /(reemplazar|pendiente|cambiar|ejemplo|example|placeholder|xxxx|tu[_-]?token|your[_-]|<|>)/i;
/** Un secreto corto no se puede buscar sin llenar todo de falsos positivos. */
const MIN = 16;
/** Claves que SUENAN a secreto y no lo son (Google service account, dumps de n8n). */
const CLAVE_NO_SECRETA = /^(token_uri|auth_uri|auth_provider_x509_cert_url|client_x509_cert_url|universe_domain|client_email|project_id|type|id|name|webhookId|versionId|instanceId|templateCredsSetupCompleted)$/i;

const valores = new Set();
let FUENTE_ACTUAL = "";
const origen = new Map();
const agregar = (v) => {
  // Una URL nunca es el secreto: puede CONTENERLO (y para eso está la regla de DSN), pero
  // `https://oauth2.googleapis.com/token` bajo la clave `token_uri` es documentación pública.
  if (!v || v.length < MIN || PLACEHOLDER.test(v) || /^https?:\/\//i.test(v)) return;
  valores.add(v); if (!origen.has(v)) origen.set(v, FUENTE_ACTUAL);
};
const porFormato = (txt) => { for (const re of FORMATOS) for (const m of txt.match(re) || []) agregar(m); };
/** Passwords de manual: aparecen en los `.example` y en la documentacion de terceros. */
const PASS_DE_MANUAL = /^(password|passwd|pass|clave|secret|changeme|mypassword|mipassword|postgres|admin|root|test)$/i;
const porDSN = (txt) => {
  // El password de un DSN entra aunque sea corto: es de lo que más se filtra, pegado en una URL de conexión.
  for (const m of txt.matchAll(/[a-z]+(?:ql)?:\/\/[^:/@\s"']+:([^@\s"']{8,})@/gi)) {
    const v = m[1];
    if (PLACEHOLDER.test(v) || PASS_DE_MANUAL.test(v)) continue;
    valores.add(v); if (!origen.has(v)) origen.set(v, FUENTE_ACTUAL);
  }
};

function delJson(obj, clavePadre = "") {
  if (typeof obj === "string") {
    if (CLAVE_SECRETA.test(clavePadre) && !CLAVE_NO_SECRETA.test(clavePadre)) agregar(obj);
    porFormato(obj); porDSN(obj);
  } else if (Array.isArray(obj)) {
    for (const v of obj) delJson(v, clavePadre);
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) delJson(v, k);
  }
}

const fuentes = [];
for (const f of readdirSync(RAIZ)) {
  // Los `.example` son la PLANTILLA: sus valores son de mentira y meterlos como "reales" hace que
  // el detector marque toda la documentacion que use el mismo ejemplo.
  if (f.endsWith(".example")) continue;
  if (f === ".mcp.json" || f.startsWith(".env")) fuentes.push(join(RAIZ, f));
}
const sec = join(RAIZ, ".secrets");
if (existsSync(sec)) {
  const walk = (d) => {
    for (const f of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (statSync(p).size < 5_000_000) fuentes.push(p);
    }
  };
  walk(sec);
}

for (const e of EXTRAS) {
  if (!existsSync(e) || !statSync(e).isFile()) { console.error(`secretos-reales: no existe el archivo de --secretos ${e}.`); process.exit(2); }
  fuentes.push(e);
}

for (const f of fuentes) {
  FUENTE_ACTUAL = f;
  let txt = "";
  try { txt = readFileSync(f, "utf8"); } catch { continue; }
  // Un backup de workflow guardado en .secrets/ NO es un archivo de credenciales: es un artefacto
  // lleno de ids, expresiones y nombres. Tomarlo como fuente hace que el detector ladre por medio
  // repo. Se reconoce por su forma (nodes + connections) y se saltea.
  if (/"nodes"\s*:\s*\[/.test(txt) && /"connections"\s*:/.test(txt)) { porFormato(txt); porDSN(txt); continue; }
  porFormato(txt); porDSN(txt);
  if (f.endsWith(".json")) {
    try { delJson(JSON.parse(txt)); } catch { /* si no parsea, quedan formato + DSN */ }
  }
  for (const linea of txt.split("\n")) {
    // `CLAVE=valor` de un .env y `Valor: xxx` / `Password: xxx` de un .md de credenciales.
    // El valor tiene que ser lo ULTIMO de la linea: si despues hay mas texto (por ejemplo
    // "id `x` / nombre `y`") es una linea descriptiva y lo que hay entre backticks son
    // identificadores, no el secreto. Sin esa condicion el detector ladra por media documentacion.
    const kv = linea.match(/^\s*(?:[-*]\s*)?(?:\*\*)?([A-Za-z\u00c0-\u017f0-9_ .-]{1,30}?)(?:\*\*)?\s*[=:]\s*["'`]?([^"'`\s]{16,})["'`]?\s*$/);
    if (kv && CLAVE_SECRETA.test(kv[1].trim())) agregar(kv[2]);
  }
}

const reales = [...valores];
if (!reales.length) {
  console.log("secretos-reales: no encontré credenciales locales para comparar (es normal si las claves viven solo en el servidor).");
  process.exit(0);
}

let versionados;
try {
  versionados = execFileSync("git", ["-C", RAIZ, "ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n").filter(Boolean);
} catch {
  console.error("secretos-reales: esto se corre dentro de un repo git.");
  process.exit(2);
}

let hallazgos = 0;
for (const rel of versionados) {
  const p = join(RAIZ, rel);
  let txt;
  try {
    if (statSync(p).size > 8_000_000) continue;
    txt = readFileSync(p, "utf8");
  } catch { continue; }
  for (const v of reales) {
    const i = txt.indexOf(v);
    if (i === -1) continue;
    const linea = txt.slice(0, i).split("\n").length;
    console.log(`${rel}:${linea} · valor REAL de una credencial local · ${v.slice(0, 6)}… ${process.env.SR_DEBUG ? "[de " + origen.get(v) + "]" : ""}`);
    hallazgos++;
  }
}

if (hallazgos) {
  console.error(`\nsecretos-reales: ${hallazgos} coincidencia(s) con credenciales que el proyecto usa de verdad.`);
  console.error("Sácalas del archivo (deja un puntero a la variable), ROTA la credencial si el repo la vio, y vuelve a correr.");
  process.exit(1);
}
console.log(`secretos-reales: limpio (${reales.length} credenciales locales contrastadas contra ${versionados.length} archivos).`);
