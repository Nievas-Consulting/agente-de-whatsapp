/**
 * Lo que encontró un verificador independiente, cada caso con su test para que no
 * vuelva. Todos pasaban `npm test` antes de este archivo: son los agujeros que la suite no veía.
 *
 *   npx tsx tests/estandar-regresiones.mts
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloCaido, modeloSimulado, responder, resultados, type Guion } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, operacionesDe, soltarConversacion, tomarConversacion } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import { entradasConError, entradasHuerfanas, extraerEvento, procesarEvento, procesarHuerfana } from "../lib/agente/estandar/entrada";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "../lib/agente/estandar/ejemplo/tienda";
import { verificarRespuesta } from "../lib/agente/estandar/verificacion";
import type { Modelo } from "../lib/agente/estandar/modelo";
import type { DefinicionAgente, Herramienta, Respuesta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const pedidos: any[] = [];
const tienda = agenteTienda({
  catalogo: async () => CATALOGO_DE_EJEMPLO,
  registrarPedido: async (p) => { pedidos.push(p); return { id: "P-" + pedidos.length }; },
});
let n = 0;
const charla = () => abrirConversacion(q, "whatsapp", "reg-" + ++n);
const conDatos: Guion = (_p, _paso) => [llamar("anotar_dato", { dato: "nombre", valor: "Ana" }), llamar("anotar_dato", { dato: "direccion", valor: "Calle A 100" })];

/** Pedido de 2 yerbas: turno de resumen + turno de confirmación. Devuelve las respuestas. */
async function pedirDosYerbas(c: number, primero = true) {
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id) {
      if (primero && paso === 0) return conDatos(p, paso);
      if (paso === (primero ? 1 : 0)) return llamar("registrar_pedido", { producto: "yerba", cantidad: 2 });
      const r = resultados(p).at(-1)!;
      id = r.operacion_id;
      return responder(`Te anoto ${r.resumen}. ¿Va?`, { confirma: [id] });
    }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    const r = resultados(p)[0];
    return r.ok ? responder(`Listo, pedido ${r.evidencia.pedido_id}.`, { afirma: [r.operacion_id] }) : responder("No pude registrarlo.");
  });
  const t1 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "2 yerbas" });
  const t2 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "sí" });
  return [t1, t2];
}

console.log("── C2 · El mismo pedido una semana después es un pedido NUEVO, no el viejo");
{
  pedidos.length = 0;
  const c = await charla();
  await pedirDosYerbas(c);
  const [, segunda] = await pedirDosYerbas(c, false);
  af(pedidos.length === 2, "⭐ se registran los dos pedidos", pedidos.length);
  af(segunda.respuesta.startsWith("Listo, pedido P-2"), "y la segunda confirmación lleva SU evidencia, no la vieja", segunda.respuesta);
}

console.log("── I1 · Un operacion_id raro no tira el turno");
{
  const c = await charla();
  const m = modeloSimulado((p, paso) => (paso === 0 ? llamar("confirmar_operacion", { operacion_id: "el-ultimo" }) : responder("¿Qué pedido querés confirmar?")));
  const r = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "confirmo" });
  af(r.fuente === "modelo" && r.detalle.llamadas[0]?.ok === false, "⭐ vuelve como rechazo y el turno contesta", r.detalle.llamadas[0]);
}

console.log("── I1 · Si el turno se cae en el canal, los mensajes no se pierden");
{
  const roto: Modelo = { nombre: "roto", paso: async () => ({ llamadas: null as any, texto: null, uso: { entrada: 0, salida: 0 } }) };
  const ev = extraerEvento({ id_evento: "caida-1", contacto_ref: "reg-caida", texto: "hola" });
  let tiro = false;
  try { await procesarEvento(tienda, { q, modelo: roto }, ev); } catch { tiro = true; }
  const [e] = await q(`SELECT tomada_en FROM ag_entradas WHERE id_evento = 'caida-1'`);
  af(tiro && e!.tomada_en === null, "⭐ la tanda vuelve a quedar sin tomar, para el barrido", e);
}

console.log("── I2 · Lo que se ejecuta es lo que se confirmó: si cambió la dirección, resumen nuevo");
{
  pedidos.length = 0;
  const c = await charla();
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id) {
      if (paso === 0) return conDatos(p, paso);
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 1 });
      id = resultados(p)[2].operacion_id;
      return responder(`Te anoto ${resultados(p)[2].resumen}. ¿Va?`, { confirma: [id] });
    }
    // "sí, pero mandalo a Calle B 999": el modelo anota la dirección nueva y confirma.
    if (paso === 0) return [llamar("anotar_dato", { dato: "direccion", valor: "Calle B 999" }), llamar("confirmar_operacion", { operacion_id: id })];
    return responder("Dale, ¿te lo anoto para Calle B 999?");
  });
  await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "1 yerba, Ana, Calle A 100" });
  const t2 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "sí, pero mandalo a Calle B 999" });
  af(pedidos.length === 0, "⭐ no sale un pedido a una dirección que la persona no vio en el resumen", pedidos);
  af(t2.detalle.llamadas[1]?.porque?.includes("direccion"), "el modelo recibe qué cambió", t2.detalle.llamadas[1]);
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "reemplazada", "la pendiente vieja queda reemplazada", op!.estado);
}

console.log("── I3 · Cada respaldo que dice 'le pasé tu mensaje' tiene SU aviso");
{
  const c = await charla();
  const avisos: string[] = [];
  const derivar = async (d: { motivo: string }) => { avisos.push(d.motivo); return { ok: true, evidencia: { aviso: avisos.length } }; };
  const mentiroso = () => modeloSimulado(() => responder("Listo, tu pedido quedó registrado.", { afirma: [777777] }));
  await atenderTurno(tienda, { q, modelo: mentiroso(), derivar }, { conversacionId: c, texto: "x" });
  const r2 = await atenderTurno(tienda, { q, modelo: mentiroso(), derivar }, { conversacionId: c, texto: "y" });
  const r3 = await atenderTurno(tienda, { q, modelo: mentiroso(), derivar }, { conversacionId: c, texto: "z" });
  af(r2.respuesta.includes("le pasé") && r3.respuesta.includes("le pasé") && avisos.length === 2, "⭐ dos respaldos que dicen 'le pasé', dos avisos", avisos.length);
  const caida = await atenderTurno(tienda, { q, modelo: modeloCaido(), derivar }, { conversacionId: await charla(), texto: "x" });
  af(caida.fuente === "falla" && avisos.length === 2 && !caida.respuesta.includes("le pasé"), "con el modelo caído no se promete un pase: es una falla y se reintenta", caida.respuesta);
}

console.log("── I4 · La verificación no acepta afirmaciones que no son acciones hechas");
{
  const c = await charla();
  // "Listo, tu pedido quedó registrado" afirmando una CONSULTA.
  const m1 = modeloSimulado((p, paso) => (paso === 0 ? llamar("consultar_precio", { producto: "yerba" }) : responder("Listo, tu pedido quedó registrado.", { afirma: [resultados(p)[0].operacion_id] })));
  const r1 = await atenderTurno(tienda, { q, modelo: m1 }, { conversacionId: c, texto: "x" });
  // Declarar la consulta no es motivo (mandaba a reescribir turnos buenos); el anuncio sin
  // pedido hecho lo sigue frenando la red de la tienda.
  af(r1.fuente !== "modelo" && r1.detalle.verificacion[0]!.motivos.some((x) => x.includes("anuncia")) &&
    !r1.detalle.verificacion[0]!.motivos.some((x) => x.includes("es una consulta")), "⭐ una consulta no habilita un 'listo', y declararla no es el motivo", r1.detalle.verificacion[0]);
  const mOk = modeloSimulado((p, paso) => (paso === 0 ? llamar("consultar_precio", { producto: "yerba" }) : responder("La yerba está $3200.", { afirma: [resultados(p)[0].operacion_id] })));
  const rOk = await atenderTurno(tienda, { q, modelo: mOk }, { conversacionId: c, texto: "precio" });
  af(rOk.fuente === "modelo", "⭐ un turno bueno que declara su consulta sale igual (no se reescribe)", rOk.detalle.verificacion);
  // Afirmar en el texto sin declarar nada: lo ataja la red de la tienda sobre la salida.
  const m2 = modeloSimulado(() => responder("Listo, tu pedido quedó registrado."));
  const r2 = await atenderTurno(tienda, { q, modelo: m2 }, { conversacionId: c, texto: "y" });
  af(r2.fuente === "respaldo" && r2.detalle.verificacion[0]!.motivos.some((x) => x.includes("anuncia")), "⭐ 'tu pedido quedó registrado' sin declararlo no sale", r2.detalle.verificacion[0]);
  // El modelo pegando un respaldo por su cuenta.
  const m3 = modeloSimulado(() => responder("{{respaldo_derivado}}"));
  const r3 = await atenderTurno(tienda, { q, modelo: m3 }, { conversacionId: c, texto: "z" });
  af(r3.detalle.verificacion[0]!.motivos.some((x) => x.includes("solo el sistema")), "⭐ el modelo no puede usar los textos de respaldo", r3.detalle.verificacion[0]);
  // Un texto del cliente que promete algo, sin la operación.
  const v = verificarRespuesta({
    respuesta: { texto: "{{en_camino}}", operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [] },
    operaciones: [], turnoId: 1, hechos: {}, datos: {}, textos: { respaldo: "r", en_camino: "Tu pedido está en camino." },
    textosQueRequieren: { en_camino: "registrar_pedido" },
  });
  af(!v.ok && v.motivos[0]!.includes("registrar_pedido"), "un texto que promete necesita su operación ejecutada", v.motivos);
  // Lo que NO tiene que atajar la red: preguntar por el pedido no es anunciarlo.
  const m4 = modeloSimulado(() => responder("¿Querés que armemos el pedido?"));
  const r4 = await atenderTurno(tienda, { q, modelo: m4 }, { conversacionId: c, texto: "w" });
  af(r4.fuente === "modelo", "la red no se dispara con una pregunta sobre el pedido", r4.detalle.verificacion[0]);
}

console.log("── M1 · El candado de la conversación tiene dueño");
{
  const c = await charla();
  af(await tomarConversacion(q, c, "A", 1), "A lo toma");
  await q(`UPDATE ag_conversaciones SET ocupada_hasta = now() - interval '1 second' WHERE id = $1`, [c]); // vence
  af(await tomarConversacion(q, c, "B"), "vencido, lo toma B");
  await soltarConversacion(q, c, "A"); // el finally tardío de A
  af(!(await tomarConversacion(q, c, "C")), "⭐ A no le suelta el candado a B");
  await soltarConversacion(q, c, "B");
  af(await tomarConversacion(q, c, "C"), "B sí lo suelta");
}

console.log("── M2 · Las claves del prototipo no son datos");
{
  const c = await charla();
  const m = modeloSimulado((p, paso) => (paso === 0 ? llamar("anotar_dato", { dato: "constructor", valor: "x" }) : responder("ok", { pide: ["toString"] })));
  const r = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "x" });
  af(r.detalle.llamadas[0]?.ok === false, "anotar 'constructor' se rechaza", r.detalle.llamadas[0]);
  af(r.detalle.verificacion[0]!.motivos.some((x) => x.includes("no es un dato")), "pedir 'toString' es pedir un dato que no existe", r.detalle.verificacion[0]);
}

console.log("── M4 · Un reintento del canal recupera la respuesta solo del evento que cerró la tanda");
{
  const m = modeloSimulado(() => responder("Hola, ¿qué necesitás?"));
  const dep = { q, modelo: m };
  const [a, c] = await Promise.all([
    procesarEvento(tienda, dep, extraerEvento({ id_evento: "rt-1", contacto_ref: "reintentos", texto: "hola" }), { esperaMs: 40 }),
    (async () => { await new Promise((r) => setTimeout(r, 10)); return procesarEvento(tienda, dep, extraerEvento({ id_evento: "rt-2", contacto_ref: "reintentos", texto: "una consulta" }), { esperaMs: 40 }); })(),
  ]);
  af(a.accion === "juntado" && c.accion === "respondido", "el primero se juntó, el segundo respondió", [a.accion, c.accion]);
  const reintentoUltimo = await procesarEvento(tienda, dep, extraerEvento({ id_evento: "rt-2", contacto_ref: "reintentos", texto: "una consulta" }));
  const reintentoJuntado = await procesarEvento(tienda, dep, extraerEvento({ id_evento: "rt-1", contacto_ref: "reintentos", texto: "hola" }));
  af(reintentoUltimo.accion === "duplicado" && (reintentoUltimo as any).respuesta === "Hola, ¿qué necesitás?", "⭐ el reintento del último trae la misma respuesta", reintentoUltimo);
  af(reintentoJuntado.accion === "duplicado" && !(reintentoJuntado as any).respuesta, "⭐ el de un juntado no (si no, saldría dos veces)", reintentoJuntado);
}

console.log("── M5 · Si el turno ejecutó algo y la respuesta cae al respaldo, la persona se entera");
{
  pedidos.length = 0;
  const c = await charla();
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id) {
      if (paso === 0) return conDatos(p, paso);
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 3 });
      id = resultados(p)[2].operacion_id;
      return responder(`Te anoto ${resultados(p)[2].resumen}. ¿Va?`, { confirma: [id] });
    }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("Listo, en camino ya.", { afirma: [9999] }); // miente dos veces → respaldo
  });
  await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "3 yerbas" });
  const t2 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "sí" });
  af(pedidos.length === 1 && t2.fuente === "respaldo", "el pedido se hizo y la respuesta cayó al respaldo", [pedidos.length, t2.fuente]);
  af(t2.respuesta.includes("quedó hecho") && t2.respuesta.includes("3 de yerba"), "⭐ el respaldo dice lo que sí quedó hecho", t2.respuesta);
  const [msj] = await q(`SELECT meta FROM ag_mensajes WHERE turno_id = $1 AND direccion = 'saliente'`, [t2.turnoId]);
  af((msj!.meta.operaciones_afirmadas as number[]).includes(id), "y lo afirma con la operación registrada", msj!.meta);
}

// ═══════════════════════════════════════════════════════════════════════════
// SEGUNDA PASADA del verificador: lo que abrieron los arreglos de la primera.
// ═══════════════════════════════════════════════════════════════════════════

let catalogos = 0;
const mandarCatalogo: Herramienta = {
  nombre: "mandar_catalogo", descripcion: "manda el catálogo por mail", tipo: "accion",
  parametros: { type: "object", properties: {}, additionalProperties: false },
  ejecutar: async () => { catalogos++; return { ok: true, evidencia: { mail: catalogos } }; },
};
const conCatalogo = (extra: Partial<DefinicionAgente> = {}): DefinicionAgente => ({ ...tienda, herramientas: [...tienda.herramientas, mandarCatalogo], ...extra });

console.log("── P1 · ⭐ El caso del verificador: un mensaje + 3 barridos de huérfanas = la acción corre UNA vez");
// Antes: el control roto tiraba el turno, la tanda volvía a "sin tomar", el barrido le daba otro
// turno, y cada turno nuevo volvía a mandar el catálogo (4 veces) y a pagar el modelo.
for (const [como, agenteRoto, modeloDelCaso] of [
  ["un control del cliente que tira", () => conCatalogo({ controles: [() => { throw new Error("bug del control"); }] }), null],
  ["el modelo que se rompe después de ejecutar", () => conCatalogo(), "seCae"],
] as const) {
  catalogos = 0;
  const ref = "reg-repetida-" + como.length;
  const modelo = (): Modelo => {
    let primero = true;
    return modeloDelCaso === "seCae"
      ? { nombre: "x", paso: async () => {
          if (primero) { primero = false; return { llamadas: [llamar("mandar_catalogo")], texto: null, uso: { entrada: 0, salida: 0 } }; }
          return { llamadas: null as any, texto: null, uso: { entrada: 0, salida: 0 } };
        } }
      : modeloSimulado((p, paso) => (paso === 0 ? llamar("mandar_catalogo") : responder("Te lo mandé.", { afirma: [resultados(p)[0]?.operacion_id ?? 0] })));
  };
  try { await procesarEvento(agenteRoto(), { q, modelo: modelo() }, extraerEvento({ id_evento: ref, contacto_ref: ref, texto: "catálogo" })); } catch { /* */ }
  const [{ conversacion_id: cid }] = await q<{ conversacion_id: number }>(`SELECT conversacion_id FROM ag_entradas WHERE id_evento = $1`, [ref]);
  for (let i = 0; i < 3; i++) {
    await q(`UPDATE ag_entradas SET recibida_en = now() - interval '10 minutes' WHERE id_evento = $1`, [ref]);
    if ((await entradasHuerfanas(q, 60)).includes(cid!)) {
      try { await procesarHuerfana(agenteRoto(), { q, modelo: modelo() }, cid!); } catch { /* */ }
    }
  }
  af(catalogos === 1, `⭐ ${como}: el catálogo sale una sola vez`, catalogos + " veces");
}

console.log("── P1 · Un control del cliente que tira no tira el turno, y el respaldo avisa lo hecho");
{
  catalogos = 0;
  const c = await charla();
  const m = modeloSimulado((p, paso) => (paso === 0 ? llamar("mandar_catalogo") : responder("Te lo mandé.", { afirma: [resultados(p)[0]?.operacion_id ?? 0] })));
  const r = await atenderTurno(conCatalogo({ controles: [() => { throw new Error("bug del control"); }] }), { q, modelo: m }, { conversacionId: c, texto: "mandame el catálogo" });
  af(r.fuente === "respaldo" && catalogos === 1, "⭐ el turno contesta (respaldo) y la acción corrió una vez", [r.fuente, catalogos]);
  af(r.respuesta.includes("quedó hecho"), "y el respaldo dice que el catálogo salió", r.respuesta);
}

console.log("── P1 · Un turno que se cae DESPUÉS de ejecutar una acción no se reintenta");
{
  catalogos = 0;
  let primero = true;
  const seCaeDespues: Modelo = { nombre: "x", paso: async () => {
    if (primero) { primero = false; return { llamadas: [llamar("mandar_catalogo")], texto: null, uso: { entrada: 0, salida: 0 } }; }
    return { llamadas: null as any, texto: null, uso: { entrada: 0, salida: 0 } };
  } };
  const ev = extraerEvento({ id_evento: "cae-despues", contacto_ref: "reg-cae-despues", texto: "catálogo" });
  try { await procesarEvento(conCatalogo(), { q, modelo: seCaeDespues }, ev); } catch { /* se esperaba */ }
  const [e] = await q(`SELECT tomada_en, error FROM ag_entradas WHERE id_evento = 'cae-despues'`);
  af(e!.tomada_en !== null && /acción/.test(e!.error), "⭐ queda tomada con el error para una persona, no vuelve al barrido", e);
  af(catalogos === 1, "la acción corrió una sola vez", catalogos);
}

console.log("── P1 · Un turno que falla siempre igual se intenta 3 veces y para");
{
  const roto: Modelo = { nombre: "roto", paso: async () => ({ llamadas: null as any, texto: null, uso: { entrada: 0, salida: 0 } }) };
  const ev = extraerEvento({ id_evento: "siempre-falla", contacto_ref: "reg-siempre-falla", texto: "hola" });
  try { await procesarEvento(tienda, { q, modelo: roto }, ev); } catch { /* intento 1 */ }
  const [{ conversacion_id: cid }] = await q<{ conversacion_id: number }>(`SELECT conversacion_id FROM ag_entradas WHERE id_evento = 'siempre-falla'`);
  for (let i = 0; i < 5; i++) {
    await q(`UPDATE ag_entradas SET recibida_en = now() - interval '10 minutes' WHERE id_evento = 'siempre-falla'`);
    if ((await entradasHuerfanas(q, 60)).includes(cid!)) {
      try { await procesarHuerfana(tienda, { q, modelo: roto }, cid!); } catch { /* se esperaba */ }
    }
  }
  const [e] = await q(`SELECT intentos, tomada_en, error FROM ag_entradas WHERE id_evento = 'siempre-falla'`);
  af(e!.intentos === 3 && e!.tomada_en !== null && /3 veces/.test(e!.error), "⭐ tres intentos y queda con error", e);
}

console.log("── P2 · Después de una corrección, el resumen nuevo dice la dirección nueva");
{
  const c = await charla();
  let primerTurno = true;
  const m = modeloSimulado((p, paso) => {
    if (primerTurno) {
      if (paso === 0) return conDatos(p, paso);
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 1 });
      primerTurno = false;
      return responder(`Te anoto ${resultados(p)[2].resumen}. ¿Va?`, { confirma: [resultados(p)[2].operacion_id] });
    }
    if (paso === 0) return [llamar("anotar_dato", { dato: "direccion", valor: "Calle B 999" }), llamar("registrar_pedido", { producto: "yerba", cantidad: 1 })];
    return responder(`Te anoto ${resultados(p)[1].resumen}. ¿Va?`, { confirma: [resultados(p)[1].operacion_id] });
  });
  await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "1 yerba" });
  const t2 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "mejor mandalo a Calle B 999" });
  af(t2.respuesta.includes("Calle B 999") && !t2.respuesta.includes("Calle A"), "⭐ el resumen que ve la persona es el nuevo", t2.respuesta);
  const ops = await operacionesDe(q, c);
  af(ops[0]!.estado === "reemplazada" && ops[1]!.estado === "pendiente", "la vieja queda reemplazada", ops.map((o) => o.estado));
}

console.log("── P3 · La red de la tienda: anuncios sí, preguntas y fallas honestas no");
{
  const red = tienda.controles![1]!;
  const di = (texto: string) => red({ texto, operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [] } as Respuesta, { operaciones: [], hechos: {} });
  for (const t of [
    "Listo, tu pedido quedó registrado.", "Ya registré tu pedido.", "Tu pedido está en camino.", "El pedido ya está confirmado.",
    // Los que la versión de la 2da pasada dejaba pasar (3ra pasada):
    "Su pedido quedó registrado", "Tu pedido de 2 yerbas quedó registrado", "Tu pedido fue registrado con éxito", "Pedido registrado ✅",
    "Tu pedido quedó registrado, si necesitás algo avisame.",
  ]) {
    af(di(t) !== null, `ataja: "${t}"`);
  }
  for (const t of [
    "¿Dejo el pedido anotado con estos datos?", "Para que el pedido quede confirmado, respondeme sí.",
    "Tu pedido no quedó registrado: hubo un error", "No registré tu pedido porque no hay stock",
    "Todavía no confirmé el pedido", "Para tener el pedido listo el martes…", "El pedido todavía no está hecho",
    "¿Querés que te arme el pedido?", "El pedido mínimo es de 2 unidades.", "¿Querés que registre tu pedido?",
    // Los que la versión de la 2da pasada seguía frenando (3ra pasada):
    "No te registré el pedido porque falta la dirección", "Aún no te anoté el pedido",
    "Tu pedido está listo para confirmar: 2 yerbas a Calle 1. ¿Lo registro?",
  ]) af(di(t) === null, `⭐ deja pasar: "${t}"`);
}

console.log("── P4 · usaHechos: cambiar un dato que no entra al resumen no invalida; uno que entra, sí");
{
  let reservas = 0;
  const reservar: Herramienta = {
    nombre: "reservar", descripcion: "reserva", tipo: "accion", requiereConfirmacion: true, usaHechos: ["nombre"],
    parametros: { type: "object", properties: { dia: { type: "string" } }, required: ["dia"], additionalProperties: false },
    resumen: (a, ctx) => `el ${a.dia} a nombre de ${ctx.hechos.nombre?.valor}`,
    ejecutar: async () => { reservas++; return { ok: true, evidencia: { r: reservas } }; },
  };
  const datos = { nombre: "n", comentario: "c", alergia: "a" };
  const conUsa: DefinicionAgente = { nombre: "r", prompt: "", herramientas: [reservar], datos, textos: { respaldo: "r" } };
  const sinUsa: DefinicionAgente = { ...conUsa, herramientas: [{ ...reservar, usaHechos: undefined }] };
  // En el turno 1 ya hay nombre Y comentario; en el turno 2 cambia/aparece un dato y se confirma.
  const probar = async (agente: DefinicionAgente, cambio: { dato: string; valor: string }) => {
    const c = await charla();
    let id = 0;
    const m = modeloSimulado((p, paso) => {
      if (!id) {
        if (paso === 0) return [llamar("anotar_dato", { dato: "nombre", valor: "Ana" }), llamar("anotar_dato", { dato: "comentario", valor: "timbre" })];
        if (paso === 1) return llamar("reservar", { dia: "lunes" });
        id = resultados(p)[2].operacion_id;
        return responder("{{resumen}}. ¿Va?", { confirma: [id] });
      }
      if (paso === 0) return [llamar("anotar_dato", cambio), llamar("confirmar_operacion", { operacion_id: id })];
      return responder("ok");
    });
    reservas = 0;
    await atenderTurno(agente, { q, modelo: m }, { conversacionId: c, texto: "lunes" });
    await atenderTurno(agente, { q, modelo: m }, { conversacionId: c, texto: "sí" });
    return reservas;
  };
  af(await probar(conUsa, { dato: "comentario", valor: "timbre roto" }) === 1, "⭐ de más: corregir un dato que no entra al resumen no invalida");
  af(await probar(conUsa, { dato: "nombre", valor: "Beto" }) === 0, "cambiar el nombre del resumen, sí invalida");
  af(await probar(sinUsa, { dato: "alergia", valor: "maní" }) === 0, "⭐ de menos: sin usaHechos, un dato NUEVO también invalida (lo recibiría ejecutar)");
}

console.log("── P5 · Pedir de nuevo, en el mismo turno, lo que se acaba de confirmar no crea otra pendiente");
{
  const c = await charla();
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id) {
      if (paso === 0) return conDatos(p, paso);
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 1 });
      id = resultados(p)[2].operacion_id;
      return responder("{{resumen}}. ¿Va?", { confirma: [id] });
    }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 1 });
    return responder("Listo.", { afirma: [id] });
  });
  await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "1 yerba" });
  const t2 = await atenderTurno(tienda, { q, modelo: m }, { conversacionId: c, texto: "sí" });
  af(t2.detalle.llamadas[1]?.estado === "ejecutada" && (await operacionesDe(q, c)).length === 1, "⭐ devuelve la ejecutada, sin otra pendiente", t2.detalle.llamadas);
}

console.log("── G1 · El mensaje que falla siempre no se lleva puesto al nuevo, y alguien se entera");
{
  const avisos: string[] = [];
  const derivar = async (d: { motivo: string }) => { avisos.push(d.motivo); return { ok: true, evidencia: { a: 1 } }; };
  // El modelo se rompe solo con el mensaje "veneno"; con lo demás contesta.
  const modelo: Modelo = { nombre: "x", paso: async (p) => {
    const ultimo = String([...p.mensajes].reverse().find((m) => m.role === "user")?.content ?? "");
    if (ultimo.includes("veneno")) return { llamadas: null as any, texto: null, uso: { entrada: 0, salida: 0 } };
    return { llamadas: [responder("Acá estoy.")], texto: null, uso: { entrada: 0, salida: 0 } };
  } };
  const dep = { q, modelo, derivar };
  const ref = "reg-veneno";
  const huerfanas = async () => {
    await q(`UPDATE ag_entradas SET recibida_en = now() - interval '10 minutes' WHERE id_evento LIKE 'veneno-%' AND tomada_en IS NULL`);
    const [{ conversacion_id: cid }] = await q<{ conversacion_id: number }>(`SELECT conversacion_id FROM ag_entradas WHERE id_evento = 'veneno-1'`);
    if ((await entradasHuerfanas(q, 60)).includes(cid!)) { try { return await procesarHuerfana(tienda, dep, cid!); } catch { return null; } }
    return null;
  };
  try { await procesarEvento(tienda, dep, extraerEvento({ id_evento: "veneno-1", contacto_ref: ref, texto: "veneno" })); } catch { /* 1 */ }
  await huerfanas(); // 2
  // La persona insiste: este mensaje se junta con el que ya falló dos veces.
  try { await procesarEvento(tienda, dep, extraerEvento({ id_evento: "veneno-2", contacto_ref: ref, texto: "hola? me contestás?" })); } catch { /* 3 */ }
  const r = await huerfanas(); // el nuevo, solo
  const [nuevo] = await q(`SELECT turno_id, error FROM ag_entradas WHERE id_evento = 'veneno-2'`);
  af(r?.accion === "respondido" && nuevo!.turno_id !== null, "⭐ el mensaje nuevo tiene su turno y se contesta", [r?.accion, nuevo]);
  const conError = await entradasConError(q);
  af(conError.some((e) => e.texto === "veneno") && !conError.some((e) => e.texto.startsWith("hola?")), "el que falla siempre queda a la vista en entradasConError, el nuevo no", conError.map((e) => e.texto));
  af(avisos.length === 1 && avisos[0]!.includes("no pudo contestar"), "⭐ y el equipo recibe UN aviso", avisos);
}

console.log("── P6 · responder con argumentos null no tira el turno");
{
  const c = await charla();
  const nulo: Modelo = { nombre: "nulo", paso: async () => ({ llamadas: [{ id: "x", type: "function", function: { name: "responder", arguments: "null" } }], texto: null, uso: { entrada: 0, salida: 0 } }) };
  let r: Awaited<ReturnType<typeof atenderTurno>> | null = null;
  try { r = await atenderTurno(tienda, { q, modelo: nulo }, { conversacionId: c, texto: "hola" }); } catch { /* era el bug */ }
  af(r?.fuente === "respaldo", "⭐ cae al respaldo en vez de tirar", r?.fuente);
}

console.log("── validarDato: un valor con forma de otra cosa no se anota");
{
  const c = await charla();
  const conValidacion = {
    ...tienda,
    datos: { ...tienda.datos, telefono: "teléfono de contacto" },
    validarDato: (dato: string, valor: string) =>
      dato === "telefono" && !/^\d{8,15}$/.test(valor.replace(/\D/g, "")) ? "un teléfono tiene entre 8 y 15 dígitos" : null,
  };
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("anotar_dato", { dato: "telefono", valor: "Pago en efectivo cuando llega" });
    const r = resultados(p)[0];
    return r.ok ? responder("Anotado.") : responder("¿Me pasás tu teléfono?", { pide: ["telefono"] });
  });
  const r = await atenderTurno(conValidacion, { q, modelo: m }, { conversacionId: c, texto: "pago en efectivo cuando llega" });
  const [h] = await q(`SELECT count(*)::int AS n FROM ag_hechos WHERE conversacion_id = $1 AND dato = 'telefono'`, [c]);
  af(h!.n === 0 && r.detalle.llamadas[0]?.ok === false && /8 y 15/.test(r.detalle.llamadas[0]?.porque ?? ""), "⭐ no se anota y el modelo recibe por qué", r.detalle.llamadas[0]);
  af(r.respuesta === "¿Me pasás tu teléfono?" && r.fuente === "modelo", "⭐ y como no quedó anotado, pedirlo no es 'pedir lo que ya sabe'", r.respuesta);
}

await b.cerrar();
fin("estandar-regresiones");
