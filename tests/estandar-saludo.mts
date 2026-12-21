/**
 * El saludo según la hora (saludo.ts): la franja la calcula el código con la zona del negocio, va
 * traducida a «# Ahora» y la salida corrige el saludo de otra franja (una despedida con «buen día» a la
 * tarde o a la noche).
 *
 * La zona es la del NEGOCIO, la de su configuración (`AGENTE_ZONA` → `zonaDelProyecto` → `dep.zona`): nunca la
 * del servidor ni una fija.
 *
 *   npx tsx tests/estandar-saludo.mts
 *   TZ=Pacific/Kiritimati npx tsx tests/estandar-saludo.mts   (la zona del servidor no cambia nada; en PowerShell: $env:TZ="Pacific/Kiritimati"; npx tsx …)
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { modeloSimulado, responder } from "./estandar/modelo-simulado.mts";
import { abrirConversacion } from "../lib/agente/estandar/estado";
import { armarSistema, atenderTurno } from "../lib/agente/estandar/motor";
import { corregirSaludo, franjaDelDia, lineaDeAhora, type ConfigSaludo } from "../lib/agente/estandar/saludo";
import type { DefinicionAgente } from "../lib/agente/estandar/tipos";
import { ZONA_POR_DEFECTO } from "../lib/agente/estandar/horario";
import { dependenciasDelProyecto, opcionesEnviosDelProyecto, revisarZona, zonaDelProyecto } from "../lib/agente/estandar/proyecto";

const { af, fin } = contador();
/** Un instante a la hora `hhmm` de Argentina (UTC-3, sin horario de verano) del 10/12/2026. */
const ar = (hhmm: string, dia = 10) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 11, dia, h! + 3, m!)); // 10/12/2026 es jueves
};
const AR = "America/Argentina/Buenos_Aires";
const franja = (hhmm: string, c?: ConfigSaludo) => franjaDelDia(ar(hhmm), AR, c).nombre;
const corregir = (texto: string, hhmm: string, c?: ConfigSaludo) => corregirSaludo(texto, franjaDelDia(ar(hhmm), AR, c), c);

console.log(`── Las tres franjas y sus bordes (TZ del proceso: ${Intl.DateTimeFormat().resolvedOptions().timeZone})`);
{
  const casos: [string, string][] = [
    ["05:00", "mañana"], ["09:30", "mañana"], ["12:59", "mañana"],
    ["13:00", "tarde"], ["19:15", "tarde"], ["19:59", "tarde"],
    ["20:00", "noche"], ["20:46", "noche"], ["23:59", "noche"], ["00:00", "noche"], ["04:59", "noche"],
  ];
  for (const [h, f] of casos) af(franja(h) === f, `${h} → ${f}`, franja(h));
  // La zona es la del negocio: el mismo instante en Madrid (UTC+1) a las 19:15 de AR son las 23:15.
  af(franjaDelDia(ar("19:15"), "Europe/Madrid").nombre === "noche", "otra zona de despliegue, otra franja");
  af(franjaDelDia(ar("19:15"), "UTC").nombre === "noche" && franjaDelDia(ar("19:15"), AR).nombre === "tarde",
    "⭐ manda la zona que se le pasa, no la del servidor");
}

console.log("── «# Ahora» la trae traducida, en una línea");
{
  const l = lineaDeAhora(ar("19:15"), AR);
  af(l === "jueves, 10 de diciembre de 2026, 19:15 · es de tarde: si saludás o te despedís, «buenas tardes»", "⭐ la línea de la tarde", l);
  af(lineaDeAhora(ar("08:05"), AR).endsWith("08:05 · es de mañana: si saludás o te despedís, «buen día»"), "a la mañana", lineaDeAhora(ar("08:05"), AR));
  af(lineaDeAhora(ar("20:46"), AR).includes("es de noche: si saludás o te despedís, «buenas noches»"), "a la noche");
  af(!lineaDeAhora(ar("19:15"), AR, false).includes("es de"), "con el saludo apagado, solo la fecha");
  const agente: DefinicionAgente = { nombre: "s", prompt: "x", herramientas: [], datos: {}, textos: { respaldo: "r" } };
  const sistema = armarSistema(agente, {}, [], ar("19:15"), "America/Argentina/Buenos_Aires");
  af(sistema.includes("# Ahora\njueves, 10 de diciembre de 2026, 19:15 · es de tarde"), "y llega al prompt del motor");
}

console.log("── La red: el saludo de otra franja se cambia por el de la hora");
{
  const c = corregir("Perfecto, buen día.", "19:15");
  af(c.texto === "Perfecto, buenas tardes." && c.cambios[0]?.de === "buen día" && c.cambios[0]?.a === "buenas tardes", "⭐ la despedida de la mañana, a la tarde (19:15)", c);
  af(corregir("Perfecto, buen día.", "20:46").texto === "Perfecto, buenas noches.", "⭐ 20:46 → buenas noches");
  const m = corregir("Perfecto, buen día.", "09:10");
  af(m.texto === "Perfecto, buen día." && m.cambios.length === 0, "a la mañana no toca nada");
  af(corregir("Buenas noches 🙌", "10:00").texto === "Buen día 🙌", "a la mañana cambia el de la noche");

  const casos: [string, string, string][] = [
    ["¡Buen día! ¿En qué te ayudo?", "15:00", "¡Buenas tardes! ¿En qué te ayudo?"],
    ["BUEN DÍA", "15:00", "BUENAS TARDES"],
    ["Buenos días, Ana. Te paso el horario.", "15:00", "Buenas tardes, Ana. Te paso el horario."],
    ["Hola, buen día, te escribo por tu consulta.", "21:00", "Hola, buenas noches, te escribo por tu consulta."],
    ["Hola Ana buen día!", "14:00", "Hola Ana buenas tardes!"],
    ["Listo, quedó agendado. Buen día 😊👍", "18:00", "Listo, quedó agendado. Buenas tardes 😊👍"],
    ["Gracias por escribir, buen día, Ana.", "13:00", "Gracias por escribir, buenas tardes, Ana."],
    ["Cualquier cosa me escribís.\nBuen día", "22:00", "Cualquier cosa me escribís.\nBuenas noches"],
    ["Buen día, ¿me pasás tu DNI?", "16:00", "Buenas tardes, ¿me pasás tu DNI?"],
    ["¡Buen día para vos también!", "16:00", "¡Buenas tardes para vos también!"],
    ["Buen dia!", "16:00", "Buenas tardes!"],
    // La despedida unida con «y», y el emoji que corta la oración.
    ["Gracias y buen día!", "19:15", "Gracias y buenas tardes!"],
    ["Saludos y buen día!", "19:15", "Saludos y buenas tardes!"],
    ["Buen día y gracias por escribir.", "19:15", "Buenas tardes y gracias por escribir."],
    ["Ok, buen día y éxitos", "19:15", "Ok, buenas tardes y éxitos"],
    ["Gracias, buen finde y buen día!", "19:15", "Gracias, buen finde y buenas tardes!"],
    ["Todo listo 🙌 buen día", "19:15", "Todo listo 🙌 buenas tardes"],
  ];
  for (const [de, h, a] of casos) {
    const r = corregir(de, h).texto;
    af(r === a, `«${de}» a las ${h}`, r);
  }
}

console.log("── Lo que no es saludo no se toca");
{
  const intactos = [
    "El martes es buen día para retirar.",
    "Te conviene el martes, es buen día.",
    "Para mí, buen día para retirar es el martes.",
    "Si es un buen día de sol, se ve mejor.",
    "Las buenas noches de verano el local cierra más tarde.",
    "Elegí el día que te quede cómodo.",
    "El martes es buen día y el miércoles también.",
    "Para mí, buen día y hora es el martes a la mañana.",
    "¿Mañana es buen día?",
    "Fue un buen día.",
  ];
  for (const t of intactos) {
    const r = corregir(t, "19:15");
    af(r.texto === t && !r.cambios.length, `«${t}»`, r.texto);
  }
}

console.log("── «que tengas (un) buen día» se cambia entero por el deseo de la franja");
{
  const casos: [string, string, string][] = [
    ["Gracias, que tengas un buen día.", "19:15", "Gracias, que tengas una buena tarde."],
    ["Que tengas buen día!", "21:00", "Que tengas una buena noche!"],
    ["Listo. Que tengas buenas noches.", "09:00", "Listo. Que tengas un buen día."],
    ["Que pases un muy buen día 😊", "15:00", "Que pases una buena tarde 😊"],
  ];
  for (const [de, h, a] of casos) {
    const r = corregir(de, h);
    af(r.texto === a && r.cambios.length === 1, `«${de}» a las ${h}`, r);
  }
  af(corregir("Que tengas un buen día.", "10:00").cambios.length === 0, "a la mañana queda como está");
}

console.log("── La config propia del agente (sin tocar el motor)");
{
  const propia: ConfigSaludo = {
    franjas: [
      { nombre: "mañana", desde: "06:00", saludo: "buenos días", deseo: "un lindo día", variantes: ["buen día"] },
      { nombre: "tarde", desde: "12:00", saludo: "buenas tardes", deseo: "una linda tarde" },
      { nombre: "noche", desde: "19:00", saludo: "buenas noches", deseo: "una linda noche" },
    ],
  };
  af(franja("12:00", propia) === "tarde" && franja("05:59", propia) === "noche" && franja("19:00", propia) === "noche", "horas propias");
  af(corregir("Buenas tardes, ¿cómo va?", "07:00", propia).texto === "Buenos días, ¿cómo va?", "saludo propio", corregir("Buenas tardes, ¿cómo va?", "07:00", propia).texto);
  af(corregir("Perfecto, buen día.", "19:15", propia).texto === "Perfecto, buenas noches.", "a las 19:15 ya es de noche para este agente");
  af(corregir("Que tengas un buen día.", "13:00", propia).texto === "Que tengas una linda tarde.", "deseo propio");
  af(lineaDeAhora(ar("19:15"), AR, propia).includes("es de noche: si saludás o te despedís, «buenas noches»"), "y la línea de «# Ahora»");
}

console.log("── En el motor: corrige, sigue y lo anota (nunca frena ni manda respaldo)");
{
  const b = await baseDePrueba();
  const agente = (extra: Partial<DefinicionAgente> = {}): DefinicionAgente => ({
    nombre: "saludo", prompt: "x", herramientas: [], datos: {}, textos: { respaldo: "Perdón, no te lo puedo contestar por acá." }, ...extra,
  });
  let n = 0;
  const turno = async (texto: string, hhmm: string, extra: Partial<DefinicionAgente> = {}, zona?: string) => {
    const modelo = modeloSimulado(() => responder(texto));
    const r = await atenderTurno(agente(extra), { q: b.q, modelo, ahora: () => ar(hhmm), ...(zona ? { zona } : {}) },
      { conversacionId: await abrirConversacion(b.q, "whatsapp", "sal-" + ++n), texto: "gracias!" });
    return { r, sistema: String(modelo.pedidos[0]?.mensajes?.[0]?.content ?? "") };
  };
  const { r, sistema } = await turno("Perfecto, buen día.", "19:15");
  af(r.respuesta === "Perfecto, buenas tardes." && r.fuente === "modelo", "⭐ sale corregido, de primera", r.respuesta);
  af(r.detalle.saludo?.[0]?.de === "buen día" && r.detalle.saludo[0].a === "buenas tardes", "y queda en el registro del turno", r.detalle.saludo);
  af(sistema.includes("19:15 · es de tarde: si saludás o te despedís, «buenas tardes»"), "el modelo recibió la franja en «# Ahora»");
  const m = await turno("Perfecto, buen día.", "10:15");
  af(m.r.respuesta === "Perfecto, buen día." && !m.r.detalle.saludo, "a la mañana pasa tal cual y no anota nada");
  const off = await turno("Perfecto, buen día.", "19:15", { saludo: false });
  af(off.r.respuesta === "Perfecto, buen día." && !off.sistema.includes("es de tarde"), "saludo: false lo apaga");
  // ⭐ La zona del negocio manda: las 19:15 de Argentina son las 23:15 en Madrid y las 16:15 en Ciudad de México.
  const madrid = await turno("Perfecto, buen día.", "19:15", {}, "Europe/Madrid");
  af(madrid.r.respuesta === "Perfecto, buenas noches." && madrid.sistema.includes("23:15 · es de noche"),
    "⭐ con la zona del negocio en Madrid, saluda y fecha con la hora de Madrid", madrid.r.respuesta);
  const mexico = await turno("Buenas noches, ¿en qué te ayudo?", "19:15", {}, "America/Mexico_City");
  af(mexico.r.respuesta === "Buenas tardes, ¿en qué te ayudo?" && mexico.sistema.includes("16:15 · es de tarde"),
    "y en Ciudad de México, con la de allí", mexico.r.respuesta);
  await b.cerrar();
}

console.log("── La zona sale de la configuración del negocio (AGENTE_ZONA), no de una fija");
{
  af(zonaDelProyecto({ AGENTE_ZONA: "America/Mexico_City" }) === "America/Mexico_City", "la zona configurada es la que se usa");
  af(zonaDelProyecto({ AGENTE_ZONA: "  Europe/Madrid " }) === "Europe/Madrid", "sin espacios de más");
  af(zonaDelProyecto({}) === ZONA_POR_DEFECTO && revisarZona({}).alerta === null, "vacía: la de respaldo, sin alerta");
  const mal = revisarZona({ AGENTE_ZONA: "America/Ciudad_Inventada" });
  af(mal.zona === ZONA_POR_DEFECTO && !!mal.alerta?.includes("America/Ciudad_Inventada"),
    "⭐ mal escrita: no tira el agente, usa la de respaldo y deja la alerta que la nombra", mal);
  // Todo lo que usa la hora del negocio lee la MISMA zona: el motor (vía las dependencias) y los envíos.
  const env = { AGENTE_ZONA: "America/Bogota", MANYCHAT_TOKEN: "prueba" };
  af(dependenciasDelProyecto(env).zona === "America/Bogota", "⭐ dependenciasDelProyecto le pasa al motor la zona configurada");
  af(opcionesEnviosDelProyecto(async () => [], env)?.horario?.zona === "America/Bogota", "y los envíos programados, la misma");
}

fin("estandar-saludo");
