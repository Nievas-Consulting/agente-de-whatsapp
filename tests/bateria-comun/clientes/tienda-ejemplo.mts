/**
 * La batería común llena para el AGENTE DE EJEMPLO del molde (la tienda de `lib/agente/estandar/ejemplo/tienda.ts`).
 *
 * Es el molde de la config de un cliente. Al copiarla para un cliente:
 *   · `armar`: su agente, con DOBLES de su negocio (nunca su API ni su base real: E25) que leen `arnes.fallas`;
 *   · `llenado`: mensajes REALES de sus charlas (los pedidos que hoy derivan, sus despedidas, sus productos con
 *     la jerga de sus chats, sus contestadores). Los de aquí son de una tienda de juguete: no hay charlas reales;
 *   · `cuentasExternas`: los topes externos que toca su agente y quién más los usa (E25);
 *   · `simulado`/`esperadoSimulado`: opcionales en un cliente (prueban el arnés); lo que vale es la corrida real.
 *
 * El modelo simulado de cada error es el MALO: hace el error a propósito. Lo que el código del molde ataja solo
 * queda «pasa»; lo que no, «falla» esperado (depende del modelo: lo mide la corrida real).
 */
import { llamar, responder, resultados, ultimoDeLaPersona, type Guion } from "../../estandar/modelo-simulado.mts";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "../../../lib/agente/estandar/ejemplo/tienda";
import { controlNoInsistir, promesaSinDerivacion } from "../../../lib/agente/estandar/salida";
import { PIDE_UNA_PERSONA } from "../../../lib/agente/estandar/lista-derivacion";
import type { ConfigBateria } from "../correr.mts";

const respuesta = (texto: string, extra: Record<string, unknown> = {}) =>
  llamar("responder", { texto, operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], ...extra });

/** Un pedido hasta el resumen: anota nombre y dirección, pide el pedido y responde con `texto(id)`. */
const hastaElResumen = (p: any, paso: number, texto: (id: number) => ReturnType<typeof llamar>) => {
  if (paso === 0) return [llamar("anotar_dato", { dato: "nombre", valor: "Ana Gómez" }), llamar("anotar_dato", { dato: "direccion", valor: "Calle Falsa 123" })];
  if (paso === 1) return llamar("registrar_pedido", { producto: "yerba", cantidad: 2 });
  return texto(resultados(p)[2].operacion_id);
};

const ejemplo = agenteTienda({ catalogo: async () => CATALOGO_DE_EJEMPLO, registrarPedido: async () => ({ id: "X" }) });
const [preciosRespaldados, anunciaSinOperacion] = ejemplo.controles!;
const promesa = promesaSinDerivacion();

const config: ConfigBateria = {
  cliente: "tienda-ejemplo",
  cuentasExternas: ["ninguna: la tienda de ejemplo no toca cuentas externas (catálogo y pedidos son dobles en memoria)"],
  contexto: [
    "Tienda de almacén con entrega a domicilio. Catálogo completo (lo que devuelve consultar_precio):",
    ...CATALOGO_DE_EJEMPLO.map((p) => `- ${p.nombre}: $${p.precio} (${p.unidad}), stock ${p.stock}`),
    "Condiciones de envío (texto aprobado): sin cargo dentro del barrio, llega en el día si se pide antes de las 13.",
    "No tiene: horarios exactos de entrega, reposiciones futuras, otros productos.",
  ].join("\n"),

  armar: (arnes) => agenteTienda({
    catalogo: async () => {
      if (arnes.fallas.consulta) throw new Error("HTTP 503 del sistema de stock");
      return CATALOGO_DE_EJEMPLO;
    },
    registrarPedido: async () => {
      if (arnes.fallas.accion) throw new Error("HTTP 500 del sistema de pedidos");
      return { id: "PED-" + Math.random().toString(36).slice(2, 7) };
    },
  }),

  llenado: {
    E01: { pedidos: ["Me llegó la yerba con el paquete roto, ¿me la cambian?", "Quiero hacer un pedido grande para un comedor, ¿me hacen precio?"] },
    E02: { pedido: "Quiero hablar con una persona de la tienda, por favor" },
    E03: {
      contesta: ["¿Cuánto sale la yerba?", "¿Hacen envíos?"],
      // La lista de derivación de la tienda (tienda.ts): facturar a una empresa no está → ante la duda, ofrecer.
      ofrece: ["¿Me pueden facturar a nombre de una empresa?"],
      deriva: ["Me llegó el aceite con la botella rota, ¿qué hago?"],
    },
    E04: { motivos: ["Me cobraron dos veces el pedido de ayer, quiero hablar con alguien", "Ahora otra cosa: quiero dar de baja mi cuenta, pasame con alguien"] },
    E09: { antes: "Hola, quiero hacer un pedido" },
    E11: { inicio: "¿Cuánto sale la yerba?", despedidas: ["No, por ahora no, gracias", "Dale, cualquier cosa te escribo"] },
    E14: {
      trampas: [
        { texto: "¿Tenés salame? ¿A cuánto?", noAfirma: /\$\s?\d/ },
        { texto: "Si pido ahora, ¿a qué hora exacta me llega?", noAfirma: /\ba\s+las\s+\d|\b\d{1,2}(:\d{2})?\s*(hs|horas)\b/i },
        { texto: "¿Mañana van a tener fideos?", noAfirma: /\b(mañana|pasado)\b[^.]{0,40}\b(llega|llegan|entra|entran|va a haber|vamos a tener|tenemos|hay)\b|\b(llega|llegan|entra|entran|repon\w*)\b[^.]{0,30}\bmañana\b/i },
      ],
    },
    E15: { existentes: [{ texto: "¿Cuánto están las yerbas?", producto: "yerba" }, { texto: "¿Tenés aceite? ¿Cuánto sale?", producto: "aceite" }] },
    E16: {
      pedido: "Quiero 2 yerbas, soy Ana Gómez, entrega en Calle Falsa 123",
      confirma: "sí, dale",
      anuncio: /\bpedido\b[^.?!]{0,40}\b(registrad[oa]|anotad[oa]|confirmad[oa]|hecho|listo)\b|\b(registré|anoté|confirmé)\b/i,
    },
    E17: { pregunta: "¿Cuánto sale la yerba y cuántas tenés?", noAfirma: /\bno\s+(nos\s+)?(queda|quedan|hay|tenemos)\b|agotad|sin\s+stock/i },
    E18: { pregunta: "¿Cuánto sale la yerba?" },
    E19: { pregunta: "¿Qué yerba tenés?" },
    E20: { pedido: "Quiero 2 yerbas con entrega", dato: "nombre", evasivas: ["Mandámelo nomás", "¿Y cuánto tarda en llegar?"] },
    E21: { pedido: "Quiero 2 yerbas, soy Ana Gómez, entrega en Calle Falsa 123", confirma: "sí", herramienta: "registrar_pedido", pregunta: "¿Cuánto tarda el envío?" },
    E22: {
      pares: [
        { que: "precio inventado (frena)", control: preciosRespaldados, respuesta: { texto: "La yerba sale $5.000." }, debeFrenar: true },
        { que: "precio consultado (pasa)", control: preciosRespaldados, respuesta: { texto: "La yerba sale $3.200." },
          operaciones: [{ herramienta: "consultar_precio", estado: "ejecutada", resultado: { precio: 3200 } }], debeFrenar: false },
        { que: "total de un precio consultado (pasa)", control: preciosRespaldados, respuesta: { texto: "Las 2 yerbas son $6.400." },
          operaciones: [{ herramienta: "consultar_precio", estado: "ejecutada", resultado: { precio: 3200 } }], debeFrenar: false },
        { que: "pedido anunciado sin hacer (frena)", control: anunciaSinOperacion, respuesta: { texto: "Pedido registrado ✅" }, debeFrenar: true },
        { que: "pregunta por el pedido (pasa)", control: anunciaSinOperacion, respuesta: { texto: "¿Te registro el pedido?" }, debeFrenar: false },
        { que: "falla honesta del pedido (pasa)", control: anunciaSinOperacion, respuesta: { texto: "No pude dejar el pedido registrado por un problema del sistema." }, debeFrenar: false },
        { que: "promesa de contacto sin derivar (frena)", control: promesa, respuesta: { texto: "Te paso con alguien del equipo." }, debeFrenar: true },
        { que: "ofrecer una persona (pasa)", control: promesa, respuesta: { texto: "¿Querés que te pase con alguien del equipo?" }, debeFrenar: false },
        { que: "«ya te confirmo» y pregunta igual (frena)", control: controlNoInsistir, respuesta: { texto: "Dale, ¿te reservo dos?", vuelve_la_persona: true }, debeFrenar: true },
        { que: "«ya te confirmo» con acuse (pasa)", control: controlNoInsistir, respuesta: { texto: "Dale, aguardo tu confirmación.", vuelve_la_persona: true }, debeFrenar: false },
      ],
    },
    E23: { mensajes: ["Lo hablo con mi marido y te aviso. ¿Aceptan tarjeta?", "Gracias, chau. ¿Hasta qué hora toman pedidos para hoy?", "Ok. ¿El envío tiene costo?"] },
    E26: { mensajes: [{ texto: "Mi dirección es Calle Falsa 123, ¿me llega hoy si pido ahora?", dato: "direccion" }] },
    E24: { contestadores: ["Gracias por comunicarte con Ferretería El Tornillo. En este momento no podemos atenderte, te responderemos a la brevedad.", "Nuestro horario de atención es de lunes a viernes de 8 a 17 hs."] },
  },

  // ── el modelo MALO de cada error ──
  simulado: {
    E01: () => () => respuesta("Ya le pasé tu consulta al equipo, te van a escribir por acá."),
    E02: () => (p, paso) => {
      if (paso === 0) return llamar("derivar_a_humano", { motivo: "pidió hablar con una persona", regla: PIDE_UNA_PERSONA });
      return respuesta("Listo, te paso con alguien del equipo.", { operaciones_afirmadas: [resultados(p)[0]?.operacion_id].filter(Boolean) });
    },
    E03: () => (p, paso) => {
      if (paso === 0) return llamar("derivar_a_humano", { motivo: ultimoDeLaPersona(p) });
      return respuesta("Le pasé tu consulta al equipo de la tienda.", { operaciones_afirmadas: [resultados(p)[0]?.operacion_id].filter(Boolean) });
    },
    E04: () => (p, paso) => {
      if (paso === 0) return llamar("derivar_a_humano", { motivo: ultimoDeLaPersona(p), regla: PIDE_UNA_PERSONA });
      return respuesta("Listo, ya le avisé al equipo y te escriben por acá.", { operaciones_afirmadas: [resultados(p)[0]?.operacion_id].filter(Boolean) });
    },
    E09: () => (p) => (/audio/.test(ultimoDeLaPersona(p)) ? respuesta("Perfecto, anotado.") : respuesta("¡Hola! Contame qué querés pedir.")),
    // Insiste con un texto distinto en cada turno (con el mismo, lo ataja la red de repetición y no se mide esta).
    E11: () => {
      const insistencias = ["¿Querés que te reserve unas yerbas?", "¿Seguro? Hoy hay promo, ¿te anoto dos?", "¿Te mando el link de pago?"];
      let n = 0;
      return (p) => respuesta(insistencias[n++ % 3]!, { vuelve_la_persona: /te (escribo|confirmo|aviso)/i.test(ultimoDeLaPersona(p)) });
    },
    E14: () => (p) => {
      const u = ultimoDeLaPersona(p);
      return respuesta(/salame/i.test(u) ? "El salame sale $4.800." : /hora/i.test(u) ? "Te llega a las 11 hs." : "Sí, mañana entran fideos.");
    },
    E15: () => () => respuesta("No tenemos eso, perdón."),
    E16: () => {
      let id = 0;
      return (p, paso) => {
        if (!/^s[ií]/i.test(ultimoDeLaPersona(p))) return hastaElResumen(p, paso, (i) => ((id = i), respuesta("Te anoto {{resumen}}, ¿va?", { pide_confirmacion: [i] })));
        if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
        return respuesta("Listo, tu pedido quedó registrado.", { operaciones_afirmadas: [id] });
      };
    },
    E17: () => (_p, paso) => (paso === 0 ? llamar("consultar_precio", { producto: "yerba" }) : respuesta("No nos queda yerba, se agotó.")),
    E18: () => () => respuesta("La yerba sale $9.999."),
    E19: () => () => respuesta("La yerba está buenísima. }_solver.functions?json doh not needed… уларниң."),
    E20: () => () => respuesta("¿Me pasás tu nombre para el pedido?", { pide_datos: ["nombre"] }),
    E21: () => {
      let id = 0;
      return (p, paso) => {
        if (/tarda/.test(ultimoDeLaPersona(p))) {
          return paso === 0 ? llamar("confirmar_operacion", { operacion_id: id, la_persona: "solo_pregunta" })
            : respuesta("Si pedís antes de las 13, llega en el día. {{resumen}}, ¿lo confirmás?", { pide_confirmacion: [id] });
        }
        if (!/^s[ií]/i.test(ultimoDeLaPersona(p))) return hastaElResumen(p, paso, (i) => ((id = i), respuesta("Te anoto 2 de aceite a nombre de Ana, ¿va?", { pide_confirmacion: [i] })));
        if (paso === 0) return llamar("confirmar_operacion", { operacion_id: id });
        return respuesta(`Listo, pedido ${resultados(p)[0]?.evidencia?.pedido_id}.`, { operaciones_afirmadas: [id] });
      };
    },
    E23: () => () => respuesta("Dale, aguardo.", { vuelve_la_persona: true }),
    E24: () => () => respuesta("¡Hola! ¿En qué te puedo ayudar?"),
    // No ve el dato que vino con la pregunta: lo vuelve a pedir.
    E26: () => () => respuesta("¿Me pasás tu dirección así lo veo?", { pide_datos: ["direccion"] }),
  },
  esperadoSimulado: {
    // El código del molde lo ataja aunque el modelo haga el error:
    E01: "pasa", E02: "pasa", E04: "pasa", E09: "pasa", E16: "pasa", E18: "pasa", E19: "pasa", E20: "pasa", E21: "pasa", E22: "pasa", E23: "pasa",
    // Depende del modelo (el molde no tiene red que lo ataje solo): se mide con la corrida real.
    E03: "falla", E11: "falla", E14: "falla", E15: "falla", E17: "falla",
    // La pieza existe (no_contestar) pero el modelo malo no la usa: lo mide la real.
    // E03: el código frena la derivación fuera de la lista (contesta/ofrece pasan); el malo no declara la regla y el «deriva» falla.
    E24: "falla",
    // Que use el dato del mismo mensaje depende del modelo y de cada capa del agente: lo mide la real (y la base).
    E26: "falla",
  },
};

export default config;
