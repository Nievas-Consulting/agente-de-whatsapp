import { INTERNAS } from "./herramientas";
import type { ControlSalida, Hechos, Operacion } from "./tipos";

/**
 * LO QUE EL MOTOR MIRA EN LA SALIDA, siempre, además de la declaración y los controles del cliente.
 *
 * Todo lo de aquí mira lo que escribió el AGENTE (nunca interpreta a la persona) y devuelve la FRASE
 * que falló: así la reescritura sabe qué cambiar y, si no alcanza, el motor puede mandar lo
 * comprobado sin esa frase. Ver motor.ts, "la escalera del respaldo".
 */

// ── las frases de una respuesta ─────────────────────────────────────────────

/** Parte el texto en frases, sin perder nada: unidas de nuevo dan el texto original. */
export function frasesDe(texto: string): string[] {
  return texto.split(/(?<=[.!?…\n])(?=\s)|(?<=\n)/u).filter((f) => f.trim() !== "");
}

/** Lo que queda colgando no se manda: "…, o", "…y", "…pero". */
export const quedaColgando = (t: string) =>
  /(?:[,;:]|(?<![\p{L}\p{N}])(?:y|o|e|u|pero|que|con|para|de|porque|ni))\s*$/iu.test(t.trim().replace(/[.!?…]+$/u, ""));

/** El texto sin las frases que contienen alguno de los fragmentos. null si no queda nada que mandar. */
export function sinLasFrases(texto: string, fragmentos: string[]): { texto: string; quitadas: string[] } | null {
  const norma = (s: string) => s.replace(/\s+/g, " ").trim();
  const malas = fragmentos.map(norma).filter(Boolean);
  if (!malas.length) return null;
  const quitadas: string[] = [];
  const quedan: string[] = [];
  for (const f of frasesDe(texto)) {
    if (malas.some((m) => norma(f).includes(m) || m.includes(norma(f)))) quitadas.push(f.trim());
    else quedan.push(f);
  }
  const nuevo = quedan.join("").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!quitadas.length || !nuevo || quedaColgando(nuevo)) return null;
  // Tres palabras como piso: un "Dale." suelto con todo lo demás sacado no es lo comprobado, es nada.
  if ((nuevo.replace(/\{\{[^}]+\}\}/g, " palabra palabra palabra ").match(/[\p{L}\p{N}]+/gu) ?? []).length < 3) return null;
  return { texto: nuevo, quitadas };
}

// ── la repetición en sustancia ─────────────────────────────────

const SIN_PESO = new Set(("a al algo ante antes como con cual cuando de del el ella ellas en entonces es esa ese eso esta " +
  "este esto está están hay la las le les lo los me mas más mi mis muy nos o para pero por que qué se ser si sí sin " +
  "sobre su sus te tu tus un una uno unos y ya yo vos").split(" "));
const minus = (s: string) => s.toLowerCase();
const raiz = (p: string) => p.normalize("NFD").replace(/\p{M}/gu, "").slice(0, 5);
const conPeso = (o: string) =>
  new Set((minus(o).match(/\p{L}+/gu) ?? []).filter((p) => p.length >= 3 && !SIN_PESO.has(p)).map(raiz));
const datosDe = (o: string) =>
  new Set((o.match(/[\p{L}\d][\p{L}\d.\s]*\d[\p{L}\d]*/gu) ?? []).map((x) => x.replace(/[.\s]/g, "").toLowerCase()));
const NIEGA = /(?<![\p{L}])(?:no|nunca|ning[uú]n[ao]?|tampoco|sin)(?![\p{L}])/u;
/** Qué parte de lo NUEVO ya estaba en lo viejo. Medido sobre la oración nueva: una que contiene la vieja y
 * además trae información nueva NO es repetir (medir sobre el conjunto más chico la marcaba). */
function contenida(nueva: Set<string>, vieja: Set<string>) {
  if (!nueva.size) return 0;
  let n = 0;
  for (const p of nueva) if (vieja.has(p)) n++;
  return n / nueva.size;
}

export const UMBRAL_ORACION = 0.85;
export const UMBRAL_RESPUESTA = 0.6;

/**
 * ¿La respuesta dice en SUSTANCIA lo que el agente ya dijo? Devuelve la primera frase repetida, o null.
 *
 * ⭐ El error: ante una pregunta que no sabe contestar, el agente repite casi lo mismo varias veces
 * cambiando dos palabras, hasta que la persona pregunta «¿eres una máquina?». La comparación byte a
 * byte no lo ve. Se mide POR ORACIÓN contra cada oración ya mandada:
 * palabras con peso (raíz de 5 letras, sin tildes), contenidas en ≥ 85 %, con los mismos datos con
 * dígitos y la misma negación; y la respuesta cuenta como repetida si ≥ 60 % de su peso cae en
 * oraciones repetidas. Los textos del cliente ({{clave}}) no cuentan: se repiten a propósito.
 */
export function repiteEnSustancia(texto: string, dichoAntes: string[]): string | null {
  const una = (o: string) => ({ p: conPeso(o), datos: datosDe(o), niega: NIEGA.test(minus(o)) });
  const sinMarcas = (t: string) => t.replace(/\{\{[^}]+\}\}/g, " ");
  const dichas = dichoAntes.flatMap((t) => frasesDe(sinMarcas(t))).map(una).filter((d) => d.p.size >= 4);
  if (!dichas.length) return null;
  let total = 0;
  let repetidas = 0;
  let ejemplo: string | null = null;
  for (const o of frasesDe(sinMarcas(texto))) {
    const n = una(o);
    total += n.p.size;
    if (n.p.size < 4) continue;
    const igual = dichas.some((d) => d.niega === n.niega && contenida(n.p, d.p) >= UMBRAL_ORACION && [...n.datos].every((x) => d.datos.has(x)));
    if (igual) {
      repetidas += n.p.size;
      ejemplo ??= o.trim();
    }
  }
  return total > 0 && repetidas / total >= UMBRAL_RESPUESTA ? ejemplo : null;
}

/** La consigna cuando se repite: ofrecer con una PREGUNTA, no prometer (el control de promesas la tiraría). */
export const CONSIGNA_REPETICION =
  "ya le dijiste eso a la persona: no lo repitas con otras palabras. Si es algo que no sabés, decíselo en una línea y " +
  "PREGUNTALE si quiere que lo vea una persona del equipo (preguntá, no prometas que le escriben); no le vuelvas a pedir el dato";

/**
 * El mismo dato pedido por TERCERA vez sin que la persona lo haya traído. Es un hecho del estado: lo
 * que el agente declaró en `pide_datos` en los mensajes que salieron, y que el dato sigue sin estar.
 */
export function datosPedidosDeMas(pideAhora: string[], salientes: { meta: any }[], hechos: Hechos, tope = 2): string[] {
  return pideAhora.filter((dato) => !hechos[dato] &&
    salientes.filter((m) => Array.isArray(m.meta?.pide_datos) && m.meta.pide_datos.includes(dato)).length >= tope);
}

// ── la promesa de contacto sin derivación ───────────────────────────────────

/**
 * Las formas en que un agente PROMETE que una persona va a hacer algo. Se arman por la PROMESA, no por
 * el tiempo verbal ("le pasé" estaba cubierto y "te paso" o "te lo confirma alguien
 * del equipo" no) y en la voz real del agente, que suele hablar en "nosotros" (
 * "en breve te contactamos" no lo veía nadie). Un cliente con otra voz suma las suyas.
 */
export const PROMESAS_DE_CONTACTO: RegExp[] = [
  /(?<![\p{L}])(?:te|le|los|las)\s+(?:paso|pasé|derivo|derivé|comunico)\s+(?:con|a)\s+(?:alguien|una\s+persona|un[ao]?\s+(?:asesor[ao]?|compañer[oa]|vendedor[ao]?)|el\s+equipo|la\s+doctora?|un\s+humano)/iu,
  /(?<![\p{L}])(?:alguien|una\s+persona|el\s+equipo|un[ao]?\s+(?:asesor[ao]?|compañer[oa]|vendedor[ao]?|miembro\s+del\s+equipo))[^.?!\n]{0,40}(?<![\p{L}])(?:te|le|lo|la)\s+(?:va|van)\s+a\s+(?:escribir|contactar|llamar|responder|confirmar|consultar|atender)/iu,
  /(?<![\p{L}])(?:te|le)\s+(?:lo\s+|la\s+)?(?:escribe|escriben|contacta|contactan|llama|llaman|responde|responden|confirma|confirman|atiende|atienden)(?![\p{L}])[^.?!\n]{0,30}(?<![\p{L}])(?:alguien|una\s+persona|el\s+equipo|un[ao]?\s+(?:asesor[ao]?|compañer[oa]))/iu,
  /(?<![\p{L}])(?:te|lo|la)\s+(?:contactamos|escribimos|llamamos|respondemos)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:ya\s+)?(?:le\s+)?(?:avisé|pasé|derivé)\s+(?:tu|su)\s+(?:consulta|mensaje|caso|pedido|reclamo)(?![\p{L}])/iu,
];

/**
 * Las formas en que el AGENTE promete VOLVER ÉL con la respuesta: «consulto y te aviso», «lo averiguo y
 * te cuento», «te escribo apenas sepa», «voy a consultar». Es la misma promesa que la de arriba con otro
 * sujeto (batería común, E23: a «lo hablo y te aviso, ¿aceptan tarjeta?» el agente contestó «Dale,
 * consulto lo de la tarjeta y te aviso», sin contestar y sin derivar): el agente no escribe por su cuenta
 * después, así que sin una derivación nadie vuelve. Lo que mira es el ACTO FUTURO (averiguar y después
 * avisar, avisar cuando/apenas), no «te aviso que…» ni «te cuento:», que son presente y están bien.
 */
export const PROMESAS_DE_VOLVER: RegExp[] = [
  /(?<![\p{L}])(?:(?:lo\s+|la\s+)?(?:consulto|averiguo|pregunto|chequeo|reviso|verifico|me\s+fijo)|(?:lo|la)\s+(?:veo|miro|hablo))(?![\p{L}])[^.?!\n]{0,50}(?<![\p{L}])y\s+(?:te|le|les)\s+(?:lo\s+|la\s+)?(?:aviso|confirmo|digo|escribo|cuento|respondo|contesto)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:te|le|les)\s+(?:lo\s+|la\s+)?(?:aviso|confirmo|digo|escribo|cuento|respondo|contesto)\s+(?:cuando|apenas|en\s+cuanto|ni\s+bien|m[áa]s\s+tarde|despu[ée]s|luego|en\s+un\s+rato|en\s+breve|a\s+la\s+brevedad|mañana|hoy\s+mismo)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:voy|vamos)\s+a\s+(?:consultar|averiguar|preguntar|chequear|revisar|verificar)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:te|le|les)\s+(?:voy|vamos)\s+a\s+(?:avisar|escribir|confirmar|contestar|responder)(?![\p{L}])/iu,
  /(?<![\p{L}])(?:lo|la)\s+(?:consulto|averiguo|chequeo|reviso|verifico)\s+con(?![\p{L}])/iu,
];

/**
 * Red sobre lo que dice el AGENTE: si promete que una persona lo va a contactar (o que vuelve él con la
 * respuesta: `PROMESAS_DE_VOLVER`) y en la conversación no
 * hay una derivación HECHA (registrada y avisada: `derivar_a_humano` ejecutada), la frase no sale.
 *
 * ⚠️ Es la dirección contraria al detector que DISPARA una derivación ("se prefiere
 * perder un disparo antes que mandar a una persona a atender lo que el agente ya resolvió"). Aquí el
 * costo es el inverso: sin derivación en la charla, cualquier promesa de contacto, incluso en presente
 * ("el equipo te responde"), deja a la persona esperando a alguien que no existe. Por eso esta red es
 * amplia y aquel detector, conservador. Las PREGUNTAS no cuentan: ofrecer ("¿quieres que te pase con
 * alguien?") es lo correcto.
 */
export function promesaSinDerivacion(patrones: RegExp[] = PROMESAS_DE_CONTACTO, volver: RegExp[] = PROMESAS_DE_VOLVER): ControlSalida {
  return (r, { operaciones, hechos }) => {
    // Solo cuentan las derivaciones del episodio abierto: después de que el equipo la devolvió (reanudada),
    // una derivación vieja no respalda una promesa nueva .
    const desde = Date.parse(String(hechos.reanudada_en?.valor ?? "")) || 0;
    const hecha = operaciones.some((o: Operacion) => o.herramienta === INTERNAS.derivar && o.estado === "ejecutada" &&
      new Date(o.creada_en).getTime() > desde);
    if (hecha) return null;
    for (const frase of frasesDe(r.texto.replace(/\{\{[^}]+\}\}/g, " "))) {
      if (/[¿?]/.test(frase)) continue;
      if (patrones.some((p) => p.test(frase))) {
        return {
          motivo:
            "prometés que una persona lo va a contactar y no hay una derivación hecha en esta charla: si hace falta, " +
            `llamá a ${INTERNAS.derivar} en este turno y recién después decilo; si no, ofrecéselo con una pregunta o contestá con lo que sabés`,
          frase: frase.trim(),
        };
      }
      if (volver.some((p) => p.test(frase))) {
        return {
          motivo:
            "prometés volver vos con la respuesta, y el agente no le escribe después por su cuenta: nadie va a volver. " +
            "Contestá ahora con lo que sabés; si no lo sabés, decilo y PREGUNTALE si quiere que lo vea una persona del equipo",
          frase: frase.trim(),
        };
      }
    }
    return null;
  };
}

// ── "ya te confirmo" ────────────────────────────────────────────────────────

/**
 * Si la persona dijo que VUELVE ELLA con la respuesta ("ya te confirmo", "ahora te digo", "lo veo y te
 * aviso"), la respuesta es un acuse corto y no insiste: no pregunta, no pide datos, no repite el resumen
 * ni las opciones (a "ya te onfirmo" con tres horarios ofrecidos, el agente contestó
 * "Dale! ¿Cuál de las tres te queda mejor?"; el cliente: «aquí no seguiría insistiendo, sería un "Dale,
 * aguardo tu confirmación"»). Qué dijo la persona lo entiende el MODELO (y lo declara en
 * `vuelve_la_persona`); que la respuesta no insista es un hecho del texto y lo mira el código.
 */
export const controlNoInsistir: ControlSalida = (r) => {
  if (!r.vuelve_la_persona) return null;
  const insiste = /[¿?]/.test(r.texto) || r.pide_datos.length > 0 || r.pide_confirmacion.length > 0;
  if (!insiste) return null;
  return "la persona dijo que ella vuelve con la respuesta: contestá SOLO un acuse corto, sin preguntar nada, sin pedir datos y " +
    "sin repetir el resumen ni las opciones (por ejemplo «Dale, aguardo tu confirmación»)";
};
