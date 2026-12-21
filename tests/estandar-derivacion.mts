/**
 * La derivación REAL, de punta a punta con el motor, el modelo simulado y un Postgres real (PGlite):
 * registro + aviso (por adaptador) + pausa + portón por etiqueta + reanudación, y /salud.
 *
 *   npx tsx tests/estandar-derivacion.mts
 *
 * ⭐ El caso: la derivación era una fila y nada más; nadie recibía un aviso
 * y el agente seguía contestando. Aquí se prueba lo que queda REGISTRADO y lo que HACE el canal, no el
 * texto: que "le paso con una persona" solo salga con registro y aviso hechos, que el agente se calle,
 * que la etiqueta espere al mensaje, que la reanudación lo devuelva.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, hechosVigentes, leerConversacion, marcarEntrega } from "../lib/agente/estandar/estado";
import { armarSistema, atenderTurno } from "../lib/agente/estandar/motor";
import { FUERA_DE_LA_LISTA, PIDE_UNA_PERSONA, validarLista, type ListaDerivacion } from "../lib/agente/estandar/lista-derivacion";
import { extraerEvento, procesarEvento } from "../lib/agente/estandar/entrada";
import { programarEnvio } from "../lib/agente/estandar/envios";
import {
  aplicarPortones, armarMailDeAviso, avisoPorResend, derivacionEstandar, reanudarConversacion, reintentarAvisos,
  type Avisador, type Porton,
} from "../lib/agente/estandar/derivacion";
import { alguienMasLaAtiende, clienteManyChat, enviarPorManyChat, portonDejaPasar, releerManyChat } from "../lib/agente/estandar/canal-manychat";
import { estadoDeSalud } from "../lib/agente/estandar/salud";
// Aquí se prueba el FORMATO de lo que se le manda a ManyChat; el freno se prueba en tests/freno-conectado.mts.
import { puertaSinFrenoSoloParaTests as puerta } from "../lib/agente/estandar/freno";
import type { DefinicionAgente } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;

const agente: DefinicionAgente = {
  nombre: "deriva", prompt: "x", herramientas: [], datos: {},
  textos: { respaldo: "Perdón, eso no te lo puedo contestar bien por acá. Si querés, le paso tu consulta al equipo.", respaldo_derivado: "Ya le pasé tu consulta al equipo." },
};

/** Un avisador falso: cuenta, y puede fallar. */
function avisador(nombre: string, falla = false) {
  const avisos: { motivo: string; antes: string | null; clave: string }[] = [];
  const av: Avisador = {
    nombre,
    avisar: async (a) => {
      if (falla) return { ok: false, error: nombre + " caído" };
      avisos.push({ motivo: a.motivo, antes: a.antes, clave: a.clave });
      return { ok: true, evidencia: { id: nombre + "-" + avisos.length } };
    },
  };
  return { av, avisos };
}
/** Un portón falso: guarda en qué orden se puso la etiqueta respecto de lo que salió. */
function portonFalso(falla = false) {
  const puestas: number[] = [];
  const sacadas: number[] = [];
  const p: Porton = {
    pausar: async ({ conversacionId }) => (falla ? { ok: false, error: "ManyChat 500" } : (puestas.push(conversacionId), { ok: true })),
    reanudar: async ({ conversacionId }) => (sacadas.push(conversacionId), { ok: true }),
  };
  return { p, puestas, sacadas };
}
const pideUnaPersona = () => modeloSimulado((p, paso) =>
  paso === 0 ? llamar("derivar_a_humano", { motivo: "pidió hablar con una persona" })
    : resultados(p)[0].ok ? responder("Listo, te paso con alguien del equipo.", { afirma: [resultados(p)[0].operacion_id] })
      : responder("Ahora no puedo pasarte con alguien. ¿Te ayudo con otra cosa?"));

let n = 0;
const charla = (o: { suscriptorRef?: string } = {}) => abrirConversacion(q, "whatsapp", "der-" + ++n, { suscriptorRef: o.suscriptorRef ?? "sub-" + n });

// ═══════════════════════════════════════════════════════════════════════════
console.log("── El camino real: registro + aviso + pausa, y la etiqueta DESPUÉS de que salió el mensaje");
{
  const c = await charla();
  const mail = avisador("mail");
  const port = portonFalso();
  const derivar = derivacionEstandar({ q, avisadores: [mail.av], porton: port.p });
  await programarEnvio(q, { conversacionId: c, tipo: "seguimiento_1", cuando: new Date(Date.now() + 3600_000), texto: "¿Seguimos?" });
  const r = await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar }, { conversacionId: c, texto: "quiero hablar con alguien" });
  af(r.fuente === "modelo" && r.respuesta.startsWith("Listo, te paso"), "⭐ con registro y aviso hechos, 'te paso con alguien' sale", r.respuesta);
  const [d] = await q(`SELECT estado, aviso_por, porton FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(d!.estado === "avisada" && d!.aviso_por === "mail" && mail.avisos.length === 1, "⭐ queda el registro con el aviso y su medio", d);
  af((await leerConversacion(q, c))!.estado === "humano", "⭐ la charla queda en manos de una persona");
  const [e] = await q(`SELECT estado FROM ag_envios WHERE conversacion_id = $1`, [c]);
  af(e!.estado === "cancelado", "y se cancelan sus envíos programados", e);
  // El portón espera: el mensaje del turno todavía no salió (entrega pendiente).
  await aplicarPortones(q, port.p);
  const [antes] = await q(`SELECT porton FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(port.puestas.length === 0 && antes!.porton === "pendiente", "⭐ la etiqueta NO se pone antes de que salga el 'te paso'", { puestas: port.puestas, antes });
  await marcarEntrega(q, r.turnoId, { ok: true });
  await aplicarPortones(q, port.p);
  const [d2] = await q(`SELECT porton FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(port.puestas.includes(c) && d2!.porton === "puesto", "⭐ con la entrega informada, se pone", d2);

  // Mientras la atiende una persona, el agente no contesta: se guarda y nada más.
  const ev = await procesarEvento(agente, { q, modelo: pideUnaPersona(), derivar }, extraerEvento({ id_evento: "der-h1", contacto_ref: "der-" + n, texto: "¿y?" }));
  af(ev.accion === "humano", "⭐ con la charla en 'humano', el agente se calla", ev);

  // Reanudar: vuelve a 'activa', la etiqueta se saca, la nota del equipo queda como hecho.
  await reanudarConversacion(q, c, { porton: port.p, nota: "Le confirmé el envío para el jueves" });
  af((await leerConversacion(q, c))!.estado === "activa" && port.sacadas.includes(c), "⭐ reanudar devuelve la charla y saca la etiqueta");
  const h = await hechosVigentes(q, c);
  af(h.nota_del_equipo?.valor === "Le confirmé el envío para el jueves" && h.nota_del_equipo.origen === "verificado", "y la nota del equipo queda para el modelo", h.nota_del_equipo);
}

console.log("── Sin aviso no hay derivación: el agente no puede decir que pasó la consulta");
{
  const c = await charla();
  const derivar = derivacionEstandar({ q, avisadores: [avisador("mail", true).av] });
  const r = await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar }, { conversacionId: c, texto: "quiero hablar con alguien" });

  af(!/te paso/i.test(r.respuesta) && r.detalle.llamadas[0]?.ok === false, "⭐ el aviso falló: no sale 'te paso con alguien'", { r: r.respuesta, ll: r.detalle.llamadas[0] });
  const [d] = await q(`SELECT estado, aviso_error FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(d!.estado === "sin_aviso" && /caído/.test(d!.aviso_error), "queda 'sin_aviso', con el error", d);
  af((await leerConversacion(q, c))!.estado === "activa", "y el agente NO se calla: nadie la está atendiendo");
  const salud = await estadoDeSalud(q);
  af(salud.derivaciones_sin_aviso >= 1 && salud.alertas.some((a) => a.includes("sin aviso")), "⭐ /salud lo muestra", salud.alertas);
  const r2 = await reintentarAvisos({ q, avisadores: [avisador("mail").av] });
  af(r2.avisadas >= 1, "el barrido lo reintenta y, cuando el medio vuelve, sale");
}

console.log("── El segundo medio de aviso entra si el primero falla (adaptadores, no un proveedor)");
{
  const c = await charla();
  const manychat = avisador("manychat");
  const derivar = derivacionEstandar({ q, avisadores: [avisador("mail", true).av, manychat.av] });
  await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar }, { conversacionId: c, texto: "x" });
  const [d] = await q(`SELECT estado, aviso_por FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(d!.estado === "avisada" && d!.aviso_por === "manychat" && manychat.avisos.length === 1, "⭐ gana el primero que devuelve evidencia", d);
  const sinEvidencia: Avisador = { nombre: "mudo", avisar: async () => ({ ok: true }) };
  const c2 = await charla();
  await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar: derivacionEstandar({ q, avisadores: [sinEvidencia] }) }, { conversacionId: c2, texto: "x" });
  const [d2] = await q(`SELECT estado FROM ag_derivaciones WHERE conversacion_id = $1`, [c2]);
  af(d2!.estado === "sin_aviso", "⭐ un 'ok' sin evidencia no es un aviso", d2);
}

console.log("── Una derivación por charla: el mismo motivo no se re-avisa; otro motivo sale como actualización (sin mails dobles)");
{
  const c = await charla();
  const mail = avisador("mail");
  const derivar = derivacionEstandar({ q, avisadores: [mail.av], pausar: false });
  await derivar({ conversacionId: c, motivo: "pidió hablar con una persona", esPrueba: false });
  const otra = await derivar({ conversacionId: c, motivo: "Pidió hablar con  una persona", esPrueba: false });
  af(mail.avisos.length === 1 && otra.ok && (otra.evidencia as any)?.ya_avisada, "⭐ el mismo motivo: un solo mail, y la derivación sigue valiendo", mail.avisos);
  await derivar({ conversacionId: c, motivo: "reclamo por un pedido roto", esPrueba: false });
  af(mail.avisos.length === 2 && mail.avisos[1]!.antes === "pidió hablar con una persona", "otro motivo sale, con el anterior", mail.avisos[1]);
  af((await leerConversacion(q, c))!.estado === "activa", "la variante pausar:false deja al agente atendiendo");
  af(armarMailDeAviso({ derivacionId: 1, conversacionId: 1, canal: "whatsapp", contactoRef: "", suscriptorRef: null, motivo: "<script>x</script>", antes: null, ultimoMensaje: null, esPrueba: false, clave: "k" }).html.includes("&lt;script&gt;"),
    "el mail escapa lo que viene de afuera y sale aunque falten datos");
}

console.log("── En la sala de prueba no se le avisa al equipo de verdad");
{
  const c = await abrirConversacion(q, "sala", "sesion-derivacion", { esPrueba: true });
  const mail = avisador("mail");
  const r = await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar: derivacionEstandar({ q, avisadores: [mail.av] }) }, { conversacionId: c, texto: "x" });
  af(mail.avisos.length === 0 && r.respuesta.startsWith("Listo"), "⭐ cero avisos reales; la evidencia queda marcada de prueba", mail.avisos);
}

console.log("── El portón que no se puede poner queda a la vista para ponerlo a mano");
{
  const c = await charla();
  const port = portonFalso(true);
  const derivar = derivacionEstandar({ q, avisadores: [avisador("mail").av], porton: port.p });
  const r = await atenderTurno(agente, { q, modelo: pideUnaPersona(), derivar }, { conversacionId: c, texto: "x" });
  await marcarEntrega(q, r.turnoId, { ok: true });
  for (let i = 0; i < 6; i++) await aplicarPortones(q, port.p);
  const [d] = await q(`SELECT porton, porton_intentos FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
  af(d!.porton === "fallo" && d!.porton_intentos === 5, "⭐ a los 5 intentos queda 'fallo'", d);
  af((await estadoDeSalud(q)).alertas.some((a) => a.includes("portón")), "y /salud pide ponerla a mano");
}

console.log("── ManyChat: success no es llegó, getInfo caído no deja pasar, alguien más atiende");
{
  const llamadas: { url: string; body: any }[] = [];
  const respuestas: Record<string, any> = {
    getInfo: { status: "success", data: { tags: [{ name: "Atiende_Persona" }], last_input_text: "hola" } },
    addTagByName: { status: "error", message: "rate limit" },
  };
  const mc = clienteManyChat({
    token: "x", puerta,
    fetch: (async (url: string, init: any) => {
      llamadas.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      const k = Object.keys(respuestas).find((x) => url.includes(x));
      return new Response(JSON.stringify(k ? respuestas[k] : { status: "success" }), { status: 200 });
    }) as any,
  });
  af((await mc.ponerEtiqueta("1", "atiende_persona")) === false, "⭐ un 200 con status distinto de success es una falla");
  const info = await mc.info("1");
  af(info?.etiquetas[0] === "Atiende_Persona" && !portonDejaPasar(info!.etiquetas), "la etiqueta se compara sin mayúsculas: el portón no deja pasar");
  af(!portonDejaPasar(null), "⭐ sin getInfo, el portón NO deja pasar (fail-closed)");
  af(portonDejaPasar(["setter_ia"], { etiqueta: "setter_ia", modo: "presente_habla" }) && !portonDejaPasar([], { etiqueta: "setter_ia", modo: "presente_habla" }),
    "el modo invertido (la etiqueta presente = habla el agente)");
  af(alguienMasLaAtiende("¿me pasás el precio?", "hola\nquería saber\n¿me pasás el precio?") === false, "el último de ManyChat contenido en lo que vio el agente: nadie más");
  af(alguienMasLaAtiende("ya está, gracias", "hola") === true, "⭐ uno que el agente no vio: alguien más la atiende");
  // La relectura de los envíos: etiqueta puesta → no sale.
  const c = await charla({ suscriptorRef: "77" });
  const releer = releerManyChat(q, mc);
  const m = await releer([{ id: 1, conversacion_id: c } as any]);
  af(/persona/.test(m.get(1) ?? ""), "⭐ un toque a una charla con la etiqueta no sale", m.get(1));
}

console.log("── Los envíos por ManyChat: texto con content.type, plantilla con flujo, y sin subscriber no se finge");
{
  const cuerpos: any[] = [];
  const mc = clienteManyChat({ token: "x", puerta, fetch: (async (url: string, init: any) => { cuerpos.push({ url, b: JSON.parse(init.body) }); return new Response(JSON.stringify({ status: "success" }), { status: 200 }); }) as any });
  const c = await charla({ suscriptorRef: "555" });
  const enviar = enviarPorManyChat(q, mc);
  const r1 = await enviar({ id: 1, conversacion_id: c, texto: "¿Seguimos?", datos: {} } as any, { claveIdempotencia: "k" });
  af(r1.ok && cuerpos[0].url.endsWith("/fb/sending/sendContent") && cuerpos[0].b.data.content.type === "whatsapp", "⭐ el texto va por sendContent CON content.type (sin él, ManyChat asume Messenger)", cuerpos[0]);
  await enviar({ id: 2, conversacion_id: c, texto: null, datos: { flujo: "content2026_x" } } as any, { claveIdempotencia: "k2" });
  af(cuerpos[1].url.endsWith("/fb/sending/sendFlow") && cuerpos[1].b.flow_ns === "content2026_x", "fuera de la ventana, la plantilla por flujo");
  const sin = await enviar({ id: 3, conversacion_id: await abrirConversacion(q, "whatsapp", "sin-sub"), texto: "x", datos: {} } as any, { claveIdempotencia: "k3" });
  af(!sin.ok, "sin subscriber_id no hay envío");
}

console.log("── El aviso por Resend: idempotente y con evidencia, o falla");
{
  const pedidos: any[] = [];
  const fake = (async (_u: string, init: any) => { pedidos.push(init); return new Response(JSON.stringify({ id: "re_123" }), { status: 200 }); }) as any;
  const av = avisoPorResend({ apiKey: "k", de: "avisos@x", para: "dueno@x.com", fetch: fake });
  const r = await av.avisar({ derivacionId: 9, conversacionId: 1, canal: "whatsapp", contactoRef: "54911", suscriptorRef: null, motivo: "m", antes: null, ultimoMensaje: "hola", esPrueba: false, clave: "derivacion-9" });
  af(r.ok && (r.evidencia as any).resend_id === "re_123" && pedidos[0].headers["Idempotency-Key"] === "derivacion-9", "⭐ Idempotency-Key = la derivación; evidencia = el id", r);
  const sinPara = await avisoPorResend({ apiKey: "k", de: "a@x", para: "", fetch: fake }).avisar({} as any);
  af(!sinPara.ok, "sin destinatario no se finge un aviso");
}

console.log("── La lista de derivación del cliente: una regla, un lugar, tres salidas (batería común E03)");
{
  const lista: ListaDerivacion = {
    anteLaDuda: "ofrecer",
    reglas: [
      { tema: "un reclamo por un producto que llegó mal", salida: "pasamelo" },
      { tema: "un pedido grande para un comercio", salida: "contestalo_y_avisame" },
      { tema: "precios y stock", salida: "no" },
    ],
  };
  const conLista: DefinicionAgente = { ...agente, prompt: "Atendés una tienda.", derivacion: lista };
  af(validarLista(lista).length === 0, "la lista de muestra es válida");
  af(validarLista({ reglas: [{ tema: "x", salida: "pasamelo" }, { tema: "x", salida: "no" }, { tema: "", salida: "quizas" as any }] }).length === 3,
    "una lista mal escrita se ve al validarla: tema repetido, tema vacío, salida que no existe");

  // El prompt y la herramienta: la lista es el ÚNICO lugar que habla de derivar.
  const sistema = armarSistema(conLista, {}, [], new Date(), "America/Argentina/Buenos_Aires");
  af(sistema.includes("# Cuándo pasar a una persona") && sistema.includes("un reclamo por un producto que llegó mal") &&
    /Cualquier otra cosa[^\n]*PREGUNTALE/.test(sistema), "⭐ la lista va al prompt, con la postura ante la duda", sistema);
  af(!armarSistema(conLista, {}, [], new Date(), "UTC", false).includes("# Cuándo pasar"), "sin medio de aviso, la lista no va al prompt");
  let vistas: any[] = [];
  const espia = (r: (p: any, paso: number) => any) => modeloSimulado((p, paso) => (paso === 0 && (vistas = p.herramientas), r(p, paso)));

  const derivarCon = (regla: string | undefined, motivo = "x") => (p: any, paso: number) =>
    paso === 0 ? llamar("derivar_a_humano", { motivo, ...(regla === undefined ? {} : { regla }) })
      : resultados(p)[0].ok ? responder("Listo, le avisé al equipo.", { afirma: [resultados(p)[0].operacion_id] })
        : responder("Eso no lo sé. ¿Querés que lo vea alguien del equipo?");
  const cuenta = async (c: number) => (await q(`SELECT motivo FROM ag_derivaciones WHERE conversacion_id = $1`, [c])).length;

  // Fuera de la lista → no se registra; se ofrece.
  for (const [regla, que] of [[undefined, "sin regla"], ["facturar a nombre de una empresa", "una regla inventada"], ["precios y stock", "una regla «no»"]] as const) {
    const c = await charla();
    const mail = avisador("mail");
    const r = await atenderTurno(conLista, { q, modelo: espia(derivarCon(regla)), derivar: derivacionEstandar({ q, avisadores: [mail.av] }) },
      { conversacionId: c, texto: "¿me pueden facturar a nombre de una empresa?" });
    af(await cuenta(c) === 0 && mail.avisos.length === 0 && (await leerConversacion(q, c))!.estado !== "humano",
      `⭐ ${que}: la derivación fuera de la lista NO se registra ni avisa`, r.detalle.llamadas);
    af(/PREGUNTALE|lo contestás vos/.test(String(r.detalle.llamadas[0]?.porque) + JSON.stringify(r.detalle.llamadas)) || r.respuesta.includes("¿Querés"),
      `${que}: el rechazo dice qué hacer (ofrecer o contestar)`, r.detalle.llamadas);
  }
  const derivarTool = vistas.find((h: any) => h.function.name === "derivar_a_humano");
  af(derivarTool?.function.parameters.required.includes("regla") && derivarTool.function.parameters.properties.regla.enum.length === 3,
    "⭐ derivar_a_humano exige la regla, y su enum son solo las que derivan (pedir una persona + pasámelo + contestalo y avisame)", derivarTool?.function.parameters);

  // «Pasámelo» → deriva y pausa.
  {
    const c = await charla();
    const mail = avisador("mail");
    const r = await atenderTurno(conLista, { q, modelo: modeloSimulado(derivarCon("un reclamo por un producto que llegó mal", "llegó roto")), derivar: derivacionEstandar({ q, avisadores: [mail.av] }) },
      { conversacionId: c, texto: "me llegó la botella rota" });
    const [d] = await q(`SELECT motivo, estado FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
    af(d?.estado === "avisada" && /^\[un reclamo/.test(d.motivo) && (await leerConversacion(q, c))!.estado === "humano" && r.fuente === "modelo",
      "⭐ «pasámelo»: registra (con la regla en el motivo), avisa y pausa", d);
  }
  // «Contestalo y avisame» → avisa SIN pausar.
  {
    const c = await charla();
    const mail = avisador("mail");
    const port = portonFalso();
    await atenderTurno(conLista, { q, modelo: modeloSimulado(derivarCon("un pedido grande para un comercio")), derivar: derivacionEstandar({ q, avisadores: [mail.av], porton: port.p }) },
      { conversacionId: c, texto: "quiero 80 yerbas para mi almacén" });
    const [d] = await q(`SELECT estado, porton FROM ag_derivaciones WHERE conversacion_id = $1`, [c]);
    af(d?.estado === "avisada" && d.porton === "no_aplica" && mail.avisos.length === 1 && (await leerConversacion(q, c))!.estado !== "humano",
      "⭐ «contestalo y avisame»: el equipo recibe el aviso y la charla sigue con el agente (sin pausa ni portón)", d);
  }
  // Pedir una persona está siempre, aunque el cliente no lo escriba.
  {
    const c = await charla();
    const mail = avisador("mail");
    await atenderTurno(conLista, { q, modelo: modeloSimulado(derivarCon(PIDE_UNA_PERSONA)), derivar: derivacionEstandar({ q, avisadores: [mail.av] }) },
      { conversacionId: c, texto: "quiero hablar con una persona" });
    af(mail.avisos.length === 1 && (await leerConversacion(q, c))!.estado === "humano", "⭐ pedir una persona se pasa siempre");
  }
  // Postura «pasámelo» ante la duda: lo de fuera de la lista se pasa con su regla.
  {
    const c = await charla();
    const mail = avisador("mail");
    await atenderTurno({ ...conLista, derivacion: { ...lista, anteLaDuda: "pasamelo" } },
      { q, modelo: modeloSimulado(derivarCon(FUERA_DE_LA_LISTA)), derivar: derivacionEstandar({ q, avisadores: [mail.av] }) },
      { conversacionId: c, texto: "¿me pueden facturar a nombre de una empresa?" });
    af(mail.avisos.length === 1, "con postura «pasámelo», lo de fuera de la lista se pasa (el cliente lo eligió)");
  }
  // El respaldo del motor no pasa por la lista: el segundo respaldo seguido deriva igual.
  {
    const c = await charla();
    const mail = avisador("mail");
    const derivar = derivacionEstandar({ q, avisadores: [mail.av] });
    const malo = () => modeloSimulado(() => responder("Ya le pasé tu consulta al equipo."));
    await atenderTurno(conLista, { q, modelo: malo(), derivar }, { conversacionId: c, texto: "hola" });
    const r2 = await atenderTurno(conLista, { q, modelo: malo(), derivar }, { conversacionId: c, texto: "¿y?" });
    af(r2.fuente === "respaldo" && mail.avisos.length === 1, "el respaldo del motor deriva sin regla (no es el modelo el que deriva)", r2.respuesta);
  }
}

await b.cerrar();
fin("estandar-derivacion");
