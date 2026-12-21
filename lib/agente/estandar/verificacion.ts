import type { ControlSalida, Hechos, Operacion, Respuesta } from "./tipos";

/**
 * LA VERIFICACIÓN DE LA SALIDA: ninguna confirmación sin respaldo.
 *
 * El modelo cierra el turno llamando a `responder` con el texto Y con lo que ese texto afirma
 * (`operaciones_afirmadas`), lo que pide confirmar (`pide_confirmacion`) y los datos que pide
 * (`pide_datos`). Aquí se compara esa declaración con lo REGISTRADO en la base.
 *
 * ⭐ Por qué así y no leyendo el texto: leer "quedó agendado" en el texto es una lista de
 * palabras, y las listas de palabras se esquivan (la red miraba "hubo intentos y
 * fallaron" y un fallo sin rastro la esquivó). La declaración es estructurada y el código la
 * contrasta con hechos. Lo que el texto diga SIN declararlo lo atajan los `controles` del cliente
 * (que miran lo que dice el AGENTE, no a la persona) y el juez de la evaluación.
 *
 * Si no coincide, el motor le devuelve la respuesta al modelo UNA vez con estos motivos; si
 * vuelve a fallar, sale el respaldo honesto. Ver motor.ts.
 */

export type EntradaVerificacion = {
  respuesta: Respuesta;
  /** Las operaciones de la conversación, RELEÍDAS de la base al momento de verificar. */
  operaciones: Operacion[];
  turnoId: number;
  hechos: Hechos;
  /** Las claves de datos que el agente sabe pedir (las de `DefinicionAgente.datos`). */
  datos: Record<string, string>;
  textos: Record<string, string>;
  controles?: ControlSalida[];
  /** Ver DefinicionAgente.textosQueRequieren. */
  textosQueRequieren?: Record<string, string>;
  /** Ver DefinicionAgente.resumenLiteral. Default true. */
  resumenLiteral?: boolean;
};

export type Verificacion = {
  ok: boolean;
  motivos: string[];
  /** Las frases que nombraron los controles (para la reescritura y para el recorte). */
  frases: string[];
  /** true si TODOS los motivos vinieron con su frase: entonces sacar esas frases puede alcanzar. */
  soloFrases: boolean;
};

const espacios = (t: string) => t.replace(/\s+/g, " ").trim();

/** La marca con la que el modelo pide el resumen de lo que hace confirmar. La reemplaza el motor. */
export const MARCA_RESUMEN = /\{\{\s*resumen\s*\}\}/gi;

/** Pega en el texto el resumen de las operaciones que la respuesta declara en pide_confirmacion. */
export function pegarResumenes(texto: string, pideConfirmacion: number[], operaciones: Operacion[]): string {
  if (!MARCA_RESUMEN.test(texto)) return texto;
  MARCA_RESUMEN.lastIndex = 0;
  const resumenes = pideConfirmacion.map((id) => operaciones.find((o) => o.id === id)?.resumen).filter(Boolean) as string[];
  return texto.replace(MARCA_RESUMEN, resumenes.join("; "));
}

const MARCA = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi;

export function verificarRespuesta(e: EntradaVerificacion): Verificacion {
  const motivos: string[] = [];
  const r = e.respuesta;
  const porId = new Map(e.operaciones.map((o) => [o.id, o]));

  if (!r.texto.trim()) motivos.push("la respuesta está vacía");

  // 1. Nada se da por hecho sin una operación ejecutada y registrada.
  for (const id of r.operaciones_afirmadas) {
    const o = porId.get(id);
    if (!o) motivos.push(`afirmás la operación #${id}, que no existe en esta conversación: no la des por hecha`);
    else if (o.tipo !== "accion") {
      // Una CONSULTA declarada como afirmada no habilita a afirmar nada (las redes miran acciones) y no
      // se manda a reescribir: hacerlo devolvía 1 de cada 4 turnos BUENOS. Lo
      // que el texto anuncie sin una acción hecha lo siguen atajando las redes sobre la salida.
      continue;
    } else if (o.estado !== "ejecutada") {
      motivos.push(
        `afirmás la operación #${id} (${o.herramienta}) pero su estado es "${o.estado}"` +
          (o.error ? ` (${o.error})` : "") +
          ": no digas que está hecha; decí lo que pasó de verdad",
      );
    }
  }

  // 2. Lo que quedó esperando confirmación en ESTE turno se le repite a la persona.
  for (const o of e.operaciones) {
    if (o.turno_id === e.turnoId && o.estado === "pendiente" && o.requiere_confirmacion && !r.pide_confirmacion.includes(o.id)) {
      motivos.push(
        `la operación #${o.id} quedó esperando confirmación: repetile a la persona "${o.resumen ?? o.herramienta}", ` +
          `pedile que confirme y declarala en pide_confirmacion`,
      );
    }
  }
  for (const id of r.pide_confirmacion) {
    const o = porId.get(id);
    if (!o || o.estado !== "pendiente") {
      motivos.push(`pedís confirmar la operación #${id} pero no está pendiente (${o?.estado ?? "no existe"})`);
    } else if (e.resumenLiteral !== false && o.resumen && !espacios(r.texto).includes(espacios(o.resumen))) {
      // ⭐ Los datos del resumen los pone el CÓDIGO: lo que la persona confirma tiene que ser lo que se va
      // a ejecutar, palabra por palabra (el resumen decía "luz cálida", el modelo
      // escribió "luz fría", la persona dijo que sí y se registró la cálida).
      motivos.push(
        `el resumen de #${id} tiene que ir TAL CUAL, sin cambiar ningún dato: «${o.resumen}». ` +
          `Escribí {{resumen}} donde va y el sistema lo pega`,
      );
    }
  }

  // 3. No se pide lo que ya se sabe.
  for (const dato of r.pide_datos) {
    if (!Object.hasOwn(e.datos, dato)) motivos.push(`pedís "${dato}", que no es un dato que este agente junte`);
    else if (e.hechos[dato]) {
      motivos.push(
        `pedís "${dato}" pero ya lo tenemos (${JSON.stringify(e.hechos[dato]!.valor)}, ${e.hechos[dato]!.origen}): ` +
          `no lo vuelvas a pedir; si dudás, confirmalo nombrando el valor`,
      );
    }
  }

  // 4. Los textos del cliente se referencian con una clave que exista.
  for (const m of r.texto.matchAll(MARCA)) {
    const clave = m[1]!;
    if (!Object.hasOwn(e.textos, clave)) motivos.push(`usaste {{${clave}}}, que no es un texto del cliente`);
    // Los respaldos los pone el motor, nunca el modelo: "le pasé tu mensaje" sin derivar es mentir.
    else if (clave.startsWith("respaldo")) motivos.push(`{{${clave}}} lo usa solo el sistema; no lo pongas vos`);
    else {
      const requiere = e.textosQueRequieren?.[clave];
      if (requiere && !e.operaciones.some((o) => o.herramienta === requiere && o.estado === "ejecutada")) {
        motivos.push(`{{${clave}}} promete algo que necesita "${requiere}" ejecutada, y no lo está`);
      }
    }
  }

  // 5. Los controles sobre lo que dice el agente (los del motor y los del cliente).
  const sinFrase = motivos.length;
  const frases: string[] = [];
  let conFrase = 0;
  for (const c of e.controles ?? []) {
    let m: ReturnType<ControlSalida>;
    try {
      m = c(r, { operaciones: e.operaciones, hechos: e.hechos });
    } catch (err: any) {
      // Un control roto no deja pasar la respuesta (no se sabe si estaba bien) ni tira el turno.
      m = "un control de salida falló (" + (err?.message ?? String(err)) + "): no se puede verificar esta respuesta";
    }
    if (!m) continue;
    if (typeof m === "string") {
      motivos.push(m);
      continue;
    }
    const propias = (Array.isArray(m.frase) ? m.frase : m.frase ? [m.frase] : []).map((f) => f.trim()).filter(Boolean);
    // ⭐ Se NOMBRA la frase: "la frase tuya que frenó: «…»". Con un motivo genérico, el
    // modelo reescribía lo que estaba bien y volvía a meter lo mismo.
    motivos.push(propias.length ? `${m.motivo}. La frase que frenó: ${propias.map((f) => `«${f}»`).join(", ")}` : m.motivo);
    if (propias.length) {
      conFrase++;
      frases.push(...propias);
    }
  }

  return { ok: motivos.length === 0, motivos, frases, soloFrases: motivos.length > 0 && sinFrase === 0 && conFrase === motivos.length };
}

/**
 * Un control genérico sobre lo que dice el AGENTE (no sobre la persona): si el texto ANUNCIA algo
 * ("tu pedido quedó registrado") pero no declara una operación ejecutada de esa herramienta, no
 * sale. Es la red para el caso en que el modelo afirma en el texto y no lo declara.
 *
 * ⚠️ Es una RED, no la puerta: los patrones los escribe el cliente en su idioma y su jerga, miran
 * únicamente la salida del agente, y nunca reemplazan la declaración estructurada ni el juez de la
 * evaluación. Un patrón que se dispara de más manda a reescribir respuestas buenas (pieza 11).
 */
export function anunciaSinOperacion(
  reglas: { patron: RegExp; herramienta: string; que: string; excluir?: RegExp }[],
): ControlSalida {
  return (r, { operaciones }) => {
    // Se mira cláusula por cláusula, y las PREGUNTAS no cuentan: "¿lo registro?" es el resumen,
    // no un anuncio. `excluir` saca las cláusulas negadas o condicionales ("no te registré el
    // pedido", "para que quede confirmado"), que son la falla honesta y el pedido de confirmación.
    const clausulas = (r.texto.match(/[^.!?\n]+[.!?]*/g) ?? [])
      .filter((oracion) => !/[¿?]/.test(oracion))
      .flatMap((oracion) => oracion.split(/[,;:]/));
    for (const regla of reglas) {
      const anuncia = clausulas.some((c) => regla.patron.test(c) && !(regla.excluir && regla.excluir.test(c)));
      if (!anuncia) continue;
      const respaldada = r.operaciones_afirmadas.some((id) =>
        operaciones.some((o) => o.id === id && o.herramienta === regla.herramienta && o.estado === "ejecutada"));
      if (!respaldada) return `el texto anuncia ${regla.que} pero no declara una operación "${regla.herramienta}" ejecutada: no lo digas, o declarala si está hecha`;
    }
    return null;
  };
}

/**
 * Inserta los textos literales del cliente: reemplaza {{clave}} y pega al final los que pidió
 * una herramienta (`ResultadoEjecucion.textos`) y el modelo no puso. El modelo nunca copia un
 * precio, una condición o una cuenta: el código pega el texto aprobado, tal cual.
 */
export function insertarTextos(texto: string, textos: Record<string, string>, aPegar: string[] = []): string {
  const usadas = new Set<string>();
  let salida = texto.replace(MARCA, (_m, clave: string) => {
    usadas.add(clave);
    return textos[clave] ?? "";
  });
  for (const clave of aPegar) {
    if (!usadas.has(clave) && textos[clave]) {
      salida = salida.trimEnd() + "\n\n" + textos[clave];
      usadas.add(clave);
    }
  }
  return salida.trim();
}
