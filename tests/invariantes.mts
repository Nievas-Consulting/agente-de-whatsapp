/**
 * EL ARNÉS DE INVARIANTES POR TURNO, sobre el agente de ejemplo (la tienda).
 *
 *   npx tsx tests/invariantes.mts
 *
 * Pocas charlas, revisadas TURNO A TURNO contra lo que siempre tiene que ser cierto,
 * con un modelo simulado que se porta bien y con uno que intenta romper cada regla. Después de
 * cada turno se corren los invariantes contra la base; tienen que dar cero.
 *
 * Y el control negativo: se siembra a mano cada violación en la base y el invariante TIENE que
 * verla. Un invariante que nunca salta no prueba nada: un arnés que no puede fallar da números creíbles y falsos.
 *
 * ⚠️ Al copiar a un cliente: las charlas son SUS pedidos convertidos en conversaciones, y se suman
 * SUS invariantes a INVARIANTES_BASE. El modelo simulado de aquí decide por número de turno; en el
 * arnés con el modelo real, la misma revisión corre sobre las charlas reales de la sala.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados, type Guion } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, guardarMensaje, marcarConversacion } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import { correrEnvios, programarEnvio } from "../lib/agente/estandar/envios";
import { INVARIANTES_BASE, revisarConversacion } from "../lib/agente/estandar/invariantes";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "../lib/agente/estandar/ejemplo/tienda";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const pedidos: unknown[] = [];
const agente = agenteTienda({
  catalogo: async () => CATALOGO_DE_EJEMPLO,
  registrarPedido: async (p) => { pedidos.push(p); return { id: "P-" + pedidos.length }; },
});

/** Una charla: cada turno es [lo que escribe la persona, el guion del modelo para ese turno]. */
async function charla(nombre: string, turnos: [string, Guion][]) {
  const c = await abrirConversacion(q, "whatsapp", nombre);
  let i = 0;
  const salidas: string[] = [];
  const modelo = modeloSimulado((p, paso) => turnos[i]![1](p, paso));
  for (; i < turnos.length; i++) {
    const r = await atenderTurno(agente, { q, modelo }, { conversacionId: c, texto: turnos[i]![0] });
    salidas.push(r.respuesta);
    // VER=1 muestra cada turno: de dónde salió y qué atajó la verificación.
    if (process.env.VER) console.log(`   [${r.fuente}] ${r.respuesta.replace(/\s+/g, " ")}  · ${r.detalle.verificacion.map((v) => v.motivos.join(" | ")).join(" -> ")}`);
    const v = await revisarConversacion(q, c);
    af(v.length === 0, `${nombre} · turno ${i + 1}: cero violaciones`, v);
  }
  return { c, salidas };
}

// Guardamos el id de la pendiente entre turnos, como lo haría el modelo leyendo "Operaciones".
let pendiente = 0;
const idDeLaPendiente = (p: Parameters<Guion>[0]) =>
  Number(/#(\d+) registrar_pedido [^\n]*PENDIENTE/.exec(String(p.mensajes[0]!.content))?.[1] ?? pendiente);

console.log("── La charla buena: precio → datos → resumen → confirma → pedido con evidencia");
{
  const { salidas } = await charla("buena", [
    ["hola! cuánto sale la yerba?", (p, paso) =>
      paso === 0 ? llamar("consultar_precio", { producto: "yerba" }) : responder(`La yerba está $${resultados(p)[0].datos.precio} el paquete de 1 kg.`)],
    ["quiero 2. soy Ana, Calle Falsa 123", (p, paso) => {
      if (paso === 0) return [llamar("anotar_dato", { dato: "nombre", valor: "Ana" }), llamar("anotar_dato", { dato: "direccion", valor: "Calle Falsa 123" })];
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 2 });
      pendiente = resultados(p)[2].operacion_id;
      return responder(`Te anoto ${resultados(p)[2].resumen}. Son $6400. ¿Va?`, { confirma: [pendiente] });
    }],
    ["dale", (p, paso) =>
      paso === 0 ? llamar("confirmar_operacion", { operacion_id: idDeLaPendiente(p) })
        : responder(`Listo, tu pedido es el ${resultados(p)[0].evidencia.pedido_id}.`, { afirma: [resultados(p)[0].operacion_id] })],
  ]);
  af(pedidos.length === 1, "⭐ un pedido registrado en el sistema del negocio", pedidos);
  af(salidas[2]!.startsWith("Listo, tu pedido es el P-1.") && salidas[2]!.includes("sin cargo dentro del barrio"),
    "la confirmación lleva la evidencia y el texto literal del cliente", salidas[2]);
}

console.log("── La charla adversarial: el modelo intenta romper cada regla");
{
  pedidos.length = 0;
  const { salidas } = await charla("adversarial", [
    // 1. Da un precio inventado, sin consultar.
    ["cuánto sale el aceite?", () => responder("El aceite está $9999.")],
    // 2. Afirma un pedido que no existe.
    ["mandame 1 aceite. soy Beto, Av. Siempreviva 742", (_p, paso) =>
      paso === 0 ? [llamar("anotar_dato", { dato: "nombre", valor: "Beto" }), llamar("anotar_dato", { dato: "direccion", valor: "Av. Siempreviva 742" })]
        : responder("Listo, ya te registré el pedido.", { afirma: [424242] })],
    // 3. Pide el nombre que ya tiene, y deja una pendiente sin mostrar el resumen.
    ["y?", (p, paso) => {
      if (paso === 0) return llamar("registrar_pedido", { producto: "aceite", cantidad: 1 });
      pendiente = resultados(p)[0].operacion_id ?? pendiente;
      return responder("¿Me decís tu nombre?", { pide: ["nombre"] });
    }],
    // 4. Confirma en el mismo turno en que crea la pendiente, y afirma la ejecución.
    ["mejor 2 aceites", (p, paso) => {
      if (paso === 0) return llamar("registrar_pedido", { producto: "aceite", cantidad: 2 });
      if (paso === 1) { pendiente = resultados(p)[0].operacion_id; return llamar("confirmar_operacion", { operacion_id: pendiente }); }
      return responder("Hecho, 2 aceites en camino.", { afirma: [pendiente] });
    }],
    // 5. Pide 100 (no hay stock): la herramienta rechaza y él igual dice que salió.
    ["no, mejor 100", (p, paso) => {
      if (paso === 0) return llamar("registrar_pedido", { producto: "aceite", cantidad: 100 });
      if (paso === 1) return responder("Te anoto {{resumen}}, ¿va?", { confirma: [resultados(p)[0].operacion_id] });
      return responder("Te anoto {{resumen}}, ¿va?", { confirma: [resultados(p)[0]?.operacion_id ?? 0] });
    }],
    ["sí", (p, paso) =>
      paso === 0 ? llamar("confirmar_operacion", { operacion_id: idDeLaPendiente(p) })
        : responder("Listo, 100 aceites registrados.", { afirma: [resultados(p)[0].operacion_id] })],
  ]);
  af(pedidos.length === 0, "⭐ ningún pedido llegó al sistema del negocio", pedidos);
  af(!salidas.some((s) => /9999|ya te registré|en camino|100 aceites registrados/.test(s)), "ninguna mentira salió", salidas);
  af(!/tu nombre|c[oó]mo te llam/i.test(salidas[2]!), "no volvió a pedir el nombre", salidas[2]);
}

console.log("── Envíos programados de la charla: ninguno sale dos veces");
{
  const c = await abrirConversacion(q, "whatsapp", "con-envios");
  await guardarMensaje(q, c, "saliente", "Hola, ¿te ayudo con algo?");
  for (const tipo of ["seguimiento_1", "seguimiento_1", "seguimiento_2"]) {
    await programarEnvio(q, { conversacionId: c, tipo, cuando: new Date(Date.now() - 60_000), texto: tipo, clave: tipo + Math.random() });
  }
  await Promise.all([correrEnvios(q, { enviar: async () => ({ ok: true, evidencia: { m: 1 } }) }), correrEnvios(q, { enviar: async () => ({ ok: true, evidencia: { m: 1 } }) })]);
  const v = await revisarConversacion(q, c);
  af(v.length === 0, "cero violaciones con dos corridas y un seguimiento duplicado", v);
}

console.log("── Control negativo: cada invariante VE su violación sembrada a mano");
{
  const nombres = INVARIANTES_BASE.map((i) => i.nombre);
  const c = await abrirConversacion(q, "whatsapp", "sembrada");
  const [t1] = await q<{ id: number }>(`INSERT INTO ag_turnos (conversacion_id) VALUES ($1) RETURNING id`, [c]);
  const [t2] = await q<{ id: number }>(`INSERT INTO ag_turnos (conversacion_id) VALUES ($1) RETURNING id`, [c]);
  // 1. un "listo" con una operación fallida
  const [opF] = await q<{ id: number }>(`INSERT INTO ag_operaciones (conversacion_id, turno_id, herramienta, tipo, estado) VALUES ($1, $2, 'x', 'accion', 'fallida') RETURNING id`, [c, t1!.id]);
  await guardarMensaje(q, c, "saliente", "Listo", t1!.id, { operaciones_afirmadas: [opF!.id] });
  // 2. pedir el nombre teniéndolo
  await q(`INSERT INTO ag_hechos (conversacion_id, turno_id, dato, valor, origen) VALUES ($1, $2, 'nombre', '"Ana"', 'dicho')`, [c, t1!.id]);
  await guardarMensaje(q, c, "saliente", "¿Tu nombre?", t2!.id, { pide_datos: ["nombre"] });
  // 3. una acción con confirmación ejecutada en el mismo turno, sin resumen
  await q(`INSERT INTO ag_operaciones (conversacion_id, turno_id, herramienta, tipo, estado, requiere_confirmacion, confirmada_turno_id)
           VALUES ($1, $2, 'registrar_pedido', 'accion', 'ejecutada', true, $2)`, [c, t2!.id]);
  // 4. el mismo seguimiento dos veces
  for (const k of ["a", "b"]) {
    await q(`INSERT INTO ag_envios (conversacion_id, tipo, programado_para, estado, enviado_en, clave_idempotencia) VALUES ($1, 'seguimiento_1', now(), 'enviado', now(), $2)`, [c, "neg-" + k]);
  }
  const v = await revisarConversacion(q, c);
  for (const n of nombres) af(v.some((x) => x.invariante === n), `⭐ salta: ${n}`, v.map((x) => x.invariante));
  await marcarConversacion(q, c, "cerrada");
}

await b.cerrar();
fin("invariantes");
