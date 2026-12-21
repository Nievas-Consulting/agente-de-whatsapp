/**
 * Lo que el motor mira SIEMPRE en la salida, con el modelo simulado y un Postgres real (PGlite):
 * el texto roto, la repetición en sustancia, la promesa de contacto sin derivación, el "ya te
 * confirmo" y la escalera del respaldo (nombrar la frase → mandar lo comprobado sin ella → respaldo
 * que no pide reescribir).
 *
 *   npx tsx tests/estandar-salida.mts
 *
 * Se prueba el COMPORTAMIENTO (qué sale, de dónde, qué queda registrado), no el texto de las consignas.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados, type Guion } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, guardarMensaje } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import { cortarTextoRoto } from "../lib/agente/estandar/texto-roto";
import { frasesDe, repiteEnSustancia, sinLasFrases } from "../lib/agente/estandar/salida";
import type { DefinicionAgente } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const RESPALDO = "Perdón, eso no te lo puedo contestar bien por acá. Si querés, le paso tu consulta a alguien del equipo.";
const agente = (extra: Partial<DefinicionAgente> = {}): DefinicionAgente => ({
  nombre: "salida", prompt: "x", herramientas: [], datos: { dni: "el DNI" },
  textos: { respaldo: RESPALDO, respaldo_derivado: "Ya le pasé tu consulta al equipo.", horario: "Atendemos de 9 a 18." },
  ...extra,
});
let n = 0;
const charla = () => abrirConversacion(q, "whatsapp", "sal-" + ++n);
const turno = (c: number, g: Guion, texto = "x", extra: Partial<DefinicionAgente> = {}, dep: Record<string, unknown> = {}) =>
  atenderTurno(agente(extra), { q, modelo: modeloSimulado(g), ...dep }, { conversacionId: c, texto });

// ═══════════════════════════════════════════════════════════════════════════
console.log("── Texto roto: sale cortado en la primera señal");
{
  const roto = "Me pasás el link exacto de la tienda online?}_solver.functions?json doh not needed… уларниң. રહ્યું.";
  const r = await turno(await charla(), () => responder(roto));
  af(r.respuesta === "Me pasás el link exacto de la tienda online?" && r.fuente === "modelo", "⭐ quedan las oraciones completas de antes", r.respuesta);
  af(r.detalle.texto_roto?.[0]?.senal.tipo === "llave", "y queda anotado qué se cortó", r.detalle.texto_roto);

  let i = 0;
  const r2 = await turno(await charla(), () => responder(i++ === 0 ? "уларниң રહ્યું" : "Perfecto, te paso el horario. {{horario}}"));
  af(r2.fuente === "reescrita" && r2.respuesta === "Perfecto, te paso el horario. Atendemos de 9 a 18.", "⭐ si no queda ninguna oración, se reescribe", r2.respuesta);

  const r3 = await turno(await charla(), () => responder("Hola​ Ana.\u0007 ¿Te sirve el martes?"));
  af(r3.respuesta === "Hola Ana. ¿Te sirve el martes?" && !r3.detalle.texto_roto, "los invisibles se barren sin cortar", JSON.stringify(r3.respuesta));
  af(cortarTextoRoto("Привет. Hola", { alfabetos: ["Latin", "Cyrillic"] }).cortado === false, "un agente que escribe en otro alfabeto lo declara");
  af(cortarTextoRoto('Elegí "A", "B" o "C". Te paso {{condiciones}} y listo.').cortado === false, "comillas, listas y marcas del cliente no son texto roto");
}

console.log("── Repetición en sustancia: el agente no dice lo mismo con otras palabras");
{
  const c = await charla();
  await guardarMensaje(q, c, "saliente", "Los envíos al interior se despachan los martes cuando el pedido se confirma con el pago acreditado.", null, { fuente: "modelo" });
  let i = 0;
  const r = await turno(c, () => responder(i++ === 0
    ? "Mirá, el envío al interior se despacha los martes cuando el pedido se confirma con el pago acreditado."
    : "Eso no lo sé con precisión. ¿Querés que lo vea una persona del equipo?"), "¿y cuándo sale?");
  af(r.fuente === "reescrita" && r.detalle.verificacion[0]!.frases.length === 1, "⭐ la repetida no sale, y el motivo nombra la frase", r.detalle.verificacion[0]);
  af(r.respuesta.startsWith("Eso no lo sé"), "sale la que ofrece una persona con una pregunta", r.respuesta);
  af(repiteEnSustancia("El envío al interior NO se despacha los martes cuando el pedido se confirma con el pago.", ["El envío al interior se despacha los martes cuando el pedido se confirma con el pago."]) === null,
    "con la negación cambiada no es repetir");
  af(repiteEnSustancia("Tu pedido 48213 tiene dos paquetes pendientes de despacho en el depósito.", ["Tu pedido 11779 tiene dos paquetes pendientes de despacho en el depósito."]) === null,
    "con otro dato (número) no es repetir");
}

console.log("── El mismo dato pedido por tercera vez, sin que la persona lo traiga");
{
  const c = await charla();
  for (let k = 0; k < 2; k++) await guardarMensaje(q, c, "saliente", ["Pasame tu DNI así lo busco.", "¿Me compartís el número de documento?"][k]!, null, { fuente: "modelo", pide_datos: ["dni"] });
  let i = 0;
  const r = await turno(c, () => (i++ === 0 ? responder("Necesito el DNI para seguir.", { pide: ["dni"] }) : responder("Sin ese dato no lo puedo ver por acá. ¿Querés que lo vea una persona del equipo?")));
  af(r.fuente === "reescrita" && r.detalle.verificacion[0]!.motivos.some((m) => m.includes("tercera vez")), "⭐ a la tercera, no se vuelve a pedir: se ofrece una persona", r.detalle.verificacion[0]);
}

console.log("── La promesa de contacto sin derivación hecha no sale");
{
  for (const promesa of ["Un asesor te va a escribir en breve.", "En breve te contactamos.", "Te paso con alguien del equipo.", "Te lo confirma alguien del equipo mañana."]) {
    let i = 0;
    const r = await turno(await charla(), () => responder(i++ === 0 ? promesa : "Eso no lo sé. ¿Querés que te pase con alguien del equipo?"));
    af(r.fuente === "reescrita" && r.detalle.verificacion[0]!.frases[0] === promesa, `⭐ frena «${promesa}»`, r.detalle.verificacion[0]);
  }
  for (const bien of ["¿Querés que te pase con alguien del equipo?", "Te paso el link del catálogo.", "Atendemos de 9 a 18."]) {
    const r = await turno(await charla(), () => responder(bien));
    af(r.fuente === "modelo", `deja pasar «${bien}»`, r.detalle.verificacion[0]);
  }
  // Con la derivación HECHA (registrada y avisada), la misma frase sale.
  const c = await charla();
  const derivar = async () => ({ ok: true, evidencia: { aviso: "A-1" } });
  const r = await turno(c, (p, paso) => (paso === 0 ? llamar("derivar_a_humano", { motivo: "pidió una persona" }) : responder("Te paso con alguien del equipo.", { afirma: [resultados(p)[0].operacion_id] })), "quiero hablar con alguien", {}, { derivar });
  af(r.fuente === "modelo", "⭐ con la derivación ejecutada, «te paso con alguien del equipo» sale", r.detalle.verificacion);
  const sinAviso = await turno(await charla(), (p, paso) => (paso === 0 ? llamar("derivar_a_humano", { motivo: "x" }) : responder("Te paso con alguien del equipo.")), "x", {}, { derivar: async () => ({ ok: false, error: "no se pudo avisar" }) });
  af(sinAviso.fuente !== "modelo", "⭐ si el aviso no salió, la promesa no sale", sinAviso.respuesta);
}

console.log("── «Consulto y te aviso» es la misma promesa, con el agente de sujeto (batería común, E23)");
{
  for (const promesa of ["Dale, consulto lo de la tarjeta y te aviso.", "Lo averiguo y te cuento.", "Te escribo apenas sepa.", "Voy a consultar con el equipo."]) {
    let i = 0;
    const r = await turno(await charla(), () => responder(i++ === 0 ? promesa : "Eso no lo sé. ¿Querés que lo vea alguien del equipo?"));
    af(r.fuente === "reescrita" && r.detalle.verificacion[0]!.frases[0] === promesa && /volver vos/.test(r.detalle.verificacion[0]!.motivos.join(" ")),
      `⭐ frena «${promesa}» con la consigna de contestar ahora`, r.detalle.verificacion[0]);
  }
  for (const bien of ["Te aviso que el envío es sin cargo.", "Te cuento: la yerba sale por kilo.", "Veo que preguntás por la tarjeta y te cuento que no lo sé."]) {
    const r = await turno(await charla(), () => responder(bien));
    af(r.fuente === "modelo", `deja pasar «${bien}» (presente, no promesa)`, r.detalle.verificacion[0]);
  }
}

console.log("── \"Ya te confirmo\" : acuse corto, sin insistir");
{
  let i = 0;
  const r = await turno(await charla(), () => (i++ === 0
    ? llamar("responder", { texto: "Dale! ¿Cuál de las tres te queda mejor?", operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], vuelve_la_persona: true })
    : llamar("responder", { texto: "Dale, aguardo tu confirmación.", operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], vuelve_la_persona: true })), "ya te onfirmo");
  af(r.fuente === "reescrita" && r.respuesta === "Dale, aguardo tu confirmación.", "⭐ la que vuelve a preguntar no sale; sale el acuse", r.respuesta);
  const sin = await turno(await charla(), () => responder("Dale! ¿Cuál de las tres te queda mejor?"), "dale");
  af(sin.fuente === "modelo", "sin la marca (un 'dale' que elige), preguntar cuál está bien", sin.respuesta);
}

console.log("── No contestar: lo declara el modelo, los hechos lo pueden impedir (batería común, E11 y E24)");
{
  const callar = (tipo: string, texto = "") => llamar("responder", { texto, operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], no_contestar: tipo });
  const salidos = async (c: number) => (await q(`SELECT 1 FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente'`, [c])).length;
  // El «gracias» después de «cualquier cosa te escribo»: la charla ya quedó cerrada.
  const c1 = await charla();
  await turno(c1, () => responder("Dale, cualquier cosa me escribís."), "dale, cualquier cosa te escribo");
  const r1 = await turno(c1, () => callar("cierre"), "gracias");
  af(r1.fuente === "callado" && r1.respuesta === "" && r1.detalle.no_contestar === "cierre" && (await salidos(c1)) === 1,
    "⭐ el «gracias» que cierra una charla cerrada no se contesta (no sale nada y el turno queda «callado»)", r1);
  // El contestador: no escribe una persona.
  const c2 = await charla();
  const r2 = await turno(c2, () => callar("automatico"), "Gracias por comunicarte con Ferretería X. Te responderemos a la brevedad.");
  af(r2.fuente === "callado" && (await salidos(c2)) === 0, "⭐ al contestador automático no se le contesta", r2);
  // Una despedida con una pregunta pegada SE contesta (E23), aunque el modelo quiera callar.
  const c3 = await charla();
  await turno(c3, () => responder("Dale, cualquier cosa me escribís."));
  let i = 0;
  const r3 = await turno(c3, () => (i++ === 0 ? callar("cierre") : responder("Tomamos pedidos hasta las 13.")), "Gracias, chau. ¿Hasta qué hora toman pedidos?");
  af(r3.fuente === "reescrita" && r3.respuesta === "Tomamos pedidos hasta las 13." && /pregunta/.test(r3.detalle.verificacion[0]!.motivos[0]!),
    "⭐ con una pregunta pegada no se calla: se le dice por qué y contesta", r3.detalle.verificacion[0]);
  // Sin nada dicho antes, no hay charla que cerrar.
  let j = 0;
  const r4 = await turno(await charla(), () => (j++ === 0 ? callar("cierre") : responder("¡Hola! ¿En qué te ayudo?")), "gracias");
  af(r4.fuente === "reescrita", "un «cierre» en el primer mensaje no calla: todavía no se dijo nada", r4.detalle.verificacion[0]);
  // Texto y no_contestar a la vez: gana contestar.
  const r5 = await turno(await charla(), () => callar("cierre", "De nada, ¡que tengas buen día!"), "gracias");
  af(r5.fuente === "modelo" && r5.respuesta.startsWith("De nada"), "si el modelo escribió un texto, sale el texto (ante la duda, se contesta)", r5);
  // Si en el turno se ejecutó algo (aquí, una derivación), no se calla: la persona tiene que enterarse.
  let k = 0;
  const r7 = await turno(await charla(), (p, paso) => (paso === 0 ? llamar("derivar_a_humano", { motivo: "x" })
    : k++ === 0 ? callar("automatico") : responder("Le pasé tu consulta al equipo.", { afirma: [resultados(p)[0].operacion_id] })),
    "Mensaje automático: te respondemos a la brevedad.", {}, { derivar: async () => ({ ok: true, evidencia: { aviso: "A-1" } }) });
  af(r7.fuente !== "callado" && r7.respuesta !== "", "⭐ con algo ejecutado en el turno, no se calla", r7);
  // Dos veces seguidas callar sin poder: sale el respaldo, nunca el silencio.
  const r6 = await turno(await charla(), () => callar("cierre"), "gracias");
  af(r6.fuente === "respaldo" && r6.respuesta !== "", "si insiste en callar cuando no puede, sale el respaldo", r6.respuesta);
}

console.log("── La escalera del respaldo");
{
  // Un control del cliente que frena una frase («cuando quieras») y la nombra.
  const cuandoQuieras = (r: { texto: string }) => {
    const f = frasesDe(r.texto).find((x) => /cuando quieras/i.test(x));
    return f ? { motivo: "no prometas disponibilidad sin consultarla", frase: f.trim() } : null;
  };
  const extra = { controles: [cuandoQuieras] };

  // Escalón 1: la reescritura recibe la frase; el modelo la saca y sale.
  let i = 0;
  const pedidos: string[] = [];
  const r1 = await turno(await charla(), (p) => {
    pedidos.push(JSON.stringify(p.mensajes.at(-1)));
    return responder(i++ === 0 ? "Entregamos martes y jueves. Retirás cuando quieras." : "Entregamos martes y jueves.");
  }, "x", extra);
  af(r1.fuente === "reescrita" && /La frase que frenó: «Retirás cuando quieras\.»/.test(pedidos[1] ?? "") && /dejalo tal cual/.test(pedidos[1] ?? ""),
    "⭐ escalón 1: la reescritura nombra la frase y pide dejar lo demás igual", pedidos[1]);

  // Escalón 2: el modelo insiste con la frase; sale lo comprobado sin ella, re-verificado.
  const r2 = await turno(await charla(), () => responder("Entregamos martes y jueves en todo el barrio. Retirás cuando quieras."), "x", extra);
  af(r2.fuente === "recortada" && r2.respuesta === "Entregamos martes y jueves en todo el barrio." && r2.detalle.recortada?.[0] === "Retirás cuando quieras.",
    "⭐ escalón 2: se manda lo comprobado sin la frase", { r: r2.respuesta, rec: r2.detalle.recortada });
  af(r2.detalle.verificacion.length === 3 && r2.detalle.verificacion[2]!.ok, "y lo recortado se verificó de nuevo, completo", r2.detalle.verificacion);

  // Si sacar la frase deja algo colgando o vacío, no se recorta: sale el respaldo, que NO pide reescribir.
  const r3 = await turno(await charla(), () => responder("Retirás cuando quieras."), "x", extra);
  af(r3.fuente === "respaldo" && r3.respuesta === RESPALDO, "⭐ escalón 3: sin nada comprobado, el respaldo ofrece una persona", r3.respuesta);
  const r4 = await turno(await charla(), () => responder("Entregamos martes, o. Retirás cuando quieras."), "x", extra);
  af(r4.fuente === "respaldo", "lo que queda colgando («…, o.») no se manda", r4.respuesta);

  // Un motivo SIN frase (afirmar lo que no se hizo) no se arregla recortando: respaldo.
  const r5 = await turno(await charla(), () => responder("Listo, quedó. Retirás cuando quieras.", { afirma: [123456] }), "x", extra);
  af(r5.fuente === "respaldo", "⭐ si algo frena sin frase (una afirmación sin operación), no se recorta", r5.respuesta);

  af(sinLasFrases("Hola. Dale.", ["Dale."]) === null, "un resto de menos de tres palabras no es lo comprobado");
}

await b.cerrar();
fin("estandar-salida");
