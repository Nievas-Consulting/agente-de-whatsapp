/**
 * La confirmación antes de ejecutar, de punta a punta con el motor.
 *
 *   npx tsx tests/estandar-confirmacion.mts
 *
 * La regla: el primer llamado deja la operación PENDIENTE y devuelve el resumen; recién se
 * ejecuta cuando la persona confirma en un turno POSTERIOR. Qué cuenta como "sí" lo entiende el
 * modelo (aquí, el simulado); que el resumen se haya mostrado ANTES es un hecho y lo verifica el
 * código. Ninguna lista de palabras.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, marcarEntrega, operacionesDe } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import type { DefinicionAgente, Herramienta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

let ejecutadas = 0;
const reservar: Herramienta = {
  nombre: "reservar_turno", descripcion: "reserva un turno", tipo: "accion", requiereConfirmacion: true,
  parametros: { type: "object", properties: { dia: { type: "string" } }, required: ["dia"], additionalProperties: false },
  resumen: (a) => `turno el ${a.dia}`,
  ejecutar: async (a) => { ejecutadas++; return { ok: true, datos: { dia: a.dia }, evidencia: { turno_id: "T-" + ejecutadas } }; },
};
const agente: DefinicionAgente = {
  nombre: "prueba", prompt: "x", herramientas: [reservar], datos: {}, textos: { respaldo: "Perdón, no pude." },
};
let n = 0;
const charla = () => abrirConversacion(q, "prueba", "conf" + ++n);
const turno = (c: number, texto: string, m: ReturnType<typeof modeloSimulado>) => atenderTurno(agente, { q, modelo: m }, { conversacionId: c, texto });

console.log("── El camino feliz: pendiente → resumen → la persona confirma → se ejecuta");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (paso === 0 && !id) return llamar("reservar_turno", { dia: "martes" });
    if (paso === 1 && resultados(p)[0]?.estado === "pendiente") {
      id = resultados(p)[0].operacion_id;
      return responder("Te reservo un turno: {{resumen}}, ¿va?", { confirma: [id] });
    }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("Listo, quedó el martes.", { afirma: [resultados(p)[0].operacion_id] });
  });
  const t1 = await turno(c, "quiero turno el martes", m);
  af(ejecutadas === 0, "⭐ el primer llamado NO ejecuta", ejecutadas);
  af(t1.fuente === "modelo" && t1.detalle.llamadas[0]?.estado === "pendiente", "queda pendiente y sale el resumen", t1.detalle.llamadas);
  const t2 = await turno(c, "dale, de una", m);
  af(ejecutadas === 1, "en el turno siguiente, confirmado, se ejecuta", ejecutadas);
  af(t2.respuesta === "Listo, quedó el martes." && t2.fuente === "modelo", "y la confirmación sale con la evidencia", t2.respuesta);
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "ejecutada" && op!.confirmada_turno_id === t2.turnoId && op!.turno_id === t1.turnoId, "⭐ queda registrado quién la creó y qué turno la confirmó", op);
}

console.log("── Confirmar en el MISMO turno del resumen se rechaza");
{
  const c = await charla();
  ejecutadas = 0;
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("reservar_turno", { dia: "jueves" });
    if (paso === 1) return llamar("confirmar_operacion", { operacion_id: resultados(p)[0].operacion_id });
    return responder("Te reservo {{resumen}}, ¿confirmás?", { confirma: [resultados(p)[0].operacion_id] });
  });
  const t = await turno(c, "turno el jueves", m);
  af(ejecutadas === 0, "⭐ no se ejecuta sin que la persona haya visto el resumen", ejecutadas);
  af(t.detalle.llamadas[1]?.porque?.includes("todavía no vio"), "y el modelo recibe por qué", t.detalle.llamadas[1]);
}

console.log("── Ejecutar sin confirmación por ningún camino: llamar dos veces a la herramienta no la ejecuta");
{
  const c = await charla();
  ejecutadas = 0;
  const m = modeloSimulado((p, paso) => (paso < 2 ? llamar("reservar_turno", { dia: "viernes" }) : responder("{{resumen}}. ¿Confirmás?", { confirma: [resultados(p)[0].operacion_id] })));
  await turno(c, "viernes", m);
  await turno(c, "viernes te dije", m);
  af(ejecutadas === 0, "repetir el pedido deja la MISMA pendiente, no ejecuta", ejecutadas);
  const ops = await operacionesDe(q, c);
  af(ops.length === 1 && ops[0]!.estado === "pendiente", "una sola operación pendiente (idempotencia)", ops.map((o) => o.estado));
}

console.log("── La persona cambia de idea: la pendiente vieja queda reemplazada");
{
  const c = await charla();
  ejecutadas = 0;
  const m = modeloSimulado((p, paso) => {
    const persona = String([...p.mensajes].reverse().find((x) => x.role === "user")!.content);
    if (paso === 0) return llamar("reservar_turno", { dia: persona.includes("lunes") ? "lunes" : "martes" });
    return responder("{{resumen}}. ¿Confirmás?", { confirma: [resultados(p)[0].operacion_id] });
  });
  await turno(c, "el martes", m);
  await turno(c, "mejor el lunes", m);
  const ops = await operacionesDe(q, c);
  af(ops[0]!.estado === "reemplazada" && ops[1]!.estado === "pendiente" && ops[1]!.datos.dia === "lunes", "⭐ queda viva solo la última", ops.map((o) => [o.datos.dia, o.estado]));
}

console.log("── La persona dice que no: cancelar");
{
  const c = await charla();
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id && paso === 0) return llamar("reservar_turno", { dia: "martes" });
    if (!id) { id = resultados(p)[0].operacion_id; return responder("{{resumen}}. ¿Confirmás?", { confirma: [id] }); }
    if (paso === 0) return llamar("cancelar_operacion", { operacion_id: id });
    return responder("Dale, no lo reservo.");
  });
  await turno(c, "el martes", m);
  await turno(c, "no, dejá", m);
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "cancelada", "queda cancelada", op!.estado);
}

console.log("── Una pendiente vieja se vence: un 'sí' de mañana no confirma el resumen de hoy");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id && paso === 0) return llamar("reservar_turno", { dia: "martes" });
    if (!id) { id = resultados(p)[0].operacion_id; return responder("{{resumen}}. ¿Confirmás?", { confirma: [id] }); }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("Se venció, ¿lo armo de nuevo?");
  });
  await turno(c, "el martes", m);
  await q(`UPDATE ag_operaciones SET creada_en = now() - interval '2 hours' WHERE id = $1`, [id]);
  const t = await turno(c, "sí", m);
  af(ejecutadas === 0 && t.detalle.llamadas[0]?.ok === false, "⭐ no se ejecuta", t.detalle.llamadas[0]);
  const [op] = await operacionesDe(q, c);
  af(op!.estado === "vencida", "queda vencida", op!.estado);
}

console.log("── Si el turno cae al respaldo con UNA pendiente, el respaldo le muestra el resumen del código");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  // Turno 1: crea la pendiente pero la respuesta no la muestra (dos veces) → respaldo con el resumen.
  const m = modeloSimulado((p, paso) => {
    if (!id && paso === 0) return llamar("reservar_turno", { dia: "domingo" });
    if (!id) return responder("Dale.");
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("Listo, reservado.", { afirma: [id] });
  });
  const t1 = await turno(c, "domingo", m);
  id = (await operacionesDe(q, c))[0]!.id;
  af(t1.fuente === "respaldo" && t1.respuesta === "turno el domingo. ¿Lo confirmás?", "⭐ el respaldo no pide reescribir: repite el resumen y pregunta", t1.respuesta);
  const t2 = await turno(c, "sí", m);
  af(ejecutadas === 1 && t2.fuente === "modelo", "y el 'sí' a ESE resumen lo ejecuta", { ejecutadas, t: t2.respuesta });
}

console.log("── Un resumen que el canal NO entregó no cuenta como visto (un estado escrito antes no prueba la acción)");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  const m = modeloSimulado((p, paso) => {
    if (!id && paso === 0) return llamar("reservar_turno", { dia: "lunes" });
    if (!id) { id = resultados(p)[0].operacion_id; return responder("Te reservo {{resumen}}, ¿va?", { confirma: [id] }); }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("{{resumen}}. ¿Lo confirmás?", { confirma: [id] });
  });
  const t1 = await turno(c, "el lunes", m);
  await marcarEntrega(q, t1.turnoId, { ok: false, detalle: "ManyChat 400 Validation error" });
  const t2 = await turno(c, "sí", m);
  af(ejecutadas === 0 && t2.detalle.llamadas[0]?.porque?.includes("todavía no vio"), "⭐ el 'sí' no ejecuta lo que la persona nunca recibió", t2.detalle.llamadas[0]);
}

console.log("── El 'sí' es a lo ÚLTIMO que vio: un resumen viejo, tapado por otro mensaje, no se confirma");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  let turnoN = 0;
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) turnoN++;
    if (turnoN === 1) {
      if (paso === 0) return llamar("reservar_turno", { dia: "martes" });
      id = resultados(p)[0].operacion_id;
      return responder("Te reservo {{resumen}}, ¿va?", { confirma: [id] });
    }
    if (turnoN === 2) return responder("Atendemos de 9 a 18.");
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder("{{resumen}}. ¿Lo confirmás?", { confirma: [id] });
  });
  await turno(c, "el martes", m);
  await turno(c, "¿hasta qué hora atienden?", m);
  const t3 = await turno(c, "sí", m);
  af(ejecutadas === 0 && t3.detalle.llamadas[0]?.porque?.includes("todavía no vio"), "⭐ el sí a otra cosa no ejecuta el resumen de dos mensajes atrás", t3.detalle.llamadas[0]);
  af(t3.respuesta === "turno el martes. ¿Lo confirmás?", "y se le vuelve a mostrar", t3.respuesta);
}

console.log("── Dos confirmaciones a la vez (reintento del canal): una sola ejecución");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  const m1 = modeloSimulado((p, paso) => (paso === 0 ? llamar("reservar_turno", { dia: "sábado" }) : (id = resultados(p)[0].operacion_id, responder("{{resumen}}. ¿Va?", { confirma: [id] }))));
  await turno(c, "sábado", m1);
  const mc = () => modeloSimulado((p, paso) => (paso === 0 ? llamar("confirmar_operacion", { operacion_id: id }) : responder("Listo", { afirma: [id] })));
  // Sin el candado de la conversación a propósito: es la última línea, la atómica de la base.
  await Promise.all([turno(c, "sí", mc()), turno(c, "sí", mc())]);
  af(ejecutadas === 1, "⭐ tomarOperacion es atómico", ejecutadas);
}

console.log("── El resumen sale TAL CUAL: el modelo no le cambia un dato (luz cálida por fría)");
{
  const c = await charla();
  ejecutadas = 0;
  let id = 0;
  // El código armó "turno el martes"; el modelo le escribe a la persona "el miércoles".
  const m = modeloSimulado((p, paso) => {
    if (!id && paso === 0) return llamar("reservar_turno", { dia: "martes" });
    if (!id && paso === 1) return responder("Te reservo el turno el miércoles, ¿va?", { confirma: [resultados(p)[0].operacion_id] });
    if (!id) { id = resultados(p)[0]?.operacion_id ?? (resultados(p).find((r) => r.operacion_id)?.operacion_id); return responder("Te reservo {{resumen}}, ¿va?", { confirma: [id] }); }
    return responder("ok");
  });
  const r = await turno(c, "el martes", m);
  const v = r.detalle.verificacion;
  af(v[0]?.ok === false && v[0].motivos.some((x) => x.includes("TAL CUAL") && x.includes("turno el martes")), "⭐ un resumen reescrito no sale, y el motivo nombra el resumen exacto", v[0]);
  af(r.fuente === "reescrita" && r.respuesta === "Te reservo turno el martes, ¿va?", "⭐ con {{resumen}} el código pega el suyo y sale", r.respuesta);
  const sinLiteral = await atenderTurno({ ...agente, resumenLiteral: false }, {
    q, modelo: modeloSimulado((p, paso) => (paso === 0 ? llamar("reservar_turno", { dia: "jueves" }) : responder("¿Va el jueves?", { confirma: [resultados(p)[0].operacion_id] }))),
  }, { conversacionId: await charla(), texto: "jueves" });
  af(sinLiteral.fuente === "modelo", "la variante resumenLiteral:false deja la prosa (con un control propio del cliente)", sinLiteral.detalle.verificacion);
}

await b.cerrar();
fin("estandar-confirmacion");
