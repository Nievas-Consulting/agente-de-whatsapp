/**
 * La entrada del canal: duplicados, mensajes seguidos, adjuntos, intervención humana.
 *
 *   npx tsx tests/estandar-entrada.mts
 *
 * ⭐ Como enseña el método ("Para probar un webhook con espera, no esperes la respuesta"): los
 * mensajes seguidos se disparan EN PARALELO y se verifica por lo registrado, no por lo que
 * devuelve cada llamada.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { modeloSimulado, responder, ultimoDeLaPersona } from "./estandar/modelo-simulado.mts";
import {
  barrerHuerfanas, entradasHuerfanas, extraerEvento, medirPausas, procesarEvento, procesarHuerfana, recibirEvento, textoDeLaTanda, tipoDeAdjunto,
} from "../lib/agente/estandar/entrada";
import { lectorDeAudioOpenAI } from "../lib/agente/estandar/lectores";
import { marcarConversacion } from "../lib/agente/estandar/estado";
import type { DefinicionAgente } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const agente: DefinicionAgente = { nombre: "eco", prompt: "x", herramientas: [], datos: {}, textos: { respaldo: "r" } };
const lo: string[] = [];
const modelo = modeloSimulado((p) => { const t = ultimoDeLaPersona(p); lo.push(t); return responder("recibí: " + t); });
const dep = { q, modelo };

console.log("── El payload: ManyChat crudo y n8n normalizado");
{
  const mc = extraerEvento({ whatsapp_phone: "+54 9 11 5555-0001", last_input_text: "hola", subscriber_id: "77" });
  af(mc.contactoRef === "5491155550001" && mc.texto === "hola" && mc.idEvento === null, "ManyChat: teléfono normalizado, sin id", mc);
  const n8n = extraerEvento({ id_evento: "ev-1", contacto_ref: "abc", texto: "hola", adjuntos: [{ url: "https://x/y.ogg" }] }, "instagram");
  af(n8n.idEvento === "ev-1" && n8n.canal === "instagram" && n8n.adjuntos[0]?.tipo === "audio", "n8n: id, canal y adjunto", n8n);
  const audio = extraerEvento({ phone: "5491155550002", last_input_text: "https://manybot-files.s3.amazonaws.com/original_abc.ogg" });
  af(audio.texto === "" && audio.adjuntos[0]?.tipo === "audio", "⭐ la URL de manybot-files en el texto es un adjunto, no un mensaje", audio);
  af(tipoDeAdjunto("https://a/b.jpg") === "imagen" && tipoDeAdjunto("https://a/b.pdf") === "archivo", "tipos por formato");
  const link = extraerEvento({ phone: "5491155550002", last_input_text: "https://mitienda.com/producto/1" });
  af(link.texto.startsWith("https://") && !link.adjuntos.length, "un link común sigue siendo texto", link);
}

console.log("── Duplicados por id de evento");
{
  const e = extraerEvento({ id_evento: "dup-1", contacto_ref: "p1", texto: "hola" });
  const [r1, r2] = await Promise.all([recibirEvento(q, e), recibirEvento(q, e)]);
  af([r1.estado, r2.estado].sort().join() === "duplicado,recibido", "⭐ dos llegadas del mismo evento: una entra", [r1, r2]);
  const sinId = extraerEvento({ contacto_ref: "p1", texto: "otra cosa" });
  const s1 = await recibirEvento(q, sinId);
  const s2 = await recibirEvento(q, sinId);
  af(s1.estado === "recibido" && s2.estado === "duplicado", "sin id: misma huella en 60 s es reintento", [s1, s2]);
  const r3 = await procesarEvento(agente, dep, e);
  af(r3.accion === "duplicado", "procesar un duplicado no corre turno", r3);
}

console.log("── Tres mensajes seguidos: UNA respuesta, con los tres");
{
  lo.length = 0;
  const msgs = ["hola", "una consulta", "¿tienen yerba?"];
  const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const rs = await Promise.all(msgs.map(async (t, i) => {
    await dormir(i * 10); // llegan con 10 ms entre sí; la espera es de 60
    return procesarEvento(agente, dep, extraerEvento({ id_evento: "s" + i, contacto_ref: "seguidos", texto: t }), { esperaMs: 60 });
  }));
  const respondidas = rs.filter((r) => r.accion === "respondido");
  af(respondidas.length === 1, "⭐ una sola respuesta", rs.map((r) => r.accion));
  af(rs.filter((r) => r.accion === "juntado").length === 2, "los otros dos se juntaron");
  af(lo.length === 1 && lo[0] === msgs.join("\n"), "el turno recibe los tres textos, en orden", lo);
  const [t] = await q(`SELECT count(*)::int AS n FROM ag_turnos t JOIN ag_conversaciones c ON c.id = t.conversacion_id WHERE c.contacto_ref = 'seguidos'`);
  af(t!.n === 1, "un solo turno registrado", t);
}

console.log("── La espera tiene tope: quien escribe sin parar no queda sin respuesta");
{
  lo.length = 0;
  const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  // Llegan cada 40 ms con una espera de 60 ms (cada uno reinicia) y un tope de 100 ms.
  const rs = await Promise.all([0, 1, 2, 3, 4].map(async (i) => {
    await dormir(i * 40);
    return procesarEvento(agente, dep, extraerEvento({ id_evento: "tope-" + i, contacto_ref: "sin-parar", texto: "parte " + i }), { esperaMs: 60, topeEsperaMs: 100 });
  }));
  const respondidas = rs.filter((r) => r.accion === "respondido").length;
  af(respondidas >= 2 && lo[0]?.startsWith("parte 0"), "⭐ pasado el tope contesta lo juntado aunque siga escribiendo", { respondidas, lo });
  const [t] = await q(`SELECT count(*)::int AS n FROM ag_entradas e JOIN ag_conversaciones c ON c.id = e.conversacion_id WHERE c.contacto_ref = 'sin-parar' AND e.turno_id IS NULL`);
  af(t!.n === 0, "y ningún mensaje queda sin su turno", t);
}

console.log("── Un mensaje que llega DESPUÉS de la espera tiene su propio turno");
{
  const a = await procesarEvento(agente, dep, extraerEvento({ id_evento: "x1", contacto_ref: "separados", texto: "uno" }), { esperaMs: 5 });
  const c = await procesarEvento(agente, dep, extraerEvento({ id_evento: "x2", contacto_ref: "separados", texto: "dos" }), { esperaMs: 5 });
  af(a.accion === "respondido" && c.accion === "respondido", "dos respuestas", [a.accion, c.accion]);
}

console.log("── Audio e imagen: pasan por el lector y llegan al modelo como texto");
{
  lo.length = 0;
  const leer = async (a: { tipo: string }) => (a.tipo === "audio" ? "quiero dos yerbas" : null);
  const r = await procesarEvento(agente, dep, extraerEvento({
    id_evento: "a1", contacto_ref: "audio", texto: "", adjuntos: [{ url: "https://x/a.ogg" }, { url: "https://x/b.jpg" }],
  }), { leerAdjunto: leer });
  af(r.accion === "respondido", "se responde", r);
  af(lo[0] === "[un audio] quiero dos yerbas\n[mandó una imagen que no se pudo abrir]", "⭐ lo que no se pudo leer se dice, no se calla", lo[0]);
  af((await textoDeLaTanda([{ texto: "", adjuntos: [{ tipo: "audio", url: "u" }] }], async () => { throw new Error("whisper caído"); })) ===
    "[mandó un audio que no se pudo abrir]", "si el lector tira, tampoco se cae el turno");
}

console.log("── Intervención humana: se guarda, el agente no habla");
{
  const e1 = extraerEvento({ id_evento: "h1", contacto_ref: "humano", texto: "hola" });
  await procesarEvento(agente, dep, e1);
  const [c] = await q<{ id: number }>(`SELECT id FROM ag_conversaciones WHERE contacto_ref = 'humano'`);
  await marcarConversacion(q, c!.id, "humano");
  const r = await procesarEvento(agente, dep, extraerEvento({ id_evento: "h2", contacto_ref: "humano", texto: "¿seguís?" }));
  af(r.accion === "humano", "no se corre turno", r);
  const [m] = await q(`SELECT count(*)::int AS n FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'entrante'`, [c!.id]);
  af(m!.n === 2, "pero el mensaje queda guardado", m);
}

console.log("── Un reinicio a mitad de la espera no pierde el mensaje");
{
  // Simula el corte: el evento se recibió y el proceso murió antes de correr el turno.
  const r = await recibirEvento(q, extraerEvento({ id_evento: "o1", contacto_ref: "huerfano", texto: "¿hay alguien?" }));
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '5 minutes' WHERE id_evento = 'o1'`);
  const huerfanas = await entradasHuerfanas(q, 120);
  af(r.estado === "recibido" && huerfanas.includes((r as any).conversacionId), "⭐ aparece como huérfana", huerfanas);
  const p = await procesarHuerfana(agente, dep, (r as any).conversacionId);
  af(p.accion === "respondido", "y el barrido le da su turno", p);
  af(!(await entradasHuerfanas(q, 120)).length, "después no queda ninguna");
}

console.log("── La falla técnica en el canal: aviso honesto una vez, reintento por el barrido, y al agotarse, una persona");
{
  const caido = { nombre: "caido", paso: async () => { throw new Error("el modelo no contestó: HTTP 503"); } };
  const avisos: string[] = [];
  const derivar = async (d: { motivo: string }) => { avisos.push(d.motivo); return { ok: true, evidencia: { aviso: avisos.length } }; };
  const ag: DefinicionAgente = { ...agente, textos: { respaldo: "r", respaldo_derivado: "Le pasé tu mensaje a alguien del equipo." } };
  const r1 = await procesarEvento(ag, { q, modelo: caido, derivar }, extraerEvento({ id_evento: "f1", contacto_ref: "falla", texto: "¿tienen yerba?" }));
  af(r1.accion === "respondido" && r1.turno.fuente === "falla" && /reintentando/.test(r1.respuesta), "⭐ la persona recibe el aviso honesto (no 'escribime de nuevo')", r1);
  const [e1] = await q(`SELECT tomada_en, error FROM ag_entradas WHERE id_evento = 'f1'`);
  af(e1!.tomada_en === null && /falla técnica/.test(e1!.error), "⭐ el mensaje vuelve a quedar sin tomar, para el reintento", e1);
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '5 minutes' WHERE id_evento = 'f1'`);
  const barrido = await barrerHuerfanas(ag, { q, modelo: caido, derivar }, { segundos: 60 });
  af(barrido.length === 0, "el reintento que vuelve a fallar no manda otro aviso", barrido);
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '5 minutes' WHERE id_evento = 'f1'`);
  const ultimo = await barrerHuerfanas(ag, { q, modelo: caido, derivar }, { segundos: 60 });
  const [e3] = await q(`SELECT tomada_en, error FROM ag_entradas WHERE id_evento = 'f1'`);
  af(e3!.tomada_en !== null && /3 veces/.test(e3!.error) && avisos.length === 1, "⭐ al tercer intento se cierra con error y se avisa al equipo", { e3, avisos });
  af(ultimo[0]?.respuesta === "Le pasé tu mensaje a alguien del equipo.", "y la persona recibe el pase (lo que se le prometió lo cumple una persona)", ultimo);
  const [m] = await q(`SELECT count(*)::int AS n FROM ag_mensajes m JOIN ag_conversaciones c ON c.id = m.conversacion_id WHERE c.contacto_ref = 'falla' AND m.direccion = 'entrante'`);
  af(m!.n === 1, "lo que dijo la persona queda UNA vez en el historial, no una por reintento", m);

  // Con el modelo de vuelta, el barrido contesta y la entrada queda limpia.
  await q(`UPDATE ag_entradas SET error = NULL, tomada_en = NULL, intentos = 0, recibida_en = now() - interval '5 minutes', turno_id = NULL WHERE id_evento = 'f1'`);
  const vuelve = await barrerHuerfanas(ag, dep, { segundos: 60 });
  af(vuelve[0]?.respuesta === "recibí: ¿tienen yerba?" && vuelve[0]?.contactoRef === "falla", "⭐ con el modelo de vuelta, el barrido contesta y devuelve a quién mandarlo", vuelve);
}

console.log("── Stickers y ecos: una reacción sin pregunta nuestra no se contesta");
{
  lo.length = 0;
  const s1 = await procesarEvento(agente, dep, extraerEvento({ phone: "5491155559001", last_input_text: "https://manybot-files.s3.amazonaws.com/x/sticker.webp" }));
  af(s1.accion === "sticker" && lo.length === 0, "⭐ un sticker solo no corre turno", s1);
  // Una charla donde el agente contestó "hola" y llega el mismo cuerpo 2 minutos después (el sticker por ManyChat).
  const a = await procesarEvento(agente, dep, extraerEvento({ id_evento: null, contacto_ref: "eco", texto: "buenísimo, gracias" }));
  af(a.accion === "respondido", "el primer mensaje se contesta");
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '2 minutes' WHERE conversacion_id = (SELECT id FROM ag_conversaciones WHERE contacto_ref = 'eco')`);
  await q(`UPDATE ag_mensajes SET creado_en = now() - interval '2 minutes' WHERE conversacion_id = (SELECT id FROM ag_conversaciones WHERE contacto_ref = 'eco')`);
  lo.length = 0;
  const eco = await procesarEvento(agente, dep, extraerEvento({ contacto_ref: "eco", texto: "buenísimo, gracias" }));
  af(eco.accion === "eco" && lo.length === 0, "⭐ el mismo cuerpo después del minuto, ya contestado, es un eco: no se contesta dos veces", eco);
  // Si la anterior NO tuvo respuesta, repetir es insistir: se atiende.
  const c = await q<{ id: number }>(`SELECT id FROM ag_conversaciones WHERE contacto_ref = 'eco'`);
  await q(`DELETE FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente'`, [c[0]!.id]);
  await q(`UPDATE ag_entradas SET recibida_en = now() - interval '3 minutes' WHERE conversacion_id = $1`, [c[0]!.id]);
  const insiste = await procesarEvento(agente, dep, extraerEvento({ contacto_ref: "eco", texto: "buenísimo, gracias" }));
  af(insiste.accion === "respondido", "⭐ la misma frase sin respuesta previa es insistencia, no eco", insiste);
  // Con una pregunta nuestra esperando, el sticker pasa al modelo, dicho como lo que es.
  const pregunta = modeloSimulado((p) => { lo.push(ultimoDeLaPersona(p)); return responder("¿Te lo mando hoy?"); });
  await procesarEvento(agente, { q, modelo: pregunta }, extraerEvento({ id_evento: "st-1", contacto_ref: "st-espera", texto: "quiero 2" }));
  lo.length = 0;
  const conPregunta = await procesarEvento(agente, { q, modelo: pregunta }, extraerEvento({ id_evento: "st-2", contacto_ref: "st-espera", texto: "", adjuntos: [{ url: "https://manybot-files.s3.amazonaws.com/a/b.webp" }] }));
  af(conPregunta.accion === "respondido" && lo[0] === "[mandó un sticker]", "⭐ con una pregunta nuestra esperando, el 👍 llega al modelo como sticker", { a: conPregunta.accion, lo });
}

console.log("── El subscriber_id queda en la charla (portón, aviso, relectura)");
{
  await procesarEvento(agente, dep, extraerEvento({ whatsapp_phone: "+54 9 11 5555-0777", last_input_text: "hola", subscriber_id: "998877" }));
  const [c] = await q(`SELECT suscriptor_ref FROM ag_conversaciones WHERE contacto_ref = '5491155550777'`);
  af(c!.suscriptor_ref === "998877", "⭐ se guarda al recibir", c);
  await procesarEvento(agente, dep, extraerEvento({ id_evento: "sus-2", contacto_ref: "5491155550777", texto: "otra" }));
  const [c2] = await q(`SELECT suscriptor_ref FROM ag_conversaciones WHERE contacto_ref = '5491155550777'`);
  af(c2!.suscriptor_ref === "998877", "un evento sin el id no lo borra", c2);
}

console.log("── La espera de mensajes seguidos se MIDE (con las pausas reales del canal, no a ojo)");
{
  const t0 = Date.now() - 86_400_000; // relativa a hoy: tests/fechas.mts no deja clavar fechas
  const serie = (segs: number[]) => segs.reduce<Date[]>((a, s) => [...a, new Date((a.length ? a.at(-1)!.getTime() : t0) + s * 1000)], [new Date(t0)]);
  const m = medirPausas([serie([5, 8, 12]), serie([30, 42]), serie([400]), serie([3, 18, 55])]);
  af(m.pausas === 8 && m.tramos["40-60"] === 2, "cuenta las pausas de hasta 2 min y las agrupa", m);
  af(m.sugerida === 55 && m.p90 === 55, "⭐ la sugerida cubre el 90 % de las pausas", m);
  af(medirPausas([]).sugerida === null, "sin datos no inventa un número");
}

console.log("── El lector de audio: solo manybot-files, con tope, nunca tira");
{
  const llamadas: string[] = [];
  const fake = (async (url: string) => {
    llamadas.push(url);
    if (url.includes("transcriptions")) return new Response(JSON.stringify({ text: "quiero dos yerbas" }), { status: 200 });
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
  }) as any;
  const leer = lectorDeAudioOpenAI({ apiKey: "k", fetch: fake });
  af((await leer({ tipo: "audio", url: "https://manybot-files.s3.eu-central-1.amazonaws.com/p/wa/a.ogg" })) === "quiero dos yerbas", "transcribe el audio de ManyChat");
  af((await leer({ tipo: "audio", url: "https://otro-sitio.com/a.ogg" })) === null && !llamadas.some((u) => u.includes("otro-sitio")), "⭐ un link que no es de ManyChat ni se baja");
  const silencio = lectorDeAudioOpenAI({ apiKey: "k", fetch: (async (u: string) => new Response(u.includes("transcriptions") ? JSON.stringify({ text: "Gracias por ver el video" }) : new Uint8Array([1]), { status: 200 })) as any });
  af((await silencio({ tipo: "audio", url: "https://manybot-files.s3.amazonaws.com/a.ogg" })) === null, "lo que el modelo inventa ante el silencio no es lo que dijo la persona");
  const roto = lectorDeAudioOpenAI({ apiKey: "k", fetch: (async () => { throw new Error("red caída"); }) as any });
  af((await roto({ tipo: "audio", url: "https://manybot-files.s3.amazonaws.com/a.ogg" })) === null, "una red caída devuelve null, no tira");
}

await b.cerrar();
fin("estandar-entrada");
