/**
 * EL FRENO CONECTADO DE FÁBRICA: lo que sale por ManyChat pasa por el freno, de punta a punta, sin red y sin claves.
 *
 *   npx tsx tests/freno-conectado.mts
 *
 * Un ManyChat de mentira cuenta cada POST que le llega. Se prueba:
 *   · que un envío bloqueado NO llega a ManyChat y que uno permitido SÍ;
 *   · el modo prueba (nace encendido), el interruptor general y el tope del día (frena y avisa una vez);
 *   · que si la base no contesta, no sale nada;
 *   · que no hay una segunda puerta: ningún archivo de la app llama a la API de envío de ManyChat por fuera.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { contador } from "./estandar/base-de-prueba.mts";
import { clienteManyChat, enviarPorManyChat } from "../lib/agente/estandar/canal-manychat";
import { abrirConversacion } from "../lib/agente/estandar/estado";
import { cambiarControl, estadoDelFreno, habilitado, puertaConFreno, type AvisoDelFreno } from "../lib/agente/estandar/freno";
import type { Consulta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const raiz = fileURLToPath(new URL("..", import.meta.url));
const db = new PGlite();
for (const f of ["004_agente_estandar.sql", "005_agente_produccion.sql", "006_freno_envios.sql"]) await db.exec(readFileSync(path.join(raiz, "db", f), "utf8"));
const q: Consulta = async (sql, params = []) => (await db.query(sql, params as any[])).rows as any;

// ManyChat de mentira: cuenta los envíos y contesta lo que se le diga.
let envios: { url: string; body: any }[] = [];
let contestar: () => Response | Promise<Response> = () => new Response(JSON.stringify({ status: "success" }), { status: 200 });
const fetchFalso = (async (url: string, init: any) => {
  if (/\/fb\/sending\//.test(url)) envios.push({ url, body: JSON.parse(init.body) });
  return contestar();
}) as any;
const avisos: AvisoDelFreno[] = [];
const mc = clienteManyChat({ token: "x", fetch: fetchFalso, puerta: puertaConFreno(q, { avisar: async (a) => { avisos.push(a); } }) });
const salieron = () => envios.length;

console.log("── Modo prueba: nace encendido, solo los contactos de prueba");
{
  const e = await estadoDelFreno(q);
  af(e.envios_encendidos && e.modo_prueba && e.tope_dia_total === 200, "de fábrica: encendido, en modo prueba, tope 200", e);
  af((await mc.mandarTexto("sub-1", "Hola, ¿en qué te ayudo?")) === false && salieron() === 0, "⭐ a alguien que no es de prueba: BLOQUEADO, no llega a ManyChat");
  // El dueño agrega su teléfono; la charla de ManyChat lo conoce por su subscriber_id.
  await abrirConversacion(q, "whatsapp", "5491122334455", { suscriptorRef: "sub-1" });
  await cambiarControl(q, { agregarPrueba: "+54 9 11 2233-4455" });
  af((await mc.mandarTexto("sub-1", "Hola, ¿en qué te ayudo?")) === true && salieron() === 1, "⭐ al contacto de prueba (por su teléfono, escrito de otra forma): PERMITIDO, llega una vez");
  af(envios[0].body.subscriber_id === "sub-1" && envios[0].body.data.content.messages[0].text === "Hola, ¿en qué te ayudo?", "lo que llegó es el mensaje, al suscriptor correcto");
  af(await habilitado(q, ["otro", "+1 555 000 0000"]) === "freno_modo_prueba", "un desconocido sigue fuera");
}

console.log("── El freno de siempre, ahora conectado: el mismo texto otra vez no sale");
{
  af((await mc.mandarTexto("sub-1", "Hola, ¿en qué te ayudo?")) === false && salieron() === 1, "⭐ el mismo texto sin que la persona escriba: BLOQUEADO");
  const r = await q<{ estado: string; n: number }>(`SELECT estado, count(*)::int AS n FROM ag_freno_envios WHERE persona = 'sub-1' GROUP BY 1 ORDER BY 1`);
  af(r.some((x) => x.estado === "enviado" && x.n === 1) && r.some((x) => x.estado === "bloqueado"), "queda registrado: 1 enviado, 1 bloqueado", r);
  // un seguimiento programado sale por la misma puerta
  const [c] = await q<{ id: number }>(`SELECT id FROM ag_conversaciones WHERE suscriptor_ref = 'sub-1'`);
  const enviar = enviarPorManyChat(q, mc);
  const r1 = await enviar({ id: 1, conversacion_id: c!.id, texto: "¿Pudiste ver el presupuesto?", datos: {} } as any, { claveIdempotencia: "a" });
  const r2 = await enviar({ id: 2, conversacion_id: c!.id, texto: "¿Pudiste ver el presupuesto?", datos: {} } as any, { claveIdempotencia: "b" });
  af(r1.ok && !r2.ok && salieron() === 2, "⭐ el seguimiento repetido (dos corridas) sale UNA vez", { r1, r2 });
}

console.log("── Interruptor general: apaga todo sin desplegar");
{
  await cambiarControl(q, { envios: "apagar" });
  af((await mc.mandarTexto("sub-1", "Texto nuevo que sí podría salir")) === false && salieron() === 2, "⭐ apagado: no sale nada, ni al contacto de prueba");
  af(await habilitado(q, ["sub-1"]) === "freno_apagado", "la entrada también lo ve (no gasta en el modelo)");
  af(!avisos.some((a) => a.motivo === "freno_apagado"), "apagar es una decisión del dueño: no dispara alertas", avisos);
  await cambiarControl(q, { envios: "encender" });
  af((await mc.mandarTexto("sub-1", "Texto nuevo que sí podría salir")) === true && salieron() === 3, "encendido de nuevo: sale");
}

console.log("── Modo prueba: apagarlo pide confirmar y dice en llano qué pasa");
{
  const sin = await cambiarControl(q, { modoPrueba: "apagar" });
  af(!!sin.falta_confirmar && /TODAS las personas/.test(sin.falta_confirmar) && (await estadoDelFreno(q)).modo_prueba, "sin confirmo=si: explica y NO lo apaga", sin);
  const con = await cambiarControl(q, { modoPrueba: "apagar", confirmo: true });
  af(!(await estadoDelFreno(q)).modo_prueba && con.hecho.length === 1, "con confirmo=si: abierto a todos");
  af((await mc.mandarTexto("sub-2", "Bienvenida")) === true && salieron() === 4, "abierto: le llega a alguien que no era de prueba");
}

console.log("── Tope del día del negocio entero: frena y avisa (una vez)");
{
  await cambiarControl(q, { topeDia: 6 });
  // ya salieron 4 a clientes en 24 h; quedan 2
  af(await mc.mandarTexto("sub-3", "Uno"), "5.º del día sale");
  af(await mc.mandarTexto("sub-4", "Dos"), "6.º del día sale");
  af((await mc.mandarTexto("sub-5", "Tres")) === false && salieron() === 6, "⭐ el 7.º, a otra persona: BLOQUEADO por el tope del día");
  const deTope = () => avisos.filter((a) => a.motivo === "freno_tope_dia_total").length;
  af(deTope() === 1, "⭐ avisa al equipo, no falla en silencio", avisos);
  af((await mc.mandarTexto("sub-6", "Cuatro")) === false && deTope() === 1, "el 8.º tampoco sale, y no repite el aviso");
  const e = await estadoDelFreno(q);
  af(e.alertas.some((a) => /tope del día/.test(a)), "la salud lo muestra como alerta", e.alertas);
  await cambiarControl(q, { topeDia: 200 });
  af(await mc.mandarTexto("sub-6", "Cuatro"), "subido el tope: sale");
}

console.log("── Lo que contestó ManyChat se anota bien");
{
  contestar = () => new Response(JSON.stringify({ status: "error", message: "fuera de la ventana" }), { status: 200 });
  af((await mc.mandarTexto("sub-7", "Rechazado")) === false, "200 con error = no salió");
  contestar = () => { throw new Error("timeout"); };
  af((await mc.mandarTexto("sub-8", "Sin respuesta")) === false, "timeout = no se sabe");
  contestar = () => new Response(JSON.stringify({ status: "success" }), { status: 200 });
  const r = await q<{ persona: string; estado: string }>(`SELECT persona, estado FROM ag_freno_envios WHERE persona IN ('sub-7','sub-8') ORDER BY persona`);
  af(r[0]?.estado === "fallo" && r[1]?.estado === "incierto", "rechazo → fallo (admite un reintento) · timeout → incierto (no se repite)", r);
  const antes = salieron();
  af((await mc.mandarTexto("sub-8", "Sin respuesta")) === false && salieron() === antes, "⭐ lo incierto no se reintenta: pudo haber salido");
}

console.log("── Si la base no contesta, no sale nada");
{
  const caida: Consulta = async () => { throw new Error("conexión rechazada"); };
  const mc2 = clienteManyChat({ token: "x", fetch: fetchFalso, puerta: puertaConFreno(caida) });
  const antes = salieron();
  af((await mc2.mandarTexto("sub-9", "Hola")) === false && salieron() === antes, "⭐ falla cerrado: sin freno, no se manda");
}

console.log("── Una sola puerta: nada de la app llama a la API de envío por fuera");
{
  const archivos: string[] = [];
  const recorrer = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = path.join(d, n);
      if (statSync(p).isDirectory()) { if (n !== "node_modules" && !n.startsWith(".")) recorrer(p); }
      else if (/\.(ts|tsx|mts|mjs|cjs|js|json)$/.test(n)) archivos.push(p);
    }
  };
  for (const d of ["lib", "app", "scripts", "n8n"]) recorrer(path.join(raiz, d));
  const rel = (p: string) => path.relative(raiz, p).replace(/\\/g, "/");
  const envia = /fb\/sending|sendContent|sendFlow|sendWhatsAppTemplate|graph\.facebook\.com[^"'`\s]*\/messages/;
  // el código, sin los comentarios (que nombran la API para explicarla)
  const codigo = (p: string) => readFileSync(p, "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n");
  // revisar-flujos.mjs nombra la API para DETECTARLA en los flujos exportados: no manda nada.
  const detectores = ["lib/agente/estandar/canal-manychat.ts", "scripts/revisar-flujos.mjs"];
  const fuera = archivos.filter((p) => envia.test(codigo(p)) && !detectores.includes(rel(p)));
  af(!/\bfetch\s*\(/.test(codigo(path.join(raiz, "scripts/revisar-flujos.mjs"))), "el detector de flujos no hace ningún pedido a la red");
  af(fuera.length === 0, "⭐ solo canal-manychat.ts conoce la API de envío", fuera.map(rel));
  const canal = readFileSync(path.join(raiz, "lib/agente/estandar/canal-manychat.ts"), "utf8");
  const lineas = canal.split("\n").filter((l) => /"\/fb\/sending\//.test(l));
  af(lineas.length === 2 && lineas.every((l) => /salir\(/.test(l)), "⭐ y adentro, cada envío va por `salir` (la puerta)", lineas);
  const crea = archivos.filter((p) => /clienteManyChat\(\{/.test(codigo(p))).map(rel);
  af(crea.length === 1 && crea[0] === "lib/agente/estandar/proyecto.ts", "el cliente de ManyChat se arma en un solo lugar (con el freno)", crea);
  const sinFreno = archivos.filter((p) => /puertaSinFrenoSoloParaTests/.test(codigo(p))).map(rel);
  af(sinFreno.length === 1 && sinFreno[0] === "lib/agente/estandar/freno.ts", "la puerta sin freno solo la usan los tests", sinFreno);
}

await db.close();
fin("freno conectado");
