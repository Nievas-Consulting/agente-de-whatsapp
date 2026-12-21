import type { HerramientaParaElModelo } from "./modelo";

/**
 * LA LISTA DE DERIVACIÓN DEL CLIENTE: cuándo el agente pasa una charla a una persona. Una sola regla, en un
 * solo lugar (la config del agente del cliente), con tres salidas:
 *
 *   · «pasámelo» (`pasamelo`): deriva. Registro + aviso + pausa: la charla queda en manos del equipo.
 *   · «no» (`no`): lo contesta el agente (con sus herramientas, o diciendo que no lo sabe). No se deriva.
 *   · «contestalo y avisame» (`contestalo_y_avisame`): el agente contesta y el equipo recibe el aviso, SIN
 *     pausar: la charla sigue con el agente.
 *
 * Y una postura ante la duda (lo que no está en la lista), que elige el cliente; la de fábrica es `ofrecer`:
 * se le PREGUNTA a la persona si quiere que lo vea alguien del equipo, y se deriva solo si dice que sí.
 *
 * ⭐ De dónde sale: las frases de derivación estaban sueltas por
 * el prompt y cada una decía otra cosa; y la batería común (E03): a «¿me pueden facturar a nombre de
 * una empresa?» el agente de ejemplo derivó directo en vez de ofrecer. Qué tema trae la persona lo entiende
 * el MODELO (lo declara en `regla`); que esa regla exista en la lista y qué salida tiene es un HECHO, y lo
 * mira el código: una derivación fuera de la lista no se registra.
 *
 * La primera versión sale del relevamiento (las charlas reales: qué pasan hoy a una persona y qué no); el
 * negocio la va completando cuando el agente ya atiende. Hoy la edita tu sistema, a tu pedido, en este archivo (ver docs/agente/LISTA-DE-DERIVACION.md).
 */

export type SalidaDerivacion = "pasamelo" | "no" | "contestalo_y_avisame";

export type ReglaDerivacion = {
  /** El tema, como lo diría el cliente: «un reclamo por un pedido que llegó mal». */
  tema: string;
  salida: SalidaDerivacion;
  /** Lo que el cliente quiere que el agente haga o diga en ese caso (opcional). */
  nota?: string;
};

export type ListaDerivacion = {
  reglas: ReglaDerivacion[];
  /** Lo que no está en la lista. Default `ofrecer` (preguntar si quiere que lo vea una persona). */
  anteLaDuda?: "ofrecer" | "pasamelo" | "no";
};

/** La regla que está SIEMPRE, la escriba o no el cliente: pedir una persona (o aceptar el ofrecimiento) se pasa. */
export const PIDE_UNA_PERSONA = "la persona pide hablar con una persona, o dijo que sí cuando le ofreciste que lo vea alguien del equipo";
/** El nombre de la regla para lo que no está en la lista, cuando la postura es `pasamelo`. */
export const FUERA_DE_LA_LISTA = "otro tema que no está en la lista";

/** Las reglas con las que se puede llamar a `derivar_a_humano` (las que no son «no»), con su salida. */
export function reglasQueDerivan(lista: ListaDerivacion): Map<string, Exclude<SalidaDerivacion, "no">> {
  const m = new Map<string, Exclude<SalidaDerivacion, "no">>([[PIDE_UNA_PERSONA, "pasamelo"]]);
  for (const r of lista.reglas) if (r.salida !== "no") m.set(r.tema, r.salida);
  if ((lista.anteLaDuda ?? "ofrecer") === "pasamelo") m.set(FUERA_DE_LA_LISTA, "pasamelo");
  return m;
}

/** Una lista mal escrita falla al arrancar, no en una charla: tema vacío, repetido o salida que no existe. */
export function validarLista(lista: ListaDerivacion): string[] {
  const errores: string[] = [];
  const vistos = new Set<string>();
  for (const r of lista.reglas) {
    const t = r.tema?.trim();
    if (!t) errores.push("una regla sin tema");
    else if (vistos.has(t)) errores.push(`el tema «${t}» está dos veces`);
    else vistos.add(t);
    if (!["pasamelo", "no", "contestalo_y_avisame"].includes(r.salida)) errores.push(`«${t}»: la salida «${r.salida}» no existe`);
  }
  if (lista.anteLaDuda && !["ofrecer", "pasamelo", "no"].includes(lista.anteLaDuda)) errores.push(`anteLaDuda «${lista.anteLaDuda}» no existe`);
  return errores;
}

const QUE_HACE: Record<SalidaDerivacion, string> = {
  pasamelo: "pasalo a una persona: llamá a derivar_a_humano con esta regla",
  no: "lo contestás vos, sin derivar",
  contestalo_y_avisame: "contestalo vos y además llamá a derivar_a_humano con esta regla: el equipo se entera y la charla sigue con vos (no le digas que lo pasaste)",
};

const ANTE_LA_DUDA: Record<NonNullable<ListaDerivacion["anteLaDuda"]>, string> = {
  ofrecer: "no derives: decí lo que sabés y PREGUNTALE si quiere que lo vea una persona del equipo. Si dice que sí, derivá con la regla de pedir una persona",
  pasamelo: `pasalo a una persona: llamá a derivar_a_humano con la regla «${FUERA_DE_LA_LISTA}»`,
  no: "contestá con lo que sabés, sin derivar ni ofrecer una persona",
};

/** La sección del prompt. Es el ÚNICO lugar del prompt que habla de cuándo derivar. */
export function seccionDelPrompt(lista: ListaDerivacion): string {
  const linea = (r: ReglaDerivacion) => `- «${r.tema}» → ${QUE_HACE[r.salida]}${r.nota ? `. ${r.nota}` : ""}`;
  return [
    "# Cuándo pasar a una persona (la lista del cliente)",
    `- «${PIDE_UNA_PERSONA}» → ${QUE_HACE.pasamelo}`,
    ...lista.reglas.map(linea),
    `- Cualquier otra cosa que no puedas resolver → ${ANTE_LA_DUDA[lista.anteLaDuda ?? "ofrecer"]}.`,
  ].join("\n");
}

/** `derivar_a_humano` con la lista: la regla es obligatoria y solo puede ser una de las que derivan. */
export function herramientaDerivarConLista(base: HerramientaParaElModelo, lista: ListaDerivacion): HerramientaParaElModelo {
  const reglas = [...reglasQueDerivan(lista).keys()];
  const params = base.function.parameters as { properties: Record<string, unknown>; required?: string[] };
  return {
    ...base,
    function: {
      ...base.function,
      description:
        "Avisa al equipo según la lista del cliente («Cuándo pasar a una persona»). Solo con una regla de esa lista: " +
        "lo que no está en la lista sigue la postura ante la duda. Recién cuando devuelva ok podés decir que avisaste.",
      parameters: {
        ...params,
        properties: { ...params.properties, regla: { type: "string", enum: reglas, description: "La regla de la lista que aplica" } },
        required: [...(params.required ?? []), "regla"],
      },
    },
  };
}

/**
 * El control del código: con la lista, ¿esta llamada a derivar vale y pausa? Solo mira hechos (que la regla
 * exista y qué salida tiene). Devuelve el rechazo con qué hacer en su lugar, que el modelo sigue en el turno.
 */
export function decidirDerivacion(lista: ListaDerivacion, regla: unknown):
  | { ok: true; pausar: boolean; regla: string }
  | { ok: false; porque: string; queHacer: string } {
  const salida = typeof regla === "string" ? reglasQueDerivan(lista).get(regla) : undefined;
  if (salida) return { ok: true, pausar: salida === "pasamelo", regla: regla as string };
  const delCliente = lista.reglas.find((r) => r.tema === regla);
  if (delCliente?.salida === "no") return { ok: false, porque: `la lista dice que «${delCliente.tema}» no se deriva`, queHacer: QUE_HACE.no };
  return {
    ok: false,
    porque: regla ? `«${String(regla)}» no está en la lista de derivación` : "falta la regla de la lista",
    queHacer: ANTE_LA_DUDA[lista.anteLaDuda ?? "ofrecer"],
  };
}
