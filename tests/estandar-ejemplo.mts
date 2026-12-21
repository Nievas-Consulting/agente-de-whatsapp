/**
 * El agente de ejemplo (la tienda): las reglas que viven en SUS herramientas.
 *
 *   npx tsx tests/estandar-ejemplo.mts
 *
 * Es el molde de los tests que escribe cada cliente para sus herramientas: se prueba la regla
 * adentro de la herramienta, no lo que el prompt pide.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { abrirConversacion, anotarHecho, hechosVigentes } from "../lib/agente/estandar/estado";
import { atenderTurno } from "../lib/agente/estandar/motor";
import { resolverPorNombre } from "../lib/agente/estandar/herramientas";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "../lib/agente/estandar/ejemplo/tienda";
import type { ContextoHerramienta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;
const registrados: unknown[] = [];
const agente = agenteTienda({
  catalogo: async () => CATALOGO_DE_EJEMPLO,
  registrarPedido: async (p) => { registrados.push(p); return { id: "P-" + registrados.length }; },
});
const h = (n: string) => agente.herramientas.find((x) => x.nombre === n)!;

async function ctx(esPrueba = false): Promise<ContextoHerramienta> {
  const c = await abrirConversacion(q, esPrueba ? "sala" : "whatsapp", "ej-" + Math.random(), { esPrueba });
  await anotarHecho(q, c, null, "nombre", "Ana", "dicho");
  await anotarHecho(q, c, null, "direccion", "Calle 1", "dicho");
  return { q, conversacionId: c, turnoId: 1, canal: "whatsapp", esPrueba, hechos: await hechosVigentes(q, c), ahora: new Date() };
}

console.log("── consultar_precio dice su alcance");
{
  const r = await h("consultar_precio").ejecutar({ producto: "Yerba" }, await ctx());
  af(r.ok && r.datos?.precio === 3200 && r.datos?.unidad, "encuentra sin importar mayúsculas, con unidad (un precio sin unidad no es un precio)", r.datos);
  const no = await h("consultar_precio").ejecutar({ producto: "harina" }, await ctx());
  af(no.ok && no.datos?.encontrado === false && no.datos?.alcance === "catálogo completo" && Array.isArray(no.datos?.hay),
    "⭐ 'no está' dice qué consultó y sobre qué alcance, para que el modelo no niegue lo que existe", no.datos);
}

console.log("── El modelo nombra, el código resuelve");
{
  const cat = [{ nombre: "Farol 2000m" }, { nombre: "Farol 2000mt" }, { nombre: "Farol 3000" }, { nombre: "Villa Devoto" }];
  const nom = (x: { nombre: string }) => x.nombre;
  const uno = resolverPorNombre("farol 2000m", cat, nom);
  af(uno.estado === "uno" && uno.item.nombre === "Farol 2000m", "⭐ la palabra entera manda: '2000m' es el 2000m aunque exista el 2000mt", uno);
  const varios = resolverPorNombre("farol 2000", cat, nom);
  af(varios.estado === "varios" && varios.opciones.length === 2, "⭐ '2000' a secas son dos: se pregunta, no se elige", varios);
  const faroles = resolverPorNombre("farol", cat, nom);
  af(faroles.estado === "varios" && faroles.opciones.length === 3, "un nombre genérico trae todas las opciones", faroles);
  const calif = resolverPorNombre("Villa Devoto, CABA", cat, nom);
  af(calif.estado === "uno", "⭐ antes de decir 'no está' se prueba sin los calificadores de después de la coma", calif);
  const nada = resolverPorNombre("lámpara", cat, nom, { alcance: "catálogo completo" });
  af(nada.estado === "ninguno" && nada.alcance === "catálogo completo", "lo que no está dice sobre qué se buscó", nada);
  // ⭐ Batería común (E15): el plural y las palabras de más, con reglas del idioma (no una lista del negocio).
  const n2 = (x: { nombre: string }) => x.nombre;
  const yerbas = resolverPorNombre("yerbas", CATALOGO_DE_EJEMPLO, n2);
  af(yerbas.estado === "uno" && yerbas.item.nombre === "yerba", "⭐ «yerbas» es la yerba (plural -s)", yerbas);
  const aceites = resolverPorNombre("aceites", CATALOGO_DE_EJEMPLO, n2);
  af(aceites.estado === "uno" && aceites.item.nombre === "aceite", "⭐ «aceites» es el aceite (plural de una palabra en -e)", aceites);
  const mate = resolverPorNombre("yerba mate", CATALOGO_DE_EJEMPLO, n2);
  af(mate.estado === "uno" && mate.item.nombre === "yerba", "⭐ «yerba mate» es la yerba: el nombre del catálogo está entero en lo buscado", mate);
  const luces = resolverPorNombre("luces led", [{ nombre: "Luz LED" }, { nombre: "Lámpara" }], n2);
  af(luces.estado === "uno", "plural -ces → -z, de los dos lados", luces);
  const dosMates = resolverPorNombre("yerba mate", [{ nombre: "yerba" }, { nombre: "mate" }], n2);
  af(dosMates.estado === "varios", "si lo buscado contiene dos registros distintos, se pregunta, no se elige", dosMates);
  const masLargo = resolverPorNombre("yerba mate suave grande", [{ nombre: "yerba" }, { nombre: "yerba suave" }], n2);
  af(masLargo.estado === "uno" && masLargo.item.nombre === "yerba suave", "entre los contenidos gana el que más palabras cubre", masLargo);
  const sigueNada = resolverPorNombre("salames", CATALOGO_DE_EJEMPLO, n2);
  af(sigueNada.estado === "ninguno", "lo que no está sigue sin estar (el plural no inventa)", sigueNada);
  const t = agenteTienda({ catalogo: async () => [...CATALOGO_DE_EJEMPLO, { nombre: "yerba mate", precio: 4000, stock: 5, unidad: "kg" }], registrarPedido: async () => ({ id: "x" }) });
  const pr = await t.herramientas.find((x) => x.nombre === "consultar_precio")!.ejecutar({ producto: "yerb" }, await ctx());
  af(pr.datos?.encontrado === false && Array.isArray(pr.datos?.varios) && /no elijas/.test(String(pr.datos?.que_hacer)), "⭐ la herramienta devuelve las opciones y la consigna de preguntar", pr.datos);
}

console.log("── registrar_pedido: la regla adentro");
{
  const reg = h("registrar_pedido");
  const c = await ctx();
  const cumple = async (a: any, cx: ContextoHerramienta) => Promise.all((reg.requisitos ?? []).map((r) => r.cumple(a, cx)));
  af((await cumple({ producto: "yerba", cantidad: 2 }, c)).every(Boolean), "con nombre, dirección y stock: se puede");
  af(!(await cumple({ producto: "aceite", cantidad: 5 }, c)).every(Boolean), "⭐ sin stock suficiente no se ofrece el resumen");
  af(!(await cumple({ producto: "fideos", cantidad: 1 }, c)).every(Boolean), "stock cero, tampoco");
  const sinDatos = { ...c, hechos: {} };
  af(!(await cumple({ producto: "yerba", cantidad: 1 }, sinDatos)).every(Boolean), "sin nombre ni dirección no se puede");
  const resumen = await reg.resumen!({ producto: "YERBA", cantidad: 2 }, c);
  af(reg.requiereConfirmacion === true && resumen.includes("Calle 1"), "pide confirmación y el resumen nombra lo que se va a ejecutar");
  af(resumen.includes("2 de yerba ($6.400)"), "⭐ el resumen lo arma el código: el nombre del catálogo y el total calculado, no lo que escribió el modelo", resumen);
  const r = await reg.ejecutar({ producto: "yerba", cantidad: 2 }, c);
  af(r.ok && r.evidencia?.pedido_id === "P-1" && r.datos?.total === 6400 && registrados.length === 1, "ejecuta con evidencia y total calculado por el código", r);
  af(r.textos?.includes("condiciones_envio"), "pide pegar el texto literal de las condiciones");
}

console.log("── En la sala de prueba no se escribe en el sistema del negocio");
{
  const antes = registrados.length;
  const r = await h("registrar_pedido").ejecutar({ producto: "yerba", cantidad: 1 }, await ctx(true));
  af(r.ok && r.evidencia?.prueba === true && registrados.length === antes, "⭐ evidencia marcada de prueba, cero pedidos reales", r.evidencia);
}

console.log("── El control de precios: ningún $ que no salió de una consulta");
{
  const c = await abrirConversacion(q, "whatsapp", "precios");
  const m = modeloSimulado((p, paso) => {
    if (paso === 0) return llamar("consultar_precio", { producto: "yerba" });
    if (paso === 1) return responder("La yerba sale $3000.");
    return responder(`La yerba sale $${resultados(p)[0].datos.precio}, y dos te salen $6.400.`);
  });
  const r = await atenderTurno(agente, { q, modelo: m }, { conversacionId: c, texto: "precio yerba?" });
  af(r.detalle.verificacion[0]!.motivos[0]?.includes("$3000"), "⭐ el precio inventado se ataja", r.detalle.verificacion[0]);
  af(r.fuente === "reescrita" && r.respuesta.includes("$3200") && r.respuesta.includes("$6.400"), "el consultado y su total pasan", r.respuesta);
}

console.log("── Los textos de respaldo del ejemplo: ninguno le pide a la persona que reescriba");
{
  const respaldos = Object.entries(agente.textos).filter(([k]) => k.startsWith("respaldo"));
  af(respaldos.length >= 3 && respaldos.every(([, t]) => !/escrib[ií]|de nuevo|otra forma|reformul/i.test(t.replace(/te escribe por acá/, ""))),
    "⭐ ningún respaldo dice 'escribime de nuevo'", respaldos);
}

await b.cerrar();
fin("estandar-ejemplo");
