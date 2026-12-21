/**
 * Envíos programados: nunca dos veces, nunca a quien ya no es nuestro.
 *
 *   npx tsx tests/estandar-envios.mts
 *   TEST_DATABASE_URL=postgres://… npx tsx tests/estandar-envios.mts   # con conexiones reales en paralelo
 *
 * ⭐ La lección: con 2 o 3 conversaciones el doble envío NUNCA aparece, porque
 * una corrida dura 3 segundos. Por eso aquí: 40 conversaciones, un envío lento, y corridas
 * SUPERPUESTAS. Y un control negativo: la versión ingenua (marcar al final) corre en el mismo
 * arnés y TIENE que dar duplicados. Si el control negativo no los da, el arnés no está midiendo
 * nada y el verde de arriba no vale.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { abrirConversacion, guardarMensaje, marcarConversacion } from "../lib/agente/estandar/estado";
import { cancelarEnvios, correrEnvios, programarEnvio, reservarEnvios, type Envio } from "../lib/agente/estandar/envios";
import type { Consulta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;
console.log(b.real ? "(Postgres real, conexiones separadas)" : "(PGlite)");

const VOLUMEN = 40;
const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const hace = (min: number) => new Date(Date.now() - min * 60_000);

async function sembrar(prefijo: string, n = VOLUMEN) {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = await abrirConversacion(q, "whatsapp", `${prefijo}-${i}`);
    await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: hace(5), texto: "¿Pudiste verlo?" });
    ids.push(c);
  }
  return ids;
}

/** El canal falso: cuenta cuántas veces le llegó algo a cada conversación, y tarda. */
function canal() {
  const llegadas = new Map<number, number>();
  const enviar = async (e: Envio) => {
    await dormir(1 + Math.random() * 4);
    llegadas.set(e.conversacion_id, (llegadas.get(e.conversacion_id) ?? 0) + 1);
    return { ok: true, evidencia: { mensaje_id: "m-" + e.id } };
  };
  return { llegadas, enviar };
}

console.log(`── ${VOLUMEN} conversaciones, dos corridas superpuestas (la de las 9:00 y la de las 9:01)`);
{
  const convs = await sembrar("vol");
  const { llegadas, enviar } = canal();
  const q2 = await b.otra();
  // Tope 25: ninguna corrida se lleva todo de una, así las dos compiten por las mismas filas.
  const [a, c] = await Promise.all([
    correrEnvios(q, { enviar, tope: 25 }),
    (async () => { await dormir(3); return correrEnvios(q2, { enviar, tope: 25 }); })(),
  ]);
  const dobles = convs.filter((id) => (llegadas.get(id) ?? 0) > 1);
  const faltan = convs.filter((id) => !llegadas.get(id));
  af(dobles.length === 0, "⭐ ninguna conversación recibe dos veces", dobles.length + " dobles");
  af(faltan.length === 0, "y todas reciben la suya", faltan.length + " sin envío");
  af(a.reservados + c.reservados === VOLUMEN && a.reservados > 0 && c.reservados > 0,
    "⭐ las dos corridas trabajaron y entre las dos reservan exactamente el total", [a.reservados, c.reservados]);
  const [r] = await q(`SELECT count(*)::int AS n FROM ag_envios e JOIN ag_conversaciones c ON c.id = e.conversacion_id
                        WHERE c.contacto_ref LIKE 'vol-%' AND e.estado = 'enviado'`);
  af(r!.n === VOLUMEN, "en la base quedan todos 'enviado'", r);
  const [m] = await q(`SELECT count(*)::int AS n FROM ag_mensajes m JOIN ag_conversaciones c ON c.id = m.conversacion_id
                        WHERE c.contacto_ref LIKE 'vol-%' AND m.direccion = 'saliente'`);
  af(m!.n === VOLUMEN, "y un mensaje saliente por conversación", m);
}

console.log("── Tres corridas con tope chico, encadenadas como un cron cada minuto que se pisa");
{
  const convs = await sembrar("tope");
  const { llegadas, enviar } = canal();
  const corridas = [];
  for (let i = 0; i < 6; i++) {
    const qi = await b.otra();
    corridas.push((async () => { await dormir(i * 2); return correrEnvios(qi, { enviar, tope: 10 }); })());
  }
  await Promise.all(corridas);
  // Lo que quedó sin tomar sale en la corrida siguiente.
  while ((await correrEnvios(q, { enviar, tope: 10 })).reservados) { /* drenar */ }
  af(convs.every((id) => llegadas.get(id) === 1), "⭐ exactamente un envío por conversación", [...llegadas.values()].filter((v) => v !== 1).length + " distintos de 1");
}

console.log("── El tope es un tope, elija el plan que elija Postgres");
{
  const TOPE = 5;
  const soltar = () => q(`UPDATE ag_envios SET estado = 'programado', corrida = NULL, reservado_hasta = NULL, intentos = 0
                           WHERE conversacion_id IN (SELECT id FROM ag_conversaciones WHERE contacto_ref LIKE 'plan-%')`);
  await sembrar("plan");
  // El plan en el que Postgres vuelve a correr la subconsulta por cada fila. Con pocos datos casi nunca
  // lo elige solo, así que se fuerza: lo que se prueba es que la consulta lo aguante.
  const PLAN_MALO = ["enable_hashjoin=off", "enable_mergejoin=off", "enable_hashagg=off", "enable_sort=off", "enable_material=off"];
  const malo = await b.conAjustes(PLAN_MALO);

  // Control negativo: la forma vieja, `IN (SELECT … LIMIT n)`, en el mismo plan TIENE que pasarse.
  const vieja = await malo(`UPDATE ag_envios SET estado = 'enviando', corrida = 'plan-vieja', reservado_hasta = now() + interval '10 minutes'
                             WHERE id IN (SELECT id FROM ag_envios WHERE programado_para <= now() AND estado = 'programado'
                                           ORDER BY programado_para, id LIMIT $1 FOR UPDATE SKIP LOCKED)
                               AND estado = 'programado' RETURNING id`, [TOPE]);
  af(vieja.length > TOPE, "el arnés SÍ ve la reserva que se pasa del tope", vieja.length);
  await soltar();

  const tomo = await reservarEnvios(malo, "plan-una", TOPE, 10);
  af(tomo.length === TOPE, `⭐ pidiendo ${TOPE} toma ${TOPE}, también en el plan malo`, tomo.length);
  await soltar();

  // Ocho corridas a la vez (con TEST_DATABASE_URL, en paralelo real), mitad en el plan malo.
  const conexiones = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? b.otra() : b.conAjustes(PLAN_MALO))));
  const tandas = await Promise.all(conexiones.map((qi, i) => reservarEnvios(qi, "plan-" + i, TOPE, 10)));
  const ids = tandas.flat().map((e) => e.id);
  af(tandas.every((t) => t.length <= TOPE), "⭐ con ocho corridas a la vez, ninguna se pasa", tandas.map((t) => t.length));
  af(ids.length > 0 && new Set(ids).size === ids.length, "y ninguna fila la toman dos", ids.length);
  await q(`UPDATE ag_envios SET estado = 'cancelado' WHERE conversacion_id IN (SELECT id FROM ag_conversaciones WHERE contacto_ref LIKE 'plan-%')`);
}

console.log("── Control negativo: la versión ingenua (tomar, mandar, marcar AL FINAL) en el mismo arnés");
{
  const convs = await sembrar("ingenua");
  const { llegadas, enviar } = canal();
  // Lo que hace un programador ingenuo (marcar al final).
  const ingenua = async (qx: Consulta) => {
    const tanda = await qx<Envio>(`SELECT e.* FROM ag_envios e JOIN ag_conversaciones c ON c.id = e.conversacion_id
                                    WHERE c.contacto_ref LIKE 'ingenua-%' AND e.estado = 'programado' ORDER BY e.id`);
    for (const e of tanda) await enviar(e);
    if (tanda.length) await qx(`UPDATE ag_envios SET estado = 'enviado' WHERE id = ANY($1::int[])`, [tanda.map((e) => e.id)]);
  };
  const q2 = await b.otra();
  await Promise.all([ingenua(q), (async () => { await dormir(3); await ingenua(q2); })()]);
  const dobles = convs.filter((id) => (llegadas.get(id) ?? 0) > 1).length;
  af(dobles > 0, "⭐ el arnés SÍ ve el doble envío cuando existe", dobles + " dobles");
  console.log(`  → la versión ingenua mandó dos veces a ${dobles} de ${VOLUMEN}`);
}

console.log("── Releer antes de mandar: perdida, contestó, en manos de una persona, CRM");
{
  const [perdida, contesto, humano, crm, ok] = await sembrar("releer", 5);
  await marcarConversacion(q, perdida!, "perdida");
  await guardarMensaje(q, contesto!, "entrante", "ya está, gracias");
  await marcarConversacion(q, humano!, "humano");
  const { llegadas, enviar } = canal();
  const r = await correrEnvios(q, {
    enviar,
    releer: async (tanda) => new Map(tanda.filter((e) => e.conversacion_id === crm).map((e) => [e.id, "en el CRM ya es de un vendedor"])),
  });
  af(!llegadas.get(perdida!), "⭐ a la perdida no se le manda");
  af(!llegadas.get(contesto!), "⭐ a la que escribió después de programado, tampoco");
  af(!llegadas.get(humano!), "a la que tiene una persona, tampoco");
  af(!llegadas.get(crm!), "lo que el CRM dice que ya no es nuestro, tampoco");
  af(llegadas.get(ok!) === 1, "la que sigue activa recibe");
  af(r.omitidos.length === 4 && r.omitidos.every((o) => o.motivo), "los omitidos quedan con su motivo", r.omitidos);
}

console.log("── Un recordatorio que sale aunque la persona haya escrito");
{
  const c = await abrirConversacion(q, "whatsapp", "recordatorio");
  await programarEnvio(q, { conversacionId: c, tipo: "recordatorio", cuando: hace(1), texto: "Mañana te esperamos", datos: { si_contesta: "mandar" } });
  await guardarMensaje(q, c, "entrante", "genial");
  const { llegadas, enviar } = canal();
  await correrEnvios(q, { enviar });
  af(llegadas.get(c) === 1, "si_contesta = mandar lo deja salir");
}

console.log("── Dos filas del mismo tipo para la misma conversación (un bug al programar), dos corridas");
{
  const c = await abrirConversacion(q, "whatsapp", "duplicada");
  await programarEnvio(q, { conversacionId: c, tipo: "apertura", cuando: hace(3), texto: "Hola", clave: "dup-a" });
  await programarEnvio(q, { conversacionId: c, tipo: "apertura", cuando: hace(2), texto: "Hola", clave: "dup-b" });
  const { llegadas, enviar } = canal();
  const q2 = await b.otra();
  await Promise.all([correrEnvios(q, { enviar, tope: 1 }), correrEnvios(q2, { enviar, tope: 1 })]);
  await correrEnvios(q, { enviar });
  af(llegadas.get(c) === 1, "⭐ la ventana por tipo frena la segunda, aunque esté en vuelo en otra corrida", llegadas.get(c));
  const again = await programarEnvio(q, { conversacionId: c, tipo: "apertura", cuando: hace(3), texto: "Hola", clave: "dup-a" });
  af(again.yaExistia, "programar la misma clave dos veces no crea otra fila");
}

console.log("── La reserva vence si el proceso se cae, y no se duplica al retomarla");
{
  const c = await abrirConversacion(q, "whatsapp", "caida");
  const { id } = await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_2", cuando: hace(1), texto: "¿Seguimos?" });
  // Una corrida reservó y murió antes de mandar.
  await q(`UPDATE ag_envios SET estado = 'enviando', corrida = 'muerta', intentos = 1, reservado_hasta = now() + interval '10 minutes' WHERE id = $1`, [id]);
  const { llegadas, enviar } = canal();
  const r1 = await correrEnvios(q, { enviar });
  af(r1.reservados === 0, "mientras la reserva está viva, nadie la toma");
  await q(`UPDATE ag_envios SET reservado_hasta = now() - interval '1 minute' WHERE id = $1`, [id]);
  await correrEnvios(q, { enviar });
  await correrEnvios(q, { enviar });
  af(llegadas.get(c) === 1, "vencida, la toma otra corrida y sale una vez", llegadas.get(c));
}

console.log("── Una tanda más lenta que su reserva: lo que venció lo retoma otra corrida y la primera lo saltea");
{
  const convs = await sembrar("lenta", 6);
  const llegadas = new Map<number, number>();
  const contar = (e: Envio) => llegadas.set(e.conversacion_id, (llegadas.get(e.conversacion_id) ?? 0) + 1);
  // Reserva de ~300 ms (0,005 min); A tarda 100 ms por envío: a partir del cuarto, su reserva ya venció.
  const lento = async (e: Envio) => { await dormir(100); contar(e); return { ok: true, evidencia: { m: e.id } }; };
  const q2 = await b.otra();
  const a = correrEnvios(q, { enviar: lento, reservaMin: 0.005 });
  await dormir(350);
  const c = await correrEnvios(q2, { enviar: async (e) => { contar(e); return { ok: true, evidencia: { m: e.id } }; }, reservaMin: 0.005 });
  const ra = await a;
  af(convs.every((id) => llegadas.get(id) === 1), "⭐ exactamente un envío por conversación", [...llegadas.values()]);
  af(c.reservados > 0 && ra.enviados.length + c.enviados.length === 6, "B retomó lo vencido y entre las dos mandaron las 6", [ra.enviados.length, c.enviados.length]);
}

console.log("── Un envío que se cuelga: queda 'revisar si salió', nadie lo reintenta (hallazgo del verificador)");
{
  const [conv] = await sembrar("colgado", 1);
  let llegadas = 0;
  const colgado = async () => { await dormir(600); llegadas++; return { ok: true, evidencia: { m: 1 } }; };
  const q2 = await b.otra();
  const a = correrEnvios(q, { enviar: colgado, reservaMin: 0.005 }); // timeout = mitad de la reserva
  await dormir(400);
  const c = await correrEnvios(q2, { enviar: async () => { llegadas++; return { ok: true, evidencia: { m: 2 } }; }, reservaMin: 0.005 });
  await a;
  await dormir(400); // lo que quedó en el aire "llega" igual
  af(llegadas === 1 && c.reservados === 0, "⭐ sale una sola vez aunque el canal haya tardado más que la reserva", { llegadas, b: c.reservados });
  const [f] = await q(`SELECT estado, motivo FROM ag_envios WHERE conversacion_id = $1`, [conv]);
  af(f!.estado === "fallido" && /revisar si salió/.test(f!.motivo), "queda fallido con el aviso para una persona", f);
}

console.log("── El canal que rechaza: falla ruidosa, no 'success'");
{
  const c = await abrirConversacion(q, "whatsapp", "sin-saldo");
  await programarEnvio(q, { conversacionId: c, tipo: "apertura", cuando: hace(1), texto: "Hola" });
  const r = await correrEnvios(q, { enviar: async () => ({ ok: false, error: "400 Validation error (¿saldo de ManyChat?)" }) });
  const [e] = await q(`SELECT estado, motivo FROM ag_envios WHERE conversacion_id = $1`, [c]);
  af(r.fallidos.length === 1 && e!.estado === "fallido" && /saldo/.test(e!.motivo), "⭐ queda 'fallido' con el error a la vista", e);
}

console.log("── Cancelar lo programado");
{
  const c = await abrirConversacion(q, "whatsapp", "baja");
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: hace(1) });
  await cancelarEnvios(q, c, "pidió que no le escriban más");
  const { llegadas, enviar } = canal();
  await correrEnvios(q, { enviar });
  af(!llegadas.get(c), "lo cancelado no sale");
}

console.log("── El reloj se avanza HASTA QUE SALGA: fuera de horario se corre a la apertura y no queda en bucle");
{
  const c = await abrirConversacion(q, "whatsapp", "reloj");
  // El próximo domingo a las 23:30 en Buenos Aires (02:30 UTC del lunes); el horario es lunes a sábado de 9 a 21.
  // Relativo a hoy: tests/fechas.mts no deja clavar fechas en los datos de prueba.
  const dia = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Argentina/Buenos_Aires", weekday: "short" }).format(d);
  // La medianoche UTC cuyo mediodía UTC (9:00 en Buenos Aires) es lunes allá.
  let lunesUtc = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) + 86_400_000;
  while (dia(new Date(lunesUtc + 12 * 3600_000)) !== "Mon") lunesUtc += 86_400_000;
  const domingoNoche = new Date(lunesUtc + 2.5 * 3600_000);
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: new Date(domingoNoche.getTime() - 60_000), texto: "¿Pudiste verlo?" });
  const horario = { zona: "America/Argentina/Buenos_Aires", dias: [1, 2, 3, 4, 5, 6], desde: "09:00", hasta: "21:00" };
  const { llegadas, enviar } = canal();
  const r1 = await correrEnvios(q, { enviar, horario, ahora: domingoNoche });
  af(r1.corridos.length === 1 && !llegadas.get(c), "⭐ fuera de horario no sale: se corre", r1.corridos);
  const para = r1.corridos[0]!.para;
  af(para.getTime() === lunesUtc + 12 * 3600_000, "a la próxima apertura: el lunes 9:00 de Buenos Aires", para.toISOString());
  // Se avanza el reloj de a 30 minutos hasta que sale, con un tope: si no sale nunca, es el bucle de un toque que se recalcula siempre igual.
  let t = domingoNoche;
  let corridas = 0;
  while (!llegadas.get(c) && corridas < 40) {
    t = new Date(t.getTime() + 30 * 60_000);
    await correrEnvios(q, { enviar, horario, ahora: t });
    corridas++;
  }
  af(llegadas.get(c) === 1 && t.getTime() >= para.getTime(), "⭐ avanzando el reloj, sale exactamente una vez, a la hora de apertura", { corridas, t: t.toISOString() });
  for (let i = 0; i < 3; i++) await correrEnvios(q, { enviar, horario, ahora: new Date(t.getTime() + i * 3600_000) });
  af(llegadas.get(c) === 1, "y no vuelve a salir");
  const [f] = await q(`SELECT intentos FROM ag_envios WHERE conversacion_id = $1`, [c]);
  af(f!.intentos === 1, "correrlo no gastó intentos", f);
}

console.log("── Lo que quedó viejo no se manda tarde (vencimiento de la cola)");
{
  const c = await abrirConversacion(q, "whatsapp", "viejo");
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: new Date(Date.now() - 30 * 3600_000), texto: "¿Seguimos?" });
  const { llegadas, enviar } = canal();
  const r = await correrEnvios(q, { enviar });
  af(!llegadas.get(c) && /venció/.test(r.omitidos[0]?.motivo ?? ""), "⭐ a las 30 h no sale: queda omitido con el motivo", r.omitidos);
}

console.log("── No a quien ya compró");
{
  const c = await abrirConversacion(q, "whatsapp", "compro");
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: hace(1), texto: "¿Te decidiste?", datos: { no_si_ejecuto: ["registrar_pedido"] } });
  const [t] = await q<{ id: number }>(`INSERT INTO ag_turnos (conversacion_id, entrada) VALUES ($1, 'sí') RETURNING id`, [c]);
  await q(`INSERT INTO ag_operaciones (conversacion_id, turno_id, herramienta, tipo, estado, ejecutada_en) VALUES ($1, $2, 'registrar_pedido', 'accion', 'ejecutada', now())`, [c, t!.id]);
  const { llegadas, enviar } = canal();
  const r = await correrEnvios(q, { enviar });
  af(!llegadas.get(c) && /registrar_pedido/.test(r.omitidos[0]?.motivo ?? ""), "⭐ con el pedido hecho después de programarlo, no sale", r.omitidos);
}

console.log("── El toque se valida contra la charla al salir: lo que afirma tiene que haber salido (fail-closed)");
{
  const [sinPresu, conPresu, entregaFallo, mal] = await sembrar("afirma", 0).then(async () => Promise.all(
    ["afirma-a", "afirma-b", "afirma-c", "afirma-d"].map((r) => abrirConversacion(q, "whatsapp", r))));
  const toque = { tipo: "al60", texto: "Te dejamos por acá arriba el presupuesto. ¿Lo pudiste ver?", datos: { requiere: { texto: "Presupuesto" } } };
  for (const c of [sinPresu!, conPresu!, entregaFallo!]) await programarEnvio(q, { conversacionId: c, cuando: hace(1), ...toque });
  await programarEnvio(q, { conversacionId: mal!, cuando: hace(1), tipo: "al60", texto: "x", datos: { requiere: {} } });
  // Antes de programar: a una le salió el presupuesto; a otra se guardó pero el canal lo rechazó.
  await q(`UPDATE ag_envios SET creado_en = now() - interval '1 hour' WHERE conversacion_id = ANY($1::int[])`, [[sinPresu, conPresu, entregaFallo, mal]]);
  await guardarMensaje(q, conPresu!, "saliente", "Presupuesto: $ 120.000", null, { fuente: "modelo", entrega: "aceptado" });
  await guardarMensaje(q, entregaFallo!, "saliente", "Presupuesto: $ 98.000", null, { fuente: "modelo", entrega: "fallida" });
  await q(`UPDATE ag_mensajes SET creado_en = now() - interval '2 hours' WHERE conversacion_id = ANY($1::int[])`, [[conPresu, entregaFallo]]);
  const { llegadas, enviar } = canal();
  const r = await correrEnvios(q, { enviar });
  af(!llegadas.get(sinPresu!), "⭐ a la charla que nunca recibió el presupuesto, el toque que lo nombra no sale");
  af(llegadas.get(conPresu!) === 1, "a la que sí lo recibió, sale");
  af(!llegadas.get(entregaFallo!), "⭐ guardado pero rechazado por el canal no cuenta: no lo vio", r.omitidos);
  af(!llegadas.get(mal!) && r.omitidos.some((o) => /no se puede comprobar/.test(o.motivo)), "⭐ un requisito que no se puede comprobar no deja salir (fail-closed)", r.omitidos);
}

console.log("── Una validación propia contra la charla; si tira, no sale");
{
  const [a, c2] = await Promise.all(["valida-a", "valida-b"].map((r) => abrirConversacion(q, "whatsapp", r)));
  for (const c of [a!, c2!]) await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: hace(1), texto: "¿Seguimos?" });
  const { llegadas, enviar } = canal();
  await correrEnvios(q, { enviar, validarAlSalir: async (e) => { if (e.conversacion_id === a) throw new Error("modelo caído"); return null; } });
  af(!llegadas.get(a!) && llegadas.get(c2!) === 1, "⭐ la validación que falla frena; la que pasa deja salir");
}

console.log("── La guarda cuenta el TEXTO que salió, no la clave");
{
  const c = await abrirConversacion(q, "whatsapp", "mismo-texto");
  await programarEnvio(q, { conversacionId: c, tipo: "recordatorio_a", cuando: hace(3), texto: "Te recuerdo que el turno es mañana a las 10." });
  await programarEnvio(q, { conversacionId: c, tipo: "recordatorio_b", cuando: hace(2), texto: "Te recuerdo que el turno es mañana a las 10." });
  const { llegadas, enviar } = canal();
  await correrEnvios(q, { enviar, tope: 1 });
  await correrEnvios(q, { enviar });
  af(llegadas.get(c) === 1, "⭐ el mismo texto con otro tipo no sale dos veces", llegadas.get(c));
}

console.log("── Variante: ningún envío a menos de N horas de otro (un setter con cadencia)");
{
  const c = await abrirConversacion(q, "whatsapp", "entre-envios");
  await programarEnvio(q, { conversacionId: c, tipo: "apertura", cuando: hace(3), texto: "Hola" });
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: hace(2), texto: "¿Seguimos?" });
  const { llegadas, enviar } = canal();
  await correrEnvios(q, { enviar, tope: 1, entreEnviosHoras: 20 });
  const r = await correrEnvios(q, { enviar, entreEnviosHoras: 20 });
  af(llegadas.get(c) === 1 && /menos de 20 h/.test(r.omitidos[0]?.motivo ?? ""), "con la variante prendida, el segundo espera", r.omitidos);
}

await b.cerrar();
fin("estandar-envios");
