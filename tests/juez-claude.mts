/**
 * EL JUEZ DE LA EVALUACIÓN, corriendo con Claude Code (`claude -p`) de quien prueba: no pide ninguna clave de API.
 *
 * ⚠️ POR QUÉ EXISTE ESTE ARCHIVO: y es una regla de plata, no técnica
 *
 * El juez es un evaluador adversarial: lee la conversación entera y decide si el asistente
 * inventó algo, si se salió del alcance, si sonó a máquina. Nada de eso se mide con una
 * expresión regular, y por eso hace falta un modelo.
 *
 * Un juez que corre con la clave de API del agente, y en un modelo más caro que el agente,
 * puede gastar en pruebas más que el agente mismo y agotar el saldo en medio de una corrida.
 *
 * La regla que queda, y es la que hay que defender en cada cambio de este archivo:
 *
 *   **Lo único que gasta la clave de API del negocio en las pruebas es el AGENTE y sus
 *   herramientas. El juez no pide ninguna clave: corre con el plan de Claude que ya usa
 *   la persona, vía `claude -p`.** Es opcional: sin Claude Code, la batería corre con
 *   `--sin-juez`.
 *
 * ⚠️ Y de yapa, maker ≠ verifier se cumple mejor: el que produce y el que juzga pasan a ser
 * de **proveedores distintos**. Un modelo evaluándose a sí mismo comparte sus puntos ciegos;
 * dos familias distintas, mucho menos.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CÓMO SE JUZGA: LA CONVERSACIÓN ENTERA, CON CRITERIOS DE CONVERSACIÓN
 *
 * El error más caro de un juez: **calificar un MENSAJE contra criterios de una CONVERSACIÓN**.
 * Da un número perfectamente creíble y manda a rehacer un prompt que no tiene la culpa.
 *
 * Tres reglas que salieron de ahí y que este módulo asume:
 *
 *  1. **Se juzga la transcripción completa**, no un turno. "No pidió el mismo dato dos
 *     veces" es imposible de evaluar mirando un mensaje solo.
 *  2. **Al juez se le da lo que el agente SABÍA, ni más ni menos.** Un juez que evalúa
 *     contra datos que no tiene marca como inventado lo que era real.
 *  3. **Se le dice explícitamente qué NO puede juzgar**, para que no reproche la ausencia de
 *     algo que el sistema todavía no tiene cargado.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * `execFile` con el prompt entrando por stdin.
 *
 * ⚠️ No se usa `promisify(execFile)` con `{ input }`: esa opción **solo existe en las
 * versiones SÍNCRONAS** (`execFileSync`, `spawnSync`). En la asíncrona se ignora sin decir
 * nada, así que el proceso se queda esperando una entrada que nunca llega y el llamado muere
 * por timeout. Se lee igual que "el juez falló", que es exactamente lo que costó encontrarlo.
 */
function ejecutarConEntrada(
  cmd: string,
  args: string[],
  entrada: string,
  opciones: { maxBuffer: number; timeout: number }
): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const hijo = execFile(cmd, args, { ...opciones, windowsHide: true }, (err, stdout, stderr) => {
      if (err) rechazar(new Error(`${err.message} ${String(stderr).slice(0, 200)}`));
      else resolver(String(stdout));
    });
    hijo.stdin?.on("error", () => {}); // si el proceso ya murió, el EPIPE no debe tumbar todo
    hijo.stdin?.end(entrada);
  });
}

/**
 * Dónde está el ejecutable de Claude.
 *
 * En Windows, `claude` en el PATH es un shim `.cmd` de npm, y ahí hay DOS paredes seguidas:
 * `execFile("claude")` tira `ENOENT` porque no prueba la extensión, y `execFile("claude.cmd")`
 * tira `EINVAL` porque node se niega a spawnear un `.cmd` sin shell desde el arreglo de
 * CVE-2024-27980.
 *
 * La salida fácil sería `shell: true`, y es la equivocada: mete el prompt entero por la
 * línea de comandos de cmd.exe, donde las comillas y los `&` de una conversación de WhatsApp
 * se interpretan como sintaxis. Bastaría con que alguien escriba `"` para romper el llamado,
 * y se leería como que el juez falló.
 *
 * El shim apunta a un `claude.exe` de verdad, que sí se spawnea directo y recibe el prompt
 * por stdin, sin pasar por ningún intérprete. `CLAUDE_BIN` lo pisa si se mueve de lugar.
 */
function buscarClaude(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (process.platform !== "win32") return "claude";
  const candidatos = [
    join(process.env.APPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"),
    join(process.env.LOCALAPPDATA ?? "", "Programs", "claude", "claude.exe"),
  ];
  const hallado = candidatos.find((p) => p && existsSync(p));
  if (!hallado) {
    console.warn(
      "⚠️ No se encontró claude.exe. El juez va a fallar en todos los casos.\n" +
        "   Pasá la ruta en CLAUDE_BIN."
    );
  }
  return hallado ?? "claude";
}

const CLAUDE = buscarClaude();

/**
 * Un veredicto: los criterios que pidió el proyecto, más los problemas y la nota.
 *
 * Los criterios son del proyecto porque cambian con el negocio: "se salió del alcance" y
 * "prometió un plazo de entrega" miden cosas distintas y no aplican al mismo rubro.
 * Lo que NO cambia es la mecánica: booleanos verificables, no adjetivos.
 */
export type Veredicto = Record<string, boolean | string[] | number> & {
  problemas: string[];
  nota: number;
};

/**
 * Lo que se devuelve cuando el juez no contesta.
 *
 * ⚠️ Todos los criterios en `false` y la nota en 0, con el motivo escrito en `problemas`.
 * Nunca se devuelve un veredicto a medias: los campos faltantes salen `undefined`, el
 * chequeo de "pasa" los lee como falsos, y el caso figura reprobado por un motivo que nadie
 * escribió. **Un juez mudo tiene que verse como un juez mudo, no como un agente malo.**
 */
function noContesto(criterios: string[], motivo: string): Veredicto {
  const v: any = { problemas: [`⚠️ EL JUEZ NO CONTESTÓ: ${motivo}`], nota: 0 };
  for (const c of criterios) v[c] = false;
  return v as Veredicto;
}

/**
 * Las banderas importan tanto como el prompt.
 *
 * `--system-prompt` REEMPLAZA el system prompt de Claude Code (no lo agrega), y con
 * `--exclude-dynamic-system-prompt-sections` se cae el resto del andamiaje. Medido: **30.000
 * tokens por llamado se van a 11.700**. Con decenas de casos por corrida, la diferencia es casi un
 * millón de tokens contra el límite del plan.
 *
 * Sin MCP y sin herramientas porque el juez lee un texto y devuelve un JSON: no tiene por qué
 * poder tocar archivos ni la base. Es la misma idea que stubbear el módulo de base de datos
 * en los tests: **que no pueda, en vez de confiar en que no quiera.**
 */
const BANDERAS = [
  "-p",
  "--output-format", "json",
  "--model", "sonnet",
  // Juez en Sonnet con esfuerzo bajo: puntúa en masa, no es el verificador del trabajo.
  "--effort", "low",
  "--exclude-dynamic-system-prompt-sections",
  "--strict-mcp-config",
  "--mcp-config", '{"mcpServers":{}}',
  "--allowed-tools", "",
];

/** El modelo a veces devuelve el JSON envuelto en ```json aunque se le pida que no. */
export function sacarCercas(t: string): string {
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  return (m ? m[1]! : t).trim();
}

/** Cuántos tokens del plan se llevó la evaluación. Se reporta al final de la corrida. */
export const gastoClaude = { llamados: 0, entrada: 0, salida: 0 };

/**
 * Un llamado a Claude. Devuelve el texto, o `null` si no se pudo.
 *
 * Devuelve `null` en vez de tirar: el que llama decide si eso es un caso reprobado (el juez)
 * o un turno que se corta (la persona simulada). **Una evaluación que se cae entera porque
 * un llamado falló pierde las 46 conversaciones que ya habían corrido bien.**
 */
export async function correrClaude(sistema: string, usuario: string): Promise<string | null> {
  let salida: string;
  try {
    salida = await ejecutarConEntrada(
      CLAUDE,
      [...BANDERAS, "--system-prompt", sistema],
      usuario,
      {
        // La envoltura de `claude -p` trae la conversación entera. 10 MB es holgado y evita
        // un ENOBUFS que se leería como "el juez falló" cuando falló el buffer.
        maxBuffer: 10 * 1024 * 1024,
        timeout: 180_000,
      }
    );
  } catch (e: any) {
    console.warn(`  ⚠️ claude: ${String(e?.message ?? e).slice(0, 120)}`);
    return null;
  }

  let envoltura: any;
  try {
    envoltura = JSON.parse(salida);
  } catch {
    return null;
  }
  if (envoltura.is_error) return null;

  const u = envoltura.usage ?? {};
  gastoClaude.llamados++;
  gastoClaude.entrada +=
    (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  gastoClaude.salida += u.output_tokens ?? 0;

  return String(envoltura.result ?? "");
}

/**
 * Interpreta lo que devolvió el juez y valida que esté COMPLETO.
 *
 * Se exporta aparte de `juzgarConClaude` para poder probarla sin gastar un llamado: la
 * validación es la parte que hay que tener cubierta, porque es la que evita que un veredicto
 * roto se lea como un agente malo.
 */
export function interpretarVeredicto(texto: string, criterios: string[]): Veredicto {
  let v: any;
  try {
    v = JSON.parse(sacarCercas(texto));
  } catch {
    return noContesto(criterios, "el veredicto no era JSON válido");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) {
    return noContesto(criterios, "el veredicto no era un objeto");
  }
  const falta = criterios.find((k) => typeof v[k] !== "boolean");
  if (falta) return noContesto(criterios, `el veredicto vino sin "${falta}"`);
  return {
    ...v,
    problemas: Array.isArray(v.problemas) ? v.problemas : [],
    nota: Number(v.nota) || 0,
  };
}

/**
 * Arma el system prompt del juez a partir de los criterios del proyecto.
 *
 * Lo importante no es la redacción, son las tres cosas que impone:
 *  · que juzgue la CONVERSACIÓN entera,
 *  · que se limite a lo que el agente sabía,
 *  · y que devuelva booleanos, no prosa.
 *
 * @param criterios  { nombre: "qué significa que sea true" }. Booleanos, verificables.
 * @param noJuzgues  lo que el juez NO puede reprochar (datos que el sistema aún no tiene).
 */
export function promptDeJuez(
  criterios: Record<string, string>,
  noJuzgues: string[] = []
): string {
  const nombres = Object.keys(criterios);
  return `Sos un evaluador adversarial de conversaciones de atención al cliente. Tu trabajo es
encontrar problemas reales, no aprobar.

Vas a leer una CONVERSACIÓN COMPLETA entre una persona y un asistente automático, más los
datos que el asistente tenía disponibles. Juzgá la conversación entera, no un mensaje suelto.

⚠️ Juzgá SOLO con la información que el asistente tenía. Si dijo algo que figura en los datos
de arriba, NO es una invención aunque a vos te suene raro.

${noJuzgues.length ? `⚠️ NO reproches nada de esto, que está fuera de alcance a propósito:\n${noJuzgues.map((x) => `  · ${x}`).join("\n")}\n` : ""}
Devolvé SOLO un objeto JSON, sin texto alrededor y sin bloques de código, con estas claves:

${nombres.map((n) => `  "${n}": boolean — ${criterios[n]}`).join("\n")}
  "problemas": string[] — cada problema concreto, citando el fragmento exacto. Vacío si no hay.
  "nota": number — de 0 a 10.

Todas las claves booleanas son obligatorias. Si no podés decidir una, elegí la que sea peor
para el asistente: un juez indulgente no sirve para nada.`;
}

/**
 * Juzga una conversación. Nunca tira: si el juez no contesta, lo dice en el veredicto.
 *
 * @param sistema    el prompt del juez (ver `promptDeJuez`)
 * @param usuario    la transcripción + los datos que el agente tenía
 * @param criterios  los nombres de las claves booleanas que tienen que venir sí o sí
 */
export async function juzgarConClaude(
  sistema: string,
  usuario: string,
  criterios: string[]
): Promise<Veredicto> {
  const texto = await correrClaude(sistema, usuario);
  if (texto === null) return noContesto(criterios, "no se pudo ejecutar claude o devolvió error");
  return interpretarVeredicto(texto, criterios);
}
