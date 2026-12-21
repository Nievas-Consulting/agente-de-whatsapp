/**
 * EL SALUDO SEGÚN LA HORA: la franja del día la sabe el CÓDIGO, no el modelo.
 *
 * ⭐ Por qué: un agente con la hora exacta en «# Ahora» y una regla escrita («buen día o buenas tardes/noches,
 * según la hora») igual se despedía con «buen día» a la tarde y a la noche: el modelo no cruza una cosa con
 * la otra. Lección: lo que depende de un dato que el código ya sabe (la hora, el día) no se le deja al modelo.
 *
 *   1. `franjaDelDia` calcula mañana / tarde / noche con la zona horaria del NEGOCIO, la de su configuración
 *      (`AGENTE_ZONA`): nunca la del servidor ni una fija. Por eso la zona es obligatoria aquí.
 *   2. `lineaDeAhora` se la da al modelo ya traducida, en «# Ahora»: «…, 19:15 · es de tarde: si saludás o
 *      te despedís, «buenas tardes»». Una línea, no una regla más.
 *   3. `corregirSaludo` es la red, determinista y sobre NUESTRO texto: si la respuesta saluda o se despide
 *      con el saludo de otra franja, lo cambia por el de la franja actual (conserva mayúscula y signos).
 *      Nunca frena ni manda respaldo: corrige, sigue y deja anotado qué cambió.
 *
 * Qué cuenta como saludo o despedida: la frase sola, al principio del mensaje u oración (o después de
 * «Hola,» / «Perfecto,»), o como cierre (seguida solo de un nombre, un emoji o un signo). «el martes es buen día
 * para retirar» no se toca. «que tengas (un) buen día» es un DESEO: se cambia entero por el de la franja
 * («que tengas una buena tarde»), así la frase queda bien armada.
 *
 * Se configura por agente (`DefinicionAgente.saludo`) sin tocar el motor; `false` lo apaga.
 */

export type Franja = {
  /** Cómo se nombra en «# Ahora»: «es de <nombre>». */
  nombre: string;
  /** "HH:MM" en la hora del negocio. La franja dura hasta el `desde` de la siguiente (la última da la vuelta). */
  desde: string;
  /** El saludo de la franja, en minúscula: «buenas tardes». */
  saludo: string;
  /** El deseo que reemplaza a «que tengas (un) buen día»: «una buena tarde». */
  deseo: string;
  /** Otras formas que cuentan como saludo de ESTA franja (se reconocen, no se usan para reemplazar). */
  variantes?: string[];
};

export type ConfigSaludo = { franjas?: Franja[] };

/** Argentina: 05:00–12:59 mañana, 13:00–19:59 tarde, 20:00–04:59 noche. */
export const FRANJAS_AR: Franja[] = [
  { nombre: "mañana", desde: "05:00", saludo: "buen día", deseo: "un buen día", variantes: ["buenos días", "buen dia", "buenos dias"] },
  { nombre: "tarde", desde: "13:00", saludo: "buenas tardes", deseo: "una buena tarde", variantes: ["buena tarde"] },
  { nombre: "noche", desde: "20:00", saludo: "buenas noches", deseo: "una buena noche", variantes: ["buena noche"] },
];

const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

function minutoEnLaZona(instante: Date, zona: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instante).map((x) => [x.type, x.value]),
  );
  return Number(p.hour) * 60 + Number(p.minute);
}

/** La franja de `instante` en la hora del negocio. */
export function franjaDelDia(instante: Date, zona: string, config: ConfigSaludo = {}): Franja {
  const franjas = [...(config.franjas?.length ? config.franjas : FRANJAS_AR)].sort((a, b) => minutos(a.desde) - minutos(b.desde));
  const m = minutoEnLaZona(instante, zona);
  // La última que ya empezó; antes de la primera, sigue la última del día anterior (la noche).
  return [...franjas].reverse().find((f) => minutos(f.desde) <= m) ?? franjas[franjas.length - 1]!;
}

/** La línea de «# Ahora»: la fecha con el día de la semana, y la franja ya traducida. */
export function lineaDeAhora(instante: Date, zona: string, config: ConfigSaludo | false = {}): string {
  // Al prompt va el DÍA DE LA SEMANA, no solo la fecha sin él, "el martes" se calcula mal.
  const fecha = new Intl.DateTimeFormat("es-AR", {
    timeZone: zona, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(instante);
  if (config === false) return fecha;
  const f = franjaDelDia(instante, zona, config);
  return `${fecha} · es de ${f.nombre}: si saludás o te despedís, «${f.saludo}»`;
}

// ── la red sobre la salida ──────────────────────────────────────────────────

export type CambioDeSaludo = { de: string; a: string };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const L = "\\p{L}";
/** Lo que va pegado a un saludo sin cambiar que sea saludo: espacios, emojis. */
const ADORNO = "[\\s\\p{Extended_Pictographic}\\u{FE0F}\\u{200D}\\u{1F3FB}-\\u{1F3FF}]*";

/** Copia el formato del original: TODO MAYÚSCULA, Primera mayúscula, o minúscula. */
function conElFormato(original: string, nuevo: string): string {
  if (original === original.toUpperCase() && original !== original.toLowerCase()) return nuevo.toUpperCase();
  if (original[0] && original[0] === original[0].toUpperCase() && original[0] !== original[0].toLowerCase()) return nuevo[0]!.toUpperCase() + nuevo.slice(1);
  return nuevo;
}

/** ¿La frase en [i, j) funciona como saludo o despedida? */
function esSaludo(texto: string, i: number, j: number): boolean {
  const antes = texto.slice(0, i);
  const despues = texto.slice(j);
  // Lo de antes, dentro de la misma oración (los signos de apertura ¿ ¡ y un emoji también la cortan).
  let corte = 0;
  for (const m of antes.matchAll(/[.!?…\n¿¡]|\p{Extended_Pictographic}/gu)) corte = m.index! + m[0].length;
  const oracion = antes.slice(corte);
  // Sigue una palabra en minúscula sin coma: es parte de otra frase («buen día para retirar»).
  // Salvo lo que sigue a un saludo: la devolución («buen día para vos también», «buenas tardes a todos») y
  // otra despedida unida con «y» («buen día y gracias», «buen día y éxitos»).
  const sigueSaludo = /^\s+(?:(?:para|a)\s+(?:vos|usted|ustedes|ti|todos|todas)|también|y\s+(?:gracias|muchas|éxitos|exitos|suerte|saludos|un\s+abrazo|abrazo|hasta|nos\s+vemos|que\s|buen|buena))(?!\p{L})/iu.test(despues);
  if (new RegExp(`^\\s+\\p{Ll}`, "u").test(despues) && !sigueSaludo) return false;
  // Lo de antes tiene que dejarla suelta: nada, una coma («Perfecto,» «Gracias por escribir,»), una «y» («Gracias y»)
  // o «Hola (Ana)». «el martes es buen día.» no: la frase es parte de la oración.
  const previo = oracion.replace(new RegExp(`${ADORNO.slice(0, -1)}+`, "gu"), " ").trim();
  const hola = /^hola(?:\s+\p{Lu}\p{L}*)?$/iu.test(previo);
  if (!previo || hola) return true;
  if (!/(?:,|\sy)$/iu.test(previo)) return false;
  // Cierre: después solo vienen un nombre, emojis y un signo, o una pregunta nueva, o el final.
  const cierre = new RegExp(`^(?:\\s*,?\\s*\\p{Lu}${L}*)?${ADORNO}(?:[.!…]|[,;]?${ADORNO}[¿¡]|[,;]?${ADORNO}$|\\n)`, "u");
  if (cierre.test(despues)) return true;
  // Apertura después de una muletilla corta con coma («Hola, buen día, te escribo…»).
  return previo.split(/\s+/).length <= 3;
}

/**
 * Cambia el saludo o la despedida de otra franja por el de `franja`. Solo toca lo que funciona como saludo
 * (ver arriba) y los deseos «que tengas (un) buen día». Devuelve el texto y qué cambió.
 */
export function corregirSaludo(texto: string, franja: Franja, config: ConfigSaludo = {}): { texto: string; cambios: CambioDeSaludo[] } {
  const franjas = config.franjas?.length ? config.franjas : FRANJAS_AR;
  const ajenas = franjas.filter((f) => f.saludo !== franja.saludo).flatMap((f) => [f.saludo, f.deseo.replace(/^un[a]?\s+/i, ""), ...(f.variantes ?? [])]);
  const propias = new Set([franja.saludo, franja.deseo.replace(/^un[a]?\s+/i, ""), ...(franja.variantes ?? [])].map((s) => s.toLowerCase()));
  const formas = [...new Set(ajenas.map((s) => s.toLowerCase()))].filter((s) => !propias.has(s)).sort((a, b) => b.length - a.length);
  const cambios: CambioDeSaludo[] = [];
  if (!formas.length) return { texto, cambios };
  const alt = formas.map(esc).join("|");

  // 1. Los deseos: «que tengas (un) (muy) buen día» → «que tengas una buena tarde».
  const deseo = new RegExp(`(?<!${L})(que\\s+(?:tengas|tenga|tengan|tengás|pases|pase|pasen|pasés)\\s+)((?:un[a]?\\s+)?(?:muy\\s+)?(?:${alt}))(?!${L})`, "giu");
  let salida = texto.replace(deseo, (_m, que: string, frase: string) => {
    const a = conElFormato(frase, franja.deseo);
    cambios.push({ de: que + frase, a: que + a });
    return que + a;
  });

  // 2. Los saludos y despedidas sueltos.
  const suelto = new RegExp(`(?<!${L})(?:${alt})(?!${L})`, "giu");
  salida = salida.replace(suelto, (m: string, i: number, todo: string) => {
    if (!esSaludo(todo, i, i + m.length)) return m;
    const a = conElFormato(m, franja.saludo);
    cambios.push({ de: m, a });
    return a;
  });
  return { texto: salida, cambios };
}
