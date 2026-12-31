import { createHash } from "node:crypto";
import type { ContextoHerramienta, EsquemaJson, Herramienta, Requisito } from "./tipos";
import type { HerramientaParaElModelo } from "./modelo";

/**
 * EL REGISTRO DE HERRAMIENTAS: lo que el modelo puede pedir y las reglas que lo autorizan.
 *
 * ⭐ Una herramienta que acepta lo que el modelo le da está rota.
 * Por eso, antes de ejecutar, el código valida los argumentos contra el esquema y los
 * requisitos contra el estado. Y una herramienta que rechaza NO tira: devuelve por qué no
 * corrió y qué hacer en su lugar, que es una instrucción que el modelo puede seguir en el mismo
 * turno. Un `throw` traba la charla; un "no, porque…" la sigue.
 */

// ── requisitos de uso común ─────────────────────────────────────────────────

/** El estado tiene que tener este dato. Con `verificado`, además tiene que haberlo verificado una herramienta. */
export const tieneDato = (dato: string, opciones: { verificado?: boolean; que?: string } = {}): Requisito => ({
  que: opciones.que ?? (opciones.verificado ? `"${dato}" verificado con una herramienta` : `"${dato}" de la persona`),
  cumple: (_args, ctx) => {
    const h = ctx.hechos[dato];
    return !!h && (!opciones.verificado || h.origen === "verificado");
  },
});

// ── validación de argumentos ────────────────────────────────────────────────

const tipoDe = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v === "number" && Number.isInteger(v) ? "integer" : typeof v);

/**
 * Validación mínima y suficiente: obligatorios presentes, tipos primitivos, enums y que no
 * vengan campos inventados. No es un validador completo de JSON Schema a propósito: una
 * dependencia más por esto no se paga.
 */
export function validarArgumentos(esquema: EsquemaJson, args: Record<string, unknown>): string[] {
  const errores: string[] = [];
  for (const r of esquema.required ?? []) {
    if (args[r] === undefined || args[r] === null || args[r] === "") errores.push(`falta "${r}"`);
  }
  for (const [k, v] of Object.entries(args)) {
    const p = esquema.properties[k];
    if (!p) {
      if (esquema.additionalProperties === false) errores.push(`"${k}" no es un parámetro`);
      continue;
    }
    if (v === undefined || v === null) continue;
    const t = tipoDe(v);
    if (p.type && !(p.type === t || (p.type === "number" && t === "integer"))) {
      errores.push(`"${k}" tiene que ser ${p.type} y vino ${t}`);
    }
    if (p.enum && !p.enum.includes(v)) errores.push(`"${k}" tiene que ser uno de ${JSON.stringify(p.enum)}`);
    if (p.type === "number" || p.type === "integer") {
      if (typeof p.minimum === "number" && (v as number) < p.minimum) errores.push(`"${k}" tiene que ser ≥ ${p.minimum}`);
      if (typeof p.maximum === "number" && (v as number) > p.maximum) errores.push(`"${k}" tiene que ser ≤ ${p.maximum}`);
    }
  }
  return errores;
}

// ── idempotencia ────────────────────────────────────────────────────────────

/** JSON con las claves ordenadas: {a:1,b:2} y {b:2,a:1} son la misma operación. */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonico).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ":" + canonico((v as any)[k])).join(",") + "}";
  }
  return JSON.stringify(v ?? null);
}

export function claveDeIdempotencia(h: Herramienta, args: Record<string, unknown>, ctx: ContextoHerramienta): string {
  const base = h.claveIdempotencia ? h.claveIdempotencia(args, ctx) : canonico(args);
  return createHash("sha256").update(`${ctx.conversacionId}|${h.nombre}|${base}`).digest("hex").slice(0, 40);
}

// ── las herramientas internas del motor ─────────────────────────────────────
// No las escribe el cliente. Son las que hacen posible la regla: anotar lo que dijo la
// persona, confirmar o cancelar lo pendiente, derivar, y cerrar el turno declarando qué se afirma.

export const INTERNAS = {
  anotar: "anotar_dato",
  confirmar: "confirmar_operacion",
  cancelar: "cancelar_operacion",
  derivar: "derivar_a_humano",
  responder: "responder",
} as const;

/**
 * Qué hizo la persona con el resumen (`confirmar_operacion.la_persona`): lo entiende y lo declara el MODELO.
 * Sin `solo_pregunta`, ante una pregunta («¿no trae 16 unidades?») elegía lo más parecido, que era confirmar.
 */
export const RESPUESTAS_AL_RESUMEN = ["confirma", "solo_pregunta"] as const;

export function herramientasInternas(datos: Record<string, string>, conDerivacion: boolean): HerramientaParaElModelo[] {
  // OpenAI rechaza un enum vacío: un agente sin datos que juntar no lleva la restricción.
  const claves = Object.keys(datos);
  const enumDatos = claves.length ? { enum: claves } : {};
  const lista: HerramientaParaElModelo[] = [
    {
      type: "function",
      function: {
        name: INTERNAS.anotar,
        description:
          "Anota un dato que la PERSONA dijo (queda como 'lo dijo la persona', no como verificado). " +
          "Si corrige un dato, anotá el valor nuevo: el viejo queda como historia.",
        parameters: {
          type: "object",
          properties: {
            dato: { type: "string", ...enumDatos, description: "Qué dato es" },
            valor: { type: "string", description: "El valor, como lo entendiste" },
          },
          required: ["dato", "valor"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: INTERNAS.confirmar,
        description:
          "Ejecuta una operación PENDIENTE porque la persona la confirmó en su último mensaje. " +
          "Solo después de haberle repetido el resumen en un mensaje anterior.",
        parameters: {
          type: "object",
          properties: {
            operacion_id: { type: "integer" },
            la_persona: {
              type: "string", enum: [...RESPUESTAS_AL_RESUMEN],
              description:
                "'confirma': dijo que sí o lo da por hecho, aunque además pregunte algo (\"sí, ¿cuándo llega?\"). " +
                "'solo_pregunta': preguntó algo sin decir que sí; no se ejecuta y sigue esperando.",
            },
          },
          required: ["operacion_id", "la_persona"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: INTERNAS.cancelar,
        description: "Cancela una operación PENDIENTE porque la persona dijo que no o ya no la quiere.",
        parameters: {
          type: "object",
          properties: { operacion_id: { type: "integer" } },
          required: ["operacion_id"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: INTERNAS.responder,
        description:
          "Cierra el turno con el mensaje para la persona. Declarás qué afirma tu texto: el sistema lo " +
          "compara con lo registrado antes de mandarlo.",
        parameters: {
          type: "object",
          properties: {
            texto: { type: "string", description: "El mensaje. Los textos del cliente van como {{clave}}." },
            operaciones_afirmadas: {
              type: "array", items: { type: "integer" },
              description: "Ids de operaciones EJECUTADAS que el texto da por hechas. Vacío si no afirma ninguna.",
            },
            pide_confirmacion: {
              type: "array", items: { type: "integer" },
              description: "Ids de operaciones PENDIENTES cuyo resumen el texto repite para que la persona confirme.",
            },
            pide_datos: {
              type: "array", items: { type: "string", ...enumDatos },
              description: "Datos que el texto le pide a la persona.",
            },
            vuelve_la_persona: {
              type: "boolean",
              description:
                "true si en su último mensaje la persona dijo que ELLA vuelve con la respuesta (\"ya te confirmo\", \"ahora te digo\", " +
                "\"lo veo y te aviso\"), aunque venga con errores de tipeo. Entonces tu texto es solo un acuse corto, sin preguntar. " +
                "Si en ese mismo mensaje trae una pregunta, false: contestá la pregunta (E23).",
            },
            no_contestar: {
              type: "string", enum: ["cierre", "automatico"],
              description:
                "SOLO si este mensaje no se contesta, y entonces el texto va vacío. \"cierre\": la persona cierra una charla que ya " +
                "quedó cerrada (un gracias, un ok, un chau después de tu despedida o de que dijo que ella vuelve) y no trae nada nuevo. " +
                "\"automatico\": no escribe una persona sino un contestador o una respuesta automática de otro sistema. Ante la duda, contestá.",
            },
          },
          required: ["texto", "operaciones_afirmadas", "pide_confirmacion", "pide_datos"],
          additionalProperties: false,
        },
      },
    },
  ];
  if (conDerivacion) {
    lista.splice(3, 0, {
      type: "function",
      function: {
        name: INTERNAS.derivar,
        description:
          "Pasa la conversación a una persona del equipo (pidió hablar con alguien, o algo que no podés resolver). " +
          "Recién cuando devuelva ok podés decir que avisaste.",
        parameters: {
          type: "object",
          properties: { motivo: { type: "string", description: "Qué necesita la persona, para el equipo" } },
          required: ["motivo"],
          additionalProperties: false,
        },
      },
    });
  }
  return lista;
}

export function paraElModelo(h: Herramienta): HerramientaParaElModelo {
  const extra = h.requiereConfirmacion
    ? " Requiere confirmación: el primer llamado la deja PENDIENTE y devuelve el resumen para repetirle a la persona."
    : "";
  return { type: "function", function: { name: h.nombre, description: h.descripcion + extra, parameters: h.parametros } };
}

// ── el modelo nombra, el código resuelve ────────────────────────────────────

export type Resolucion<T> =
  | { estado: "uno"; item: T }
  /** Más de uno puede ser: se le pregunta a la persona mostrando las opciones. Nunca se elige por ella. */
  | { estado: "varios"; opciones: T[] }
  | { estado: "ninguno"; buscado: string; alcance: string };

const normal = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñ]+/g, " ").trim();

/** Las formas de una palabra en singular: la misma, sin -s, sin -es y -ces → -z. Regla del idioma, no del negocio. */
const singulares = (w: string) => {
  const f = new Set([w]);
  if (w.length > 3 && w.endsWith("s")) f.add(w.slice(0, -1));
  if (w.length > 4 && w.endsWith("es")) f.add(w.slice(0, -2));
  if (w.length > 4 && w.endsWith("ces")) f.add(w.slice(0, -3) + "z");
  return f;
};
const mismaPalabra = (a: string, b: string) => {
  if (a === b) return true;
  const sb = singulares(b);
  for (const x of singulares(a)) if (sb.has(x)) return true;
  return false;
};

/**
 * Del NOMBRE que dijo la persona (y que el modelo repite) al registro del negocio. El modelo nunca
 * pasa un id que copió de una lista: lo copia mal (cambia un dígito de un código largo
 * y dice que el producto más vendido "no figura publicado") o elige entre dos parecidos
 * (toma el "2000mt" por el "2000m" y dice que no hay stock). La herramienta recibe el
 * nombre y resuelve aquí:
 *
 *   · un nombre idéntico, o un único registro con TODAS las palabras buscadas enteras → "uno";
 *   · varios con todas las palabras, o solo coincidencias por comienzo ("2000m" ⊂ "2000mt") →
 *     "varios": se pregunta, no se elige;
 *   · nada → "ninguno", con el ALCANCE de la búsqueda (sin el alcance, el modelo
 *     niega lo que existe).
 *
 * Antes de decir "ninguno" se prueba sin los calificadores (lo que va después de la coma: "Villa
 * Devoto, CABA" no está y "Villa Devoto" sí). Y después, dos reglas del idioma,
 * nunca una lista de palabras del negocio (batería común, E15: «yerbas», «aceites» y «yerba mate»
 * daban "ninguno" con «yerba» y «aceite» en el catálogo, y el agente negó lo que había):
 *
 *   · el plural: una palabra es la misma en singular o plural (-s, -es, -ces/-z), de los dos lados;
 *   · las palabras de más: un registro cuyo nombre está ENTERO dentro de lo buscado ("yerba" en
 *     "yerba mate") cuenta. Si son varios, el que más palabras cubre; si empatan, se pregunta.
 */
export function resolverPorNombre<T>(
  buscado: string,
  candidatos: T[],
  nombreDe: (t: T) => string,
  o: { alcance?: string } = {},
): Resolucion<T> {
  const intentos = [buscado, buscado.split(",")[0]!].map(normal).filter((x, i, a) => x && a.indexOf(x) === i);
  for (const b of intentos) {
    const idem = candidatos.filter((c) => normal(nombreDe(c)) === b);
    if (idem.length === 1) return { estado: "uno", item: idem[0]! };
    if (idem.length > 1) return { estado: "varios", opciones: idem };
    const buscadas = b.split(" ");
    const palabras = (c: T) => normal(nombreDe(c)).split(" ");
    const enteras = candidatos.filter((c) => buscadas.every((w) => palabras(c).includes(w)));
    if (enteras.length === 1) {
      // Que exista OTRO por comienzo ("2000m" y "2000mt") no cambia nada: la palabra entera manda.
      return { estado: "uno", item: enteras[0]! };
    }
    if (enteras.length > 1) return { estado: "varios", opciones: enteras };
    const porComienzo = candidatos.filter((c) => buscadas.every((w) => palabras(c).some((p) => p.startsWith(w))));
    if (porComienzo.length) return { estado: "varios", opciones: porComienzo };
  }
  for (const b of intentos) {
    const buscadas = b.split(" ");
    const palabras = (c: T) => normal(nombreDe(c)).split(" ");
    // El plural, de los dos lados: "yerbas" es "yerba", "aceites" es "aceite", "luces" es "luz".
    const enPlural = candidatos.filter((c) => buscadas.every((w) => palabras(c).some((p) => mismaPalabra(w, p))));
    if (enPlural.length === 1) return { estado: "uno", item: enPlural[0]! };
    if (enPlural.length > 1) return { estado: "varios", opciones: enPlural };
    // Las palabras de más: el nombre del registro, entero, dentro de lo buscado ("yerba" en "yerba mate").
    const contenidos = candidatos.filter((c) => palabras(c).every((p) => buscadas.some((w) => mismaPalabra(w, p))));
    if (contenidos.length) {
      const mas = Math.max(...contenidos.map((c) => palabras(c).length));
      const mejores = contenidos.filter((c) => palabras(c).length === mas);
      return mejores.length === 1 ? { estado: "uno", item: mejores[0]! } : { estado: "varios", opciones: mejores };
    }
  }
  return { estado: "ninguno", buscado, alcance: o.alcance ?? "todos los registros" };
}
