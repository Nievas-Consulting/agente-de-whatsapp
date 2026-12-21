/**
 * EL TEXTO ROTO DEL MODELO se frena antes de salir.
 *
 * ⭐ El caso: al lead le llegó
 *   "Me pasás el link exacto de la tienda online?}_solver.functions?json doh not needed… уларниң. રહ્યું."
 * El modelo devolvió basura dentro del JSON y el armado solo limpiaba restos al final de una línea.
 * Otro agente tuvo la misma familia: caracteres de control y de ancho cero pegados al texto.
 *
 * El control NO busca frases ni interpreta a nadie: mira HECHOS del texto que el agente escribió.
 *   1. Se barren los caracteres invisibles (control, ancho cero, marcas de dirección): no se ven,
 *      pero rompen el mensaje en el canal o lo vuelven ilegible al copiarlo. No cortan: se sacan.
 *   2. Se corta en la PRIMERA señal objetiva de texto roto:
 *        · una letra de un alfabeto que el agente no usa (cirílico, gujarati, chino…);
 *        · una llave suelta `{` `}` (las marcas `{{clave}}` de los textos del cliente no cuentan);
 *        · un backtick;
 *        · una secuencia de escape literal (`\n`, `\u00e9`) o un resto de JSON (`":`).
 *      Se dejan las ORACIONES COMPLETAS de antes y se anota qué se cortó.
 *   3. Si no queda ninguna oración entera, el texto no sale: el motor lo devuelve a reescribir.
 *
 * Antes de prenderlo en un agente se pasa por todo lo que mandó de verdad (`npx tsx
 * scripts/medir-texto-roto.mts`): de miles de mensajes suele marcar muy pocos, y
 * son basura de verdad. Si marca algo bueno (un cliente que escribe en otro alfabeto), se amplía
 * `alfabetos`, no se apaga el control.
 */

export type OpcionesTextoRoto = {
  /**
   * Los alfabetos (Unicode Script) que el agente usa. Default: latino. Los signos comunes, los
   * números y los emojis siempre valen. Un agente que atiende en ruso suma "Cyrillic".
   */
  alfabetos?: string[];
};

export type ResultadoTextoRoto = {
  /** El texto que puede salir. null = no quedó ninguna oración entera: no sale. */
  texto: string | null;
  /** true si se cortó algo (no cuenta el barrido de invisibles). */
  cortado: boolean;
  /** La señal que disparó el corte y desde dónde, para el detalle del turno. */
  senal?: { tipo: "alfabeto" | "llave" | "backtick" | "escape" | "json"; desde: string };
  /** Cuántos caracteres invisibles se barrieron. */
  barridos: number;
};

// C0 (menos \t \n \r), DEL, C1, ancho cero, marcas y aislamientos de dirección, BOM, separadores
// de línea/párrafo Unicode (WhatsApp los muestra como un salto raro).
// ⚠️ Sin U+200D (ZWJ): arma los emojis compuestos ("❤️‍🔥"); sacarlo los rompe .
const INVISIBLES = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u2028-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/g;
/** Letras de otro alfabeto que se usan como SÍMBOLOS en castellano (unidades): no son texto roto. */
const SIMBOLOS = new Set(["µ", "μ", "Ω", "Δ", "π", "Σ"]);

/** Saca los caracteres invisibles. No corta nada. */
export function barrerInvisibles(texto: string): { texto: string; barridos: number } {
  let barridos = 0;
  const limpio = texto.replace(INVISIBLES, () => {
    barridos++;
    return "";
  }).replace(/\r\n?/g, "\n");
  return { texto: limpio, barridos };
}

const MARCA_CLIENTE = /\{\{\s*[a-z0-9_]+\s*\}\}/gi;

function primeraSenal(texto: string, alfabetos: string[]): { i: number; tipo: NonNullable<ResultadoTextoRoto["senal"]>["tipo"] } | null {
  // Las marcas {{clave}} se tapan con espacios del mismo largo: no son llaves sueltas y los índices no se mueven.
  const t = texto.replace(MARCA_CLIENTE, (m) => " ".repeat(m.length));
  const permitida = new RegExp(`^[${alfabetos.map((a) => `\\p{Script=${a}}`).join("")}]$`, "u");
  const candidatos: { i: number; tipo: NonNullable<ResultadoTextoRoto["senal"]>["tipo"] }[] = [];
  let i = 0;
  for (const ch of t) {
    // Una letra que no es de los alfabetos del agente. Signos, números, emojis: siempre valen.
    if (/\p{L}/u.test(ch) && !permitida.test(ch) && !SIMBOLOS.has(ch)) {
      candidatos.push({ i, tipo: "alfabeto" });
      break;
    }
    i += ch.length;
  }
  const llave = t.search(/[{}]/);
  if (llave >= 0) candidatos.push({ i: llave, tipo: "llave" });
  const tick = t.indexOf("`");
  if (tick >= 0) candidatos.push({ i: tick, tipo: "backtick" });
  const esc = t.search(/\\(?:[nrt"\\]|u[0-9a-f]{4})/i);
  if (esc >= 0) candidatos.push({ i: esc, tipo: "escape" });
  // Solo la forma clave-valor ("texto": "…"): una lista entre comillas ("A", "B") es castellano.
  const json = t.search(/"\s*:\s*["{[\d]/);
  if (json >= 0) candidatos.push({ i: json, tipo: "json" });
  if (!candidatos.length) return null;
  return candidatos.sort((a, b) => a.i - b.i)[0]!;
}

/** Hasta dónde llegan las oraciones COMPLETAS antes de `hasta`: después del último . ! ? … o salto de línea. */
function finDeLaUltimaOracion(texto: string, hasta: number): number {
  const antes = texto.slice(0, hasta);
  let fin = -1;
  for (const m of antes.matchAll(/[.!?…]+["»”)]?(?=\s|$)|\n/g)) fin = m.index! + m[0].length;
  // Una oración que termina justo en la señal ("¿la tienda?}") también está completa.
  const pegada = antes.match(/[.!?…]+["»”)]?$/);
  if (pegada) fin = antes.length;
  return fin;
}

export function cortarTextoRoto(texto: string, o: OpcionesTextoRoto = {}): ResultadoTextoRoto {
  const alfabetos = o.alfabetos?.length ? o.alfabetos : ["Latin"];
  const { texto: limpio, barridos } = barrerInvisibles(texto);
  const senal = primeraSenal(limpio, alfabetos);
  if (!senal) return { texto: limpio.trim() || null, cortado: false, barridos };
  const fin = finDeLaUltimaOracion(limpio, senal.i);
  const queda = fin > 0 ? limpio.slice(0, fin).trim() : "";
  return {
    texto: queda || null,
    cortado: true,
    senal: { tipo: senal.tipo, desde: limpio.slice(senal.i, senal.i + 40) },
    barridos,
  };
}
