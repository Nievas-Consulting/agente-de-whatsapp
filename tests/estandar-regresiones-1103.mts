/**
 * Lo que encontró un verificador independiente sobre los pisos de producción, cada caso con
 * su test para que no vuelva. Todos pasaban `npm test` antes de este archivo.
 *
 *   npx tsx tests/estandar-regresiones-1103.mts
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, guardarMensaje, leerConversacion, marcarEntrega, operacionesDe } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import { barrerHuerfanas, extraerEvento, procesarEvento } from "../lib/agente/estandar/entrada";
import { correrEnvios, programarEnvio } from "../lib/agente/estandar/envios";
import { aplicarPortones, derivacionEstandar, reanudarConversacion, type Avisador, type Porton } from "../lib/agente/estandar/derivacion";
import { estadoDeSalud } from "../lib/agente/estandar/salud";
import { cortarTextoRoto } from "../lib/agente/estandar/texto-roto";
import { frasesDe, repiteEnSustancia } from "../lib/agente/estandar/salida";
import type { DefinicionAgente, Herramienta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const agente = (extra: Partial<DefinicionAgente> = {}): DefinicionAgente => ({
  nombre: "r1103", prompt: "x", herramientas: [], datos: {},
  textos: { respaldo: "Perdón, eso no te lo puedo contestar bien por acá. Si querés, le paso tu consulta al equipo.", respaldo_derivado: "Ya le pasé tu consulta al equipo." },
  ...extra,
});
let n = 0;
const charla = () => abrirConversacion(q, "whatsapp", "r1103-" + ++n, { suscriptorRef: "s" + n });
const avisos: string[] = [];
const mail: Avisador = { nombre: "mail", avisar: async (a) => (avisos.push(a.motivo), { ok: true, evidencia: { id: "m" + avisos.length } }) };
const puestas: number[] = [];
const porton: Porton = { pausar: async ({ conversacionId }) => (puestas.push(conversacionId), { ok: true }), reanudar: async () => ({ ok: true }) };
const pide = () => modeloSimulado((p, paso) =>
  paso === 0 ? llamar("derivar_a_humano", { motivo: "pidió hablar con una persona" })
    : resultados(p)[0].ok ? responder("Te paso con alguien del equipo.", { afirma: [resultados(p)[0].operacion_id] }) : responder("Ahora no puedo."));

console.log("── 🔴1 · Derivar de nuevo DESPUÉS de reanudar avisa de nuevo y vuelve a poner el portón");
{
  const c = await charla();
  const derivar = derivacionEstandar({ q, avisadores: [mail], porton });
  avisos.length = 0;
  const t1 = await atenderTurno(agente(), { q, modelo: pide(), derivar }, { conversacionId: c, texto: "quiero hablar con alguien" });
  await marcarEntrega(q, t1.turnoId, { ok: true });
  await aplicarPortones(q, porton);
  await reanudarConversacion(q, c, { porton });
  const t2 = await atenderTurno(agente(), { q, modelo: pide(), derivar }, { conversacionId: c, texto: "quiero hablar con alguien de nuevo" });
  await marcarEntrega(q, t2.turnoId, { ok: true });
  await aplicarPortones(q, porton);
  af(avisos.length === 2, "⭐ la segunda derivación, después de reanudar, sale con su aviso", avisos);
  af(puestas.filter((x) => x === c).length === 2, "⭐ y el portón se vuelve a poner", puestas);
  const [d] = await q(`SELECT estado FROM ag_derivaciones WHERE conversacion_id = $1 ORDER BY id LIMIT 1`, [c]);
  af(d!.estado === "atendida", "la primera queda 'atendida'", d);
  // Una promesa nueva no se respalda en la derivación del episodio anterior.
  await reanudarConversacion(q, c, { porton });
  let i = 0;
  const r = await atenderTurno(agente(), { q, modelo: modeloSimulado(() => responder(i++ === 0 ? "Un asesor te va a escribir en breve." : "Eso no lo sé. ¿Querés que te pase con alguien?")), derivar }, { conversacionId: c, texto: "x" });
  af(r.fuente === "reescrita", "⭐ después de reanudar, 'un asesor te va a escribir' sin derivar de nuevo no sale", r.detalle.verificacion[0]);
}

console.log("── 🔴2 · Un 'sí' igual al 'sí' anterior, con una pregunta nuestra esperando, llega TAL CUAL");
{
  const lo: string[] = [];
  const m = modeloSimulado((p) => { lo.push(String([...p.mensajes].reverse().find((x) => x.role === "user")?.content)); return responder("¿Te lo reservo para el martes?"); });
  await procesarEvento(agente(), { q, modelo: m }, extraerEvento({ contacto_ref: "si-si", texto: "sí" }));
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '2 minutes' WHERE conversacion_id = (SELECT id FROM ag_conversaciones WHERE contacto_ref = 'si-si')`);
  await q(`UPDATE ag_mensajes SET creado_en = now() - interval '2 minutes' WHERE conversacion_id = (SELECT id FROM ag_conversaciones WHERE contacto_ref = 'si-si')`);
  lo.length = 0;
  const r = await procesarEvento(agente(), { q, modelo: m }, extraerEvento({ contacto_ref: "si-si", texto: "sí" }));
  af(r.accion === "respondido" && lo.at(-1) === "sí", "⭐ la confirmación no se pierde ni se reescribe como sticker", { r: r.accion, lo });
}

console.log("── 🟡3 · Un envío vencido que cae fuera de horario NO sale tarde");
{
  const c = await charla();
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: new Date(Date.now() - 72 * 3600_000), texto: "¿Seguimos?" });
  const nunca = { zona: "America/Argentina/Buenos_Aires", dias: [1, 2, 3, 4, 5, 6, 0], desde: "00:00", hasta: "00:01" };
  const llegadas: number[] = [];
  const r = await correrEnvios(q, { enviar: async (e) => (llegadas.push(e.conversacion_id), { ok: true, evidencia: { m: 1 } }), horario: nunca, ahora: new Date(new Date().setUTCHours(15, 0, 0, 0)) });
  af(!llegadas.includes(c) && r.corridos.length === 0 && /venció/.test(r.omitidos.find((o) => o)?.motivo ?? ""), "⭐ se omite por vencido, no se corre a la apertura", r);
}

console.log("── 🟡4 · El portón no se pone mientras el mensaje de la derivación no salió, aunque llegue otro informe");
{
  const c = await charla();
  const derivar = derivacionEstandar({ q, avisadores: [mail], porton });
  puestas.length = 0;
  await guardarMensaje(q, c, "saliente", "Hola, ¿en qué te ayudo?", null, { fuente: "modelo", entrega: "aceptado" });
  await atenderTurno(agente(), { q, modelo: pide(), derivar }, { conversacionId: c, texto: "quiero hablar con alguien" });
  await aplicarPortones(q, porton, { conversacionId: c }); // lo que hace /entrega con un informe tardío de OTRO turno
  af(!puestas.includes(c), "⭐ con el 'te paso' todavía pendiente, la etiqueta espera", puestas);
}

console.log("── 🟡5 · La repetición mide lo NUEVO: una oración que suma información no es repetir");
{
  const viejo = ["Para armar tu pedido necesito la dirección de entrega."];
  af(repiteEnSustancia("Para armar tu pedido necesito la dirección de entrega y además el horario en que hay alguien para recibirlo.", viejo) === null,
    "⭐ la que contiene la vieja y trae algo nuevo no es repetición");
  af(repiteEnSustancia("Para armar el pedido necesito la dirección de tu entrega.", viejo) !== null, "la misma con otras palabras, sí");
}

console.log("── 🟡7 · Agotados los reintentos sin a quién pasarla, se cierra honesto (no queda la promesa colgada)");
{
  const caido = { nombre: "caido", paso: async () => { throw new Error("HTTP 503"); } };
  await procesarEvento(agente(), { q, modelo: caido }, extraerEvento({ id_evento: "ag-1", contacto_ref: "agotada", texto: "hola" }));
  let ultimo: Awaited<ReturnType<typeof barrerHuerfanas>> = [];
  for (let k = 0; k < 3; k++) {
    await q(`UPDATE ag_entradas SET recibida_en = now() - interval '5 minutes' WHERE id_evento = 'ag-1'`);
    const s = await barrerHuerfanas(agente(), { q, modelo: caido }, { segundos: 60 });
    if (s.length) ultimo = s;
  }
  af(/sigo sin poder/.test(ultimo[0]?.respuesta ?? ""), "⭐ la persona recibe el cierre honesto, sin otra promesa", ultimo);
}

console.log("── 🟡8 · El aviso de una falla no tapa el resumen: el 'sí' después de la falla confirma");
{
  let ejecutadas = 0;
  const reservar: Herramienta = {
    nombre: "reservar", descripcion: "r", tipo: "accion", requiereConfirmacion: true,
    parametros: { type: "object", properties: { dia: { type: "string" } }, required: ["dia"], additionalProperties: false },
    resumen: (a) => `turno el ${a.dia}`,
    ejecutar: async () => (ejecutadas++, { ok: true, evidencia: { t: 1 } }),
  };
  const ag = agente({ herramientas: [reservar] });
  const c = await charla();
  let id = 0;
  await atenderTurno(ag, { q, modelo: modeloSimulado((p, paso) => paso === 0 ? llamar("reservar", { dia: "martes" }) : (id = resultados(p)[0].operacion_id, responder("Te reservo {{resumen}}, ¿va?", { confirma: [id] }))) }, { conversacionId: c, texto: "martes" });
  await atenderTurno(ag, { q, modelo: { nombre: "caido", paso: async () => { throw new Error("503"); } } }, { conversacionId: c, texto: "sí" });
  await atenderTurno(ag, { q, modelo: modeloSimulado((p, paso) => paso === 0 ? llamar("confirmar_operacion", { operacion_id: id }) : responder("Listo.", { afirma: [id] })) }, { conversacionId: c, texto: "sí" });
  af(ejecutadas === 1, "⭐ el reintento del 'sí' ejecuta lo que la persona vio", ejecutadas);
}

console.log("── 🟡9 · Texto roto: µ de una unidad y el ZWJ de un emoji no son texto roto");
{
  af(cortarTextoRoto("Tenemos el filtro de 5 µm en stock.").cortado === false, "⭐ «5 µm» sale entero");
  af(cortarTextoRoto("Gracias ❤️‍🔥").texto === "Gracias ❤️‍🔥", "⭐ el emoji compuesto no se rompe");
}

console.log("── Recorte que NO pasa la segunda verificación → respaldo (mutante que sobrevivía)");
{
  const frena = (r: { texto: string }) => {
    const f = frasesDe(r.texto).find((x) => /cuando quieras/i.test(x));
    return f ? { motivo: "no prometas disponibilidad", frase: f.trim() } : null;
  };
  const exigeEntrega = (r: { texto: string }) => (/entregamos/i.test(r.texto) ? null : "tenés que decir cuándo entregamos");
  const r = await atenderTurno(agente({ controles: [frena, exigeEntrega] }),
    { q, modelo: modeloSimulado(() => responder("Entregamos martes cuando quieras. Saludos cordiales a todos.")) }, { conversacionId: await charla(), texto: "x" });
  const recortes = r.detalle.verificacion.filter((v) => v.intento === 3);
  af(r.fuente === "respaldo" && recortes.length >= 1 && recortes.every((v) => !v.ok && v.motivos.some((m) => m.includes("cuándo entregamos"))),
    "⭐ lo recortado se re-verifica y, si no pasa, no sale", r.detalle.verificacion);
}

console.log("── controlNoInsistir también frena volver a pedir la confirmación a quien dijo 'ya te confirmo'");
{
  const reservar: Herramienta = {
    nombre: "reservar", descripcion: "r", tipo: "accion", requiereConfirmacion: true,
    parametros: { type: "object", properties: { dia: { type: "string" } }, required: ["dia"], additionalProperties: false },
    resumen: (a) => `turno el ${a.dia}`, ejecutar: async () => ({ ok: true, evidencia: { t: 1 } }),
  };
  const ag = agente({ herramientas: [reservar] });
  const c = await charla();
  let id = 0;
  await atenderTurno(ag, { q, modelo: modeloSimulado((p, paso) => paso === 0 ? llamar("reservar", { dia: "lunes" }) : (id = resultados(p)[0].operacion_id, responder("Te reservo {{resumen}}, ¿va?", { confirma: [id] }))) }, { conversacionId: c, texto: "el lunes" });
  let i = 0;
  const r = await atenderTurno(ag, { q, modelo: modeloSimulado(() => llamar("responder", {
    texto: i++ === 0 ? "Te reservo {{resumen}}." : "Dale, aguardo tu confirmación.",
    operaciones_afirmadas: [], pide_confirmacion: i === 1 ? [id] : [], pide_datos: [], vuelve_la_persona: true,
  })) }, { conversacionId: c, texto: "ya te confirmo" });
  af(r.detalle.verificacion[0]?.ok === false && r.respuesta === "Dale, aguardo tu confirmación.", "⭐ repetir el resumen (sin '?') a quien vuelve ella no sale", r.detalle.verificacion);
}

console.log("── /salud cuenta lo que tiene que contar");
{
  const c = await charla();
  await guardarMensaje(q, c, "saliente", "x", null, { fuente: "modelo", entrega: "fallida" });
  await guardarMensaje(q, c, "saliente", "y", null, { fuente: "modelo", entrega: "pendiente" });
  await q(`UPDATE ag_mensajes SET creado_en = now() - interval '20 minutes' WHERE conversacion_id = $1 AND texto = 'y'`, [c]);
  await q(`INSERT INTO ag_entradas (id_evento, conversacion_id, texto, recibida_en) VALUES ('salud-h', $1, 'hola', now() - interval '10 minutes')`, [c]);
  await q(`INSERT INTO ag_entradas (id_evento, conversacion_id, texto, tomada_en, error) VALUES ('salud-e', $1, 'hola', now(), 'el turno falló 3 veces')`, [c]);
  await q(`INSERT INTO ag_turnos (conversacion_id, entrada, fuente) VALUES ($1, 'x', 'falla')`, [c]);
  const s = await estadoDeSalud(q);
  af(s.salidas_fallidas >= 1 && s.salidas_sin_confirmar >= 1 && s.huerfanas >= 1 && s.entradas_con_error >= 1 && s.fallas >= 1 && !s.ok,
    "⭐ salidas rechazadas y sin confirmar, huérfanas, entradas con error y fallas: todas alertan", s);
  await reanudarConversacion(q, c);
  af((await leerConversacion(q, c))!.estado === "activa", "(y reanudar una charla que no estaba en manos de nadie no rompe)");
}

console.log("── aplicarPortones no pone la etiqueta si la charla ya se reanudó");
{
  const c = await charla();
  puestas.length = 0;
  const t = await atenderTurno(agente(), { q, modelo: pide(), derivar: derivacionEstandar({ q, avisadores: [mail], porton }) }, { conversacionId: c, texto: "x" });
  await reanudarConversacion(q, c);
  await marcarEntrega(q, t.turnoId, { ok: true });
  await aplicarPortones(q, porton);
  af(!puestas.includes(c), "⭐ devuelta al agente antes de que saliera el mensaje: no se le pone la etiqueta", puestas);
  af((await operacionesDe(q, c)).some((o) => o.estado === "ejecutada"), "(la derivación quedó hecha)");
}

console.log("── Si el turno derivó y después cayó al respaldo, no sale un segundo aviso");
{
  const c = await charla();
  avisos.length = 0;
  const derivar = derivacionEstandar({ q, avisadores: [mail] });
  // Deriva y después escribe dos veces algo que no pasa la verificación (afirma una operación inexistente).
  const m = modeloSimulado((p, paso) => (paso === 0 ? llamar("derivar_a_humano", { motivo: "reclamo" }) : responder("Listo, quedó.", { afirma: [987654] })));
  const r = await atenderTurno(agente(), { q, modelo: m, derivar }, { conversacionId: c, texto: "tengo un reclamo" });
  af(avisos.length === 1 && r.respuesta === "Ya le pasé tu consulta al equipo.", "⭐ un solo aviso, y el respaldo dice lo que sí quedó hecho", { avisos, r: r.respuesta });
}

await b.cerrar();
fin("estandar-regresiones-1103");
