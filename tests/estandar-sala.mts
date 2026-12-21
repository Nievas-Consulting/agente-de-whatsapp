/**
 * La sala de prueba, sin navegador: token propio, tope de gasto, conversación de prueba, detalle.
 *
 *   npx tsx tests/estandar-sala.mts
 *
 * ⚠️ Esto NO reemplaza abrir la sala (el método: "Verificar la sala es ABRIRLA, con y sin ?detalle=1";
 * 44 asserts en verde y el saludo igual salía duplicado en pantalla). Prueba la parte del servidor.
 */
import { baseDePrueba, contador } from "./estandar/base-de-prueba.mts";
import { llamar, modeloSimulado, responder, resultados } from "./estandar/modelo-simulado.mts";
import { consumoDeLaSala, reiniciarSala, salaHabilitada, turnoDeLaSala } from "../lib/agente/estandar/sala";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "../lib/agente/estandar/ejemplo/tienda";

const { af, fin } = contador();
const b = await baseDePrueba();
const q = b.q;
const reales: unknown[] = [];
const agente = agenteTienda({ catalogo: async () => CATALOGO_DE_EJEMPLO, registrarPedido: async (p) => { reales.push(p); return { id: "REAL" }; } });

console.log("── El token de la sala es propio");
{
  process.env.AGENTE_TOKEN = "token-del-webhook-0001";
  process.env.SALA_TOKEN = "token-de-la-sala-0002";
  af(salaHabilitada("token-de-la-sala-0002"), "con su token, abre");
  af(!salaHabilitada("token-del-webhook-0001"), "⭐ el token del webhook NO abre la sala");
  af(!salaHabilitada("") && !salaHabilitada(undefined), "sin token, no");
  process.env.SALA_TOKEN = "token-del-webhook-0001";
  af(!salaHabilitada("token-del-webhook-0001"), "⭐ si alguien los pone iguales, la sala queda apagada");
  delete process.env.SALA_TOKEN;
  af(!salaHabilitada("cualquiera"), "sin SALA_TOKEN configurado, apagada");
}

console.log("── Un turno de sala: conversación de prueba, detalle completo, nada real");
{
  let id = 0;
  const modelo = modeloSimulado((p, paso) => {
    if (!id) {
      if (paso === 0) return [llamar("anotar_dato", { dato: "nombre", valor: "Ana" }), llamar("anotar_dato", { dato: "direccion", valor: "Calle 1" })];
      if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 1 });
      id = resultados(p)[2].operacion_id;
      return responder(`Te anoto ${resultados(p)[2].resumen}, ¿va?`, { confirma: [id] });
    }
    if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
    return responder(`Listo, pedido ${resultados(p)[0].evidencia.pedido_id}.`, { afirma: [id] });
  });
  const dep = { q, modelo };
  const t1 = await turnoDeLaSala(agente, dep, { sesion: "sesion-0001", texto: "quiero una yerba, soy Ana, Calle 1" });
  const t2 = await turnoDeLaSala(agente, dep, { sesion: "sesion-0001", texto: "sí" });
  if ("error" in t1 || "error" in t2) throw new Error("turno de sala falló");
  af(t2.respuesta.startsWith("Listo, pedido PRUEBA-"), "⭐ el pedido de la sala es de prueba", t2.respuesta);
  af(reales.length === 0, "y no tocó el sistema del negocio", reales);
  const [c] = await q(`SELECT es_prueba, canal FROM ag_conversaciones WHERE contacto_ref = 'sesion-0001'`);
  af(c!.es_prueba === true && c!.canal === "sala", "la conversación nace de prueba", c);
  af(t1.detalle.herramientas.length === 3 && t1.detalle.operaciones[0]?.estado === "pendiente", "detalle: herramientas y operación pendiente del turno", t1.detalle);
  af(t2.detalle.operaciones[0]?.estado === "ejecutada" && (t2.detalle.operaciones[0]?.evidencia as any)?.prueba, "detalle: la operación confirmada en ESTE turno, con evidencia", t2.detalle.operaciones);
  af(t2.detalle.verificacion[0]?.ok && t2.detalle.consumo.tokens_entrada === 200, "detalle: verificación y consumo", t2.detalle);
}

console.log("── Empezar de nuevo");
{
  await reiniciarSala(q, "sesion-0001");
  const [c] = await q(`SELECT estado FROM ag_conversaciones WHERE contacto_ref = 'sesion-0001'`);
  af(c!.estado === "cerrada", "la conversación vieja queda cerrada (para mirarla después)", c);
}

console.log("── El tope de gasto propio");
{
  process.env.SALA_TOPE_TOKENS_DIA = "500";
  const consumo = await consumoDeLaSala(q);
  af(consumo.tokens > 0, "cuenta lo gastado hoy por la sala", consumo);
  const modelo = modeloSimulado(() => responder("hola"));
  for (let i = 0; i < 5; i++) await turnoDeLaSala(agente, { q, modelo }, { sesion: "sesion-0002", texto: "hola" });
  const r = await turnoDeLaSala(agente, { q, modelo }, { sesion: "sesion-0002", texto: "hola" });
  af("error" in r && r.status === 429, "⭐ pasado el tope, la sala deja de llamar al modelo", r);
  delete process.env.SALA_TOPE_TOKENS_DIA;
  // Con precios configurados, el tope que manda es el de USD (default 2) y los tokens son red alta.
  process.env.AGENTE_PRECIO_ENTRADA_USD_M = "1000";
  process.env.AGENTE_PRECIO_SALIDA_USD_M = "1000";
  const conPrecio = await consumoDeLaSala(q);
  af(conPrecio.topeUsd === 2 && conPrecio.topeTokens === 12_000_000, "⭐ con precio, el tope es en USD y los tokens quedan como red", conPrecio);
  for (let i = 0; i < 20; i++) await turnoDeLaSala(agente, { q, modelo }, { sesion: "sesion-0003", texto: "hola" });
  const caro = await turnoDeLaSala(agente, { q, modelo }, { sesion: "sesion-0003", texto: "hola" });
  af("error" in caro && caro.status === 429, "⭐ el tope en USD frena la sala aunque los tokens estén lejos", caro);
  process.env.SALA_TOPE_USD_DIA_TEMPORAL = "1000";
  const temporal = await turnoDeLaSala(agente, { q, modelo }, { sesion: "sesion-0003", texto: "hola" });
  af(!("error" in temporal), "la variable temporal lo sube mientras dura la verificación", temporal);
  delete process.env.SALA_TOPE_USD_DIA_TEMPORAL;
  delete process.env.AGENTE_PRECIO_ENTRADA_USD_M;
  delete process.env.AGENTE_PRECIO_SALIDA_USD_M;
  const mala = await turnoDeLaSala(agente, { q, modelo }, { sesion: "x", texto: "hola" });
  af("error" in mala && mala.status === 400, "una sesión con forma rara se rechaza");
}

await b.cerrar();
fin("estandar-sala");
