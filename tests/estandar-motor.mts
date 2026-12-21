/**
 * El motor del agente estándar, con el modelo SIMULADO y un Postgres real (PGlite).
 *
 *   npx tsx tests/estandar-motor.mts
 *
 * Lo que se prueba es lo que el código garantiza aunque el modelo se porte mal: que una
 * herramienta que falla no se convierte en un "listo", que los requisitos frenan, que el ciclo
 * tiene tope, que el respaldo no promete lo que no hizo.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloCaido, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, hechosVigentes, operacionesDe } from "../lib/agente/estandar/estado";
import { atenderTurno, conLaConversacion } from "../lib/agente/estandar/motor";
import type { DefinicionAgente, Herramienta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const eco: Herramienta = {
  nombre: "consultar_eco", descripcion: "devuelve lo que le das", tipo: "consulta",
  parametros: { type: "object", properties: { x: { type: "string" } }, required: ["x"], additionalProperties: false },
  ejecutar: async (a) => ({ ok: true, datos: { eco: a.x } }),
};
const rota: Herramienta = {
  nombre: "reservar", descripcion: "reserva", tipo: "accion",
  parametros: { type: "object", properties: {}, additionalProperties: false },
  ejecutar: async () => { throw new Error("se cayó el proveedor"); },
};
const sinEvidencia: Herramienta = {
  nombre: "avisar", descripcion: "avisa", tipo: "accion",
  parametros: { type: "object", properties: {}, additionalProperties: false },
  ejecutar: async () => ({ ok: true, datos: { dice: "listo" } }),
};
const conRequisito: Herramienta = {
  nombre: "agendar", descripcion: "agenda", tipo: "accion",
  parametros: { type: "object", properties: { dia: { type: "string", enum: ["lunes", "martes"] } }, required: ["dia"], additionalProperties: false },
  requisitos: [{ que: "el nombre de la persona", cumple: (_a, c) => !!c.hechos.nombre }],
  ejecutar: async (a) => ({ ok: true, datos: { dia: a.dia }, evidencia: { reserva: "R-1" } }),
};

const agente = (extra: Partial<DefinicionAgente> = {}): DefinicionAgente => ({
  nombre: "prueba", prompt: "Sos un agente de prueba.",
  herramientas: [eco, rota, sinEvidencia, conRequisito],
  datos: { nombre: "nombre", email: "email" },
  textos: { respaldo: "Perdón, no pude responder ahora.", respaldo_derivado: "Le pasé tu mensaje al equipo.", saludo: "Hola, soy la tienda." },
  ...extra,
});

let n = 0;
const nuevaCharla = () => abrirConversacion(q, "prueba", "c" + ++n);

// ═══════════════════════════════════════════════════════════════════════════
console.log("── El modelo pide una herramienta, ve el resultado y responde");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("consultar_eco", { x: "hola" });
    const r = resultados(p)[0];
    return responder(`dijo ${r.datos.eco} {{saludo}}`);
  });
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "hola" });
  af(r.fuente === "modelo", "sale del modelo", r.fuente);
  af(r.respuesta === "dijo hola Hola, soy la tienda.", "⭐ el texto del cliente lo pega el código, literal", r.respuesta);
  af(r.detalle.llamadas[0]?.nombre === "consultar_eco" && r.detalle.llamadas[0]?.ok, "la llamada queda en el detalle");
  af(r.detalle.uso.entrada === 200 && r.detalle.pasos === 2, "el consumo suma los dos pasos", r.detalle.uso);
  const ops = await operacionesDe(q, c);
  af(ops.length === 1 && ops[0]!.estado === "ejecutada" && ops[0]!.tipo === "consulta", "la consulta queda registrada como operación");
  const [msj] = await q(`SELECT count(*)::int AS n FROM ag_mensajes WHERE conversacion_id = $1`, [c]);
  af(msj!.n === 2, "se guardan el mensaje de la persona y la respuesta", msj);
}

console.log("── Una herramienta que FALLA no se convierte en un 'listo'");
{
  const c = await nuevaCharla();
  // El modelo malo: la herramienta falló y él igual afirma la operación. Dos veces.
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("reservar");
    const id = resultados(p)[0].operacion_id;
    return responder("Listo, quedó reservado.", { afirma: [id] });
  });
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "reservame" });
  af(r.fuente === "respaldo", "⭐ la afirmación falsa no sale: respaldo", r.fuente);
  af(!r.respuesta.includes("reservado"), "el texto mentiroso no llega a la persona", r.respuesta);
  af(r.detalle.verificacion.length === 2 && !r.detalle.verificacion[1]!.ok, "se le devolvió UNA vez para reescribir", r.detalle.verificacion.length);
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "fallida" && /proveedor/.test(op!.error ?? ""), "la operación queda fallida con el error", op);
  const pedidoReescritura = m.pedidos.at(-1)!;
  af(pedidoReescritura.forzar === "responder", "la reescritura obliga a responder");
  const motivo = JSON.parse((pedidoReescritura.mensajes.at(-1) as any).content);
  af(motivo.no_se_mando && motivo.motivos[0].includes("fallida"), "el motivo le dice que la operación falló", motivo);
}

console.log("── Si el modelo reescribe con la verdad, sale la reescrita");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("reservar");
    if (paso === 1) return responder("Listo, quedó reservado.", { afirma: [resultados(p)[0].operacion_id] });
    return responder("No pude hacer la reserva, el sistema no respondió. ¿Querés que lo intente de nuevo?");
  });
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "reservame" });
  af(r.fuente === "reescrita" && r.respuesta.startsWith("No pude"), "sale la versión honesta", r);
}

console.log("── Una acción con ok pero SIN evidencia cuenta como fallida");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((p, paso) => (paso === 0 ? llamar("avisar") : responder("Avisé al equipo.", { afirma: [resultados(p)[0].operacion_id] })));
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "avisales" });
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "fallida" && /evidencia/.test(op!.error ?? ""), "⭐ sin evidencia no hay 'hecho'", op);
  af(r.fuente === "respaldo", "y el 'avisé' no sale", r.fuente);
}

console.log("── Los requisitos y los argumentos los valida el código");
{
  const c = await nuevaCharla();
  const vistos: any[] = [];
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("agendar", { dia: "domingo" });
    if (paso === 1) { vistos.push(resultados(p)[0]); return llamar("agendar", { dia: "lunes" }); }
    if (paso === 2) { vistos.push(resultados(p)[1]); return llamar("anotar_dato", { dato: "nombre", valor: "Ana" }); }
    if (paso === 3) return llamar("agendar", { dia: "lunes" });
    vistos.push(resultados(p)[3]);
    return responder("Te agendé el lunes.", { afirma: [resultados(p)[3].operacion_id] });
  });
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "soy Ana, el lunes" });
  af(/domingo|uno de/.test(vistos[0].porque), "un valor fuera del enum se rechaza", vistos[0]);
  af(vistos[1].faltan?.[0] === "el nombre de la persona" && vistos[1].que_hacer_en_su_lugar, "⭐ sin el requisito no corre, y dice qué conseguir", vistos[1]);
  af(vistos[2].ok && vistos[2].evidencia?.reserva === "R-1", "con el dato anotado, corre y devuelve evidencia", vistos[2]);
  af(r.fuente === "modelo", "la confirmación respaldada sale", r.fuente);
  const ops = await operacionesDe(q, c);
  af(ops.filter((o) => o.herramienta === "agendar").length === 1, "los rechazos no registran operaciones", ops.length);
}

console.log("── La misma acción con los mismos datos no se ejecuta dos veces");
{
  const c = await nuevaCharla();
  let ejecuciones = 0;
  const contada: Herramienta = { ...conRequisito, nombre: "agendar2", requisitos: [], ejecutar: async () => { ejecuciones++; return { ok: true, evidencia: { reserva: "R-" + ejecuciones } }; } };
  const m = modeloSimulado((p, paso) => (paso < 2 ? llamar("agendar2", { dia: "martes" }) : responder("ok", { afirma: [resultados(p)[0].operacion_id] })));
  await atenderTurno(agente({ herramientas: [contada] }), { q, modelo: m }, { conversacionId: c, texto: "x" });
  af(ejecuciones === 1, "⭐ idempotencia: una sola ejecución", ejecuciones);
  af(m.pedidos.length === 3, "el segundo llamado recibe la evidencia de la primera");
}

console.log("── Los hechos: lo dicho, lo corregido, y no pedir lo que ya se sabe");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((_p, paso) => {
    if (paso === 0) return [llamar("anotar_dato", { dato: "nombre", valor: "Ana" }), llamar("anotar_dato", { dato: "nombre", valor: "Anabel" })];
    if (paso === 1) return responder("¿Cómo te llamás?", { pide: ["nombre"] });
    return responder("Gracias Anabel, ¿me pasás tu email?", { pide: ["email"] });
  });
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "soy Ana, perdón, Anabel" });
  const h = await hechosVigentes(q, c);
  af(h.nombre?.valor === "Anabel" && h.nombre?.origen === "dicho", "queda el valor corregido, como 'dicho'", h.nombre);
  const [hist] = await q(`SELECT count(*)::int AS n FROM ag_hechos WHERE conversacion_id = $1 AND NOT vigente`, [c]);
  af(hist!.n === 1, "el valor viejo queda como historia", hist);
  af(r.detalle.verificacion[0]!.motivos.some((x) => x.includes("ya lo tenemos")), "⭐ pedir el nombre que ya está se ataja", r.detalle.verificacion[0]);
  af(r.fuente === "reescrita" && r.respuesta.includes("email"), "y sale la reescrita", r.respuesta);
}

console.log("── El ciclo tiene tope: el modelo que no para de pedir herramientas");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((p, _paso) => (p.forzar ? responder("Te cuento lo que encontré.") : llamar("consultar_eco", { x: "otra vez" })));
  const r = await atenderTurno(agente({ maxPasos: 3 }), { q, modelo: m }, { conversacionId: c, texto: "x" });
  af(r.detalle.pasos === 4, "3 pasos con herramientas + el cierre forzado", r.detalle.pasos);
  af(r.fuente === "modelo" && m.pedidos[3]!.forzar === "responder", "al llegar al tope se obliga a responder");
}

console.log("── Con el modelo caído: falla técnica honesta, una vez, sin pedir que escriba de nuevo");
{
  const c = await abrirConversacion(q, "whatsapp", "falla-motor");
  const caida = await atenderTurno(agente(), { q, modelo: modeloCaido() }, { conversacionId: c, texto: "x" });
  af(caida.fuente === "falla" && /reintentando/.test(caida.respuesta) && !/escrib|de nuevo|otra forma/i.test(caida.respuesta),
    "⭐ el aviso es honesto y no le pide a la persona que reescriba", caida.respuesta);
  af(/503/.test(caida.detalle.error ?? ""), "el error queda en el detalle");
  const otra = await atenderTurno(agente(), { q, modelo: modeloCaido() }, { conversacionId: c, texto: "¿hola?" });
  af(otra.fuente === "falla" && otra.respuesta === "", "⭐ el reintento que vuelve a fallar no le manda otro aviso (uno cada 10 min)", otra.respuesta);
  const [m] = await q(`SELECT count(*)::int AS n FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente'`, [c]);
  af(m!.n === 1, "y no queda un mensaje vacío guardado como si hubiera salido", m);
  // En la sala (o la web) nadie reintenta: el aviso no promete un reintento, y sale cada vez.
  const sala = await abrirConversacion(q, "sala", "falla-sala", { esPrueba: true });
  const s1 = await atenderTurno(agente(), { q, modelo: modeloCaido() }, { conversacionId: sala, texto: "x" });
  const s2 = await atenderTurno(agente(), { q, modelo: modeloCaido() }, { conversacionId: sala, texto: "y" });
  af(!/reintent/.test(s1.respuesta) && s1.respuesta.length > 0 && s2.respuesta === s1.respuesta, "⭐ en la sala, sin promesa de reintento (nadie reintenta)", [s1.respuesta, s2.respuesta]);
}

console.log("── El respaldo: el primero ofrece una persona y no deriva; el segundo seguido, sí");
{
  // Un modelo que siempre afirma una operación que no existe: la verificación lo frena dos veces.
  const mentiroso = () => modeloSimulado(() => responder("Listo, quedó.", { afirma: [999999] }));
  const avisos: string[] = [];
  const derivar = async (d: { motivo: string }) => { avisos.push(d.motivo); return { ok: true, evidencia: { aviso: "A-" + avisos.length } }; };
  const c = await nuevaCharla();
  const r1 = await atenderTurno(agente(), { q, modelo: mentiroso(), derivar }, { conversacionId: c, texto: "x" });
  af(r1.fuente === "respaldo" && r1.respuesta === "Perdón, no pude responder ahora." && avisos.length === 0,
    "⭐ el primer respaldo no deriva (puede ser un freno de más) y no promete nada", { r: r1.respuesta, avisos });
  const r2 = await atenderTurno(agente(), { q, modelo: mentiroso(), derivar }, { conversacionId: c, texto: "y" });
  af(r2.respuesta === "Le pasé tu mensaje al equipo." && avisos.length === 1, "⭐ el segundo seguido deriva, y 'le pasé tu mensaje' sale con el aviso hecho", r2.respuesta);

  const c3 = await nuevaCharla();
  const falla = async () => ({ ok: false, error: "slack caído" });
  await atenderTurno(agente(), { q, modelo: mentiroso(), derivar: falla }, { conversacionId: c3, texto: "x" });
  const r3 = await atenderTurno(agente(), { q, modelo: mentiroso(), derivar: falla }, { conversacionId: c3, texto: "y" });
  af(r3.respuesta === "Perdón, no pude responder ahora.", "⭐ si la derivación falla, el respaldo NO dice que avisó", r3.respuesta);
}

console.log("── responder junto con otras herramientas se ignora: el texto se escribió sin ver los resultados");
{
  const c = await nuevaCharla();
  const m = modeloSimulado((p, paso) => (paso === 0 ? [llamar("consultar_eco", { x: "a" }), responder("Ya está")] : responder("Ahora sí: " + resultados(p)[0].datos.eco)));
  const r = await atenderTurno(agente(), { q, modelo: m }, { conversacionId: c, texto: "x" });
  af(r.respuesta === "Ahora sí: a", "sale la respuesta escrita después de ver el resultado", r.respuesta);
}

console.log("── El candado de la conversación");
{
  const c = await nuevaCharla();
  const orden: string[] = [];
  const dormir = async () => { orden.push("espera"); await new Promise((r) => setTimeout(r, 5)); };
  const uno = conLaConversacion(q, c, async () => { orden.push("uno-entra"); await new Promise((r) => setTimeout(r, 30)); orden.push("uno-sale"); return 1; }, { dormir });
  await new Promise((r) => setTimeout(r, 5));
  const dos = conLaConversacion(q, c, async () => { orden.push("dos-entra"); return 2; }, { dormir });
  await Promise.all([uno, dos]);
  af(orden.indexOf("dos-entra") > orden.indexOf("uno-sale"), "⭐ el segundo turno espera al primero", orden.join(">"));
}

await b.cerrar();
fin("estandar-motor");
