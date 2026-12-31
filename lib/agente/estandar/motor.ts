import * as E from "./estado";
import { costoDelUso, type MensajeModelo, type Modelo, type Uso } from "./modelo";
import {
  INTERNAS, RESPUESTAS_AL_RESUMEN, canonico, claveDeIdempotencia, herramientasInternas, paraElModelo, validarArgumentos,
} from "./herramientas";
import { insertarTextos, pegarResumenes, verificarRespuesta, type Verificacion } from "./verificacion";
import { cortarTextoRoto } from "./texto-roto";
import { corregirSaludo, franjaDelDia, lineaDeAhora } from "./saludo";
import { ZONA_POR_DEFECTO } from "./horario";
import { decidirDerivacion, herramientaDerivarConLista, seccionDelPrompt } from "./lista-derivacion";
import {
  CONSIGNA_REPETICION, PROMESAS_DE_CONTACTO, controlNoInsistir, datosPedidosDeMas, promesaSinDerivacion, repiteEnSustancia, sinLasFrases,
} from "./salida";
import type {
  Consulta, ContextoHerramienta, ControlSalida, DefinicionAgente, Hechos, Herramienta, Operacion, Respuesta,
} from "./tipos";

/**
 * EL MOTOR: un turno del agente estándar.
 *
 * El modelo conduce y pide herramientas en un ciclo acotado; el código valida, ejecuta, registra
 * y verifica la salida. En orden:
 *
 *   1. se lee el ESTADO de la base (hechos, operaciones) y se le muestra al modelo junto con el
 *      historial reciente. El estado no depende del historial;
 *   2. ciclo de hasta `maxPasos` llamadas: el modelo pide herramientas, el código las corre con
 *      sus reglas adentro y le devuelve el resultado (o el "no, porque…");
 *   3. el modelo cierra con `responder`, declarando qué afirma. Se verifica contra lo registrado:
 *      si no coincide, UNA reescritura con el motivo; si vuelve a fallar, el respaldo honesto;
 *   4. se guardan el mensaje, el turno y el detrás de escena (lo que muestra la sala con ?detalle=1).
 *
 * ⚠️ El llamador tiene el candado de la conversación (`conLaConversacion`): dos turnos de la
 * misma charla en paralelo leerían el mismo estado y se pisarían.
 */

export type DependenciasMotor = {
  q: Consulta;
  modelo: Modelo;
  /**
   * Derivar a una persona del equipo (aviso por Slack, etiqueta en ManyChat, tarea en el CRM).
   * Devuelve evidencia: el id del aviso. Sin esto, el agente no ofrece derivar y el respaldo no
   * promete que alguien va a escribir. (un respaldo que decía "se lo paso" sin pasar
   * nada dejó a la persona esperando una respuesta que nadie pidió.)
   */
  derivar?: (d: { conversacionId: number; motivo: string; esPrueba: boolean; pausar?: boolean }) =>
    Promise<{ ok: boolean; evidencia?: Record<string, unknown>; error?: string }>;
  ahora?: () => Date;
  /**
   * Zona horaria del NEGOCIO, la de su configuración (`AGENTE_ZONA`; la pasa `dependenciasDelProyecto`): la fecha
   * de «# Ahora» y la franja del saludo salen de aquí. Sin ella, ZONA_POR_DEFECTO (horario.ts).
   */
  zona?: string;
};

export type LlamadoDelTurno = {
  nombre: string;
  args: unknown;
  ok: boolean;
  operacion_id?: number;
  estado?: string;
  porque?: string;
};

export type DetalleTurno = {
  modelo: string;
  pasos: number;
  llamadas: LlamadoDelTurno[];
  verificacion: (Verificacion & { intento: number })[];
  uso: Uso;
  costo_usd: number | null;
  respaldo?: string;
  error?: string;
  respuesta_declarada?: Respuesta;
  /** Lo que el control de texto roto cortó, por intento. */
  texto_roto?: { intento: number; senal: { tipo: string; desde: string }; quedo: string | null }[];
  /** El saludo de otra franja que se cambió por el de la hora (saludo.ts), por intento. No frena nada. */
  saludo?: { intento: number; de: string; a: string }[];
  /** Las frases que se sacaron para mandar lo comprobado (escalón 2 del respaldo). */
  recortada?: string[];
  /** Por qué no se contestó (fuente "callado"): lo declaró el modelo y los hechos lo permitían. */
  no_contestar?: "cierre" | "automatico";
};

export type ResultadoTurno = {
  turnoId: number;
  /** "" = no sale nada (una falla técnica repetida: la persona ya tiene el aviso). */
  respuesta: string;
  /**
   * modelo | reescrita (pasó a la segunda) | recortada (lo comprobado sin la frase que frenaba) |
   * respaldo (no quedó nada verificable que decir) | falla (el modelo no contestó: se reintenta) |
   * callado (el modelo declaró `no_contestar` y los hechos lo permitían: no sale nada, a propósito).
   */
  fuente: "modelo" | "reescrita" | "recortada" | "respaldo" | "falla" | "callado";
  detalle: DetalleTurno;
};

/** El aviso honesto de una falla técnica. No pide que escriba de nuevo: el reintento contesta. */
export const TEXTO_DE_LA_FALLA = "Perdón, se me trabó la respuesta 🙏 La estoy reintentando y te contesto por acá.";
/** En la sala o la web, donde nadie reintenta: honesto y sin prometer. */
export const TEXTO_DE_LA_FALLA_DIRECTA = "Perdón, no pude contestarte recién por un problema técnico 🙏";
/** Cuando se agotaron los reintentos y no hubo a quién pasarle la charla: honesto y sin prometer. */
export const TEXTO_DE_LA_FALLA_FINAL = "Perdón, sigo sin poder contestarte por un problema técnico 🙏";
/** Un aviso de falla por conversación cada tanto, no uno por reintento (uno cada 10 min). */
export const FALLA_AVISO_CADA_MS = 10 * 60_000;
/** Canales donde la respuesta del motor es lo que ve la persona, sin puente: la entrega es directa. */
export const CANALES_DIRECTOS = ["sala", "web", "prueba"];

/**
 * Los HECHOS que impiden no contestar, aunque el modelo lo declare (`no_contestar`). No interpretan a la
 * persona: miran el estado y una marca objetiva del texto. Ante la duda, se contesta.
 *   · algo ejecutado en este turno (una acción o una derivación): la persona tiene que enterarse;
 *   · una operación esperando que la persona confirme: su mensaje puede ser el «sí»;
 *   · en un «cierre», un signo de pregunta: una despedida con una pregunta pegada se contesta (E23);
 *   · en un «cierre», que el agente todavía no haya dicho nada en la charla: no hay qué cerrar.
 */
export function porQueNoCalla(tipo: "cierre" | "automatico", textoDeLaPersona: string, ops: Operacion[], salientesPrevios: number, turnoId?: number): string | null {
  if (turnoId !== undefined && ops.some((o) => (o.turno_id === turnoId || o.confirmada_turno_id === turnoId) && o.tipo === "accion" && o.estado === "ejecutada")) return "en este turno se ejecutó algo y la persona tiene que enterarse";
  if (ops.some((o) => o.estado === "pendiente" && o.requiere_confirmacion)) return "hay una operación esperando que la persona confirme";
  if (tipo === "cierre" && /[¿?]/.test(textoDeLaPersona)) return "el mensaje de la persona trae una pregunta";
  if (tipo === "cierre" && salientesPrevios === 0) return "todavía no le dijiste nada en esta charla";
  return null;
}

/** La marca de una derivación que pide el MOTOR (el respaldo), no el modelo: un Symbol no sale de un JSON. */
const DEL_MOTOR = Symbol("del_motor");

// ── el prompt ───────────────────────────────────────────────────────────────

const PROTOCOLO = `
# Cómo trabajás (reglas del sistema)
- Conducís la charla: entendé lo que la persona quiere aunque mezcle temas, cambie de idea, corrija o escriba con errores.
- Lo del negocio (precios, stock, condiciones, horarios, permisos) sale de las herramientas. No lo supongas ni lo recuerdes de memoria.
- Cuando la persona te diga uno de los datos de la lista, anotalo con ${INTERNAS.anotar}. Si corrige uno, anotá el nuevo.
- No pidas un dato que ya está en "Lo que sabemos".
- Las acciones que requieren confirmación quedan PENDIENTES: repetile el resumen a la persona TAL CUAL (escribí {{resumen}} y el sistema pega el de la operación; no lo reescribas ni cambies un dato) y preguntale si confirma. Recién cuando en un mensaje POSTERIOR confirme, llamá a ${INTERNAS.confirmar} con el id. Si cambia algo, volvé a llamar a la herramienta con los datos nuevos. Si dice que no, ${INTERNAS.cancelar}.
- Si una herramienta rechaza o falla, no inventes el resultado: decí la verdad y seguí lo que te sugiere.
- Terminá SIEMPRE el turno con ${INTERNAS.responder}. En operaciones_afirmadas van los ids de operaciones EJECUTADAS que tu texto da por hechas; en pide_confirmacion, las pendientes cuyo resumen repetís; en pide_datos, los datos que pedís. El sistema lo compara con lo registrado antes de mandarlo.
- Nunca digas que algo está hecho, registrado, agendado o avisado si no hay una operación ejecutada que lo respalde. No prometas que una persona del equipo va a escribir sin haber llamado antes a la derivación.
- Si la persona dice que ella vuelve con la respuesta ("ya te confirmo", "lo veo y te aviso"), contestá solo un acuse corto, sin preguntar, y marcá vuelve_la_persona. Si en el mismo mensaje trae una pregunta, esa pregunta se contesta (o decí que no lo sabés y preguntale si quiere que lo vea una persona) y no marques vuelve_la_persona.
- Si el mensaje no se contesta (un gracias o un chau que cierra una charla ya cerrada, o un contestador automático), respondé con el texto vacío y marcá no_contestar. Ante la duda, contestá.
- No repitas con otras palabras algo que ya le dijiste: si no lo sabés, decilo y preguntale si quiere que lo vea una persona.
- Los textos del cliente van como {{clave}}: el sistema pega el texto aprobado tal cual. No los copies ni los parafrasees.
`.trim();

export function armarSistema(agente: DefinicionAgente, hechos: Hechos, ops: Operacion[], ahora: Date, zona: string, conDerivacion = true) {
  const lineasHechos = Object.values(hechos).map((h) =>
    `- ${h.dato}: ${JSON.stringify(h.valor)} (${h.origen === "verificado" ? `verificado${h.fuente ? " por " + h.fuente : ""}` : "lo dijo la persona"})`);
  const lineasOps = ops.slice(-15).map((o) => {
    const que = o.estado === "pendiente" ? `PENDIENTE de confirmación · "${o.resumen ?? ""}"` : o.estado;
    const ev = o.estado === "ejecutada" && o.evidencia ? ` · evidencia ${JSON.stringify(o.evidencia)}` : "";
    const err = o.error ? ` · ${o.error}` : "";
    return `- #${o.id} ${o.herramienta} ${canonico(o.datos)} · ${que}${ev}${err}`;
  });
  const textos = Object.entries(agente.textos)
    .filter(([k]) => !k.startsWith("respaldo"))
    .map(([k, v]) => `- {{${k}}}: ${JSON.stringify(v)}`);
  const datos = Object.entries(agente.datos).map(([k, v]) => `- ${k}: ${v}`);

  return [
    agente.prompt.trim(),
    PROTOCOLO,
    agente.derivacion && conDerivacion ? seccionDelPrompt(agente.derivacion) : "",
    `# Ahora\n${lineaDeAhora(ahora, zona, agente.saludo ?? {})}`,
    `# Lo que sabemos (estado guardado)\n${lineasHechos.join("\n") || "- nada todavía"}`,
    `# Operaciones de esta conversación\n${lineasOps.join("\n") || "- ninguna"}`,
    datos.length ? `# Datos que podés anotar\n${datos.join("\n")}` : "",
    textos.length ? `# Textos del cliente (usalos con {{clave}})\n${textos.join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

// ── el turno ────────────────────────────────────────────────────────────────

/** Los hechos que entran al resumen, como quedaron al armarlo. */
function fotoDeHechos(h: Herramienta, c: ContextoHerramienta): Record<string, unknown> {
  const claves = h.usaHechos ?? Object.keys(c.hechos);
  return Object.fromEntries(claves.map((dato) => [dato, c.hechos[dato]?.valor ?? null]));
}

/** Qué hechos del resumen cambiaron (o aparecieron, si la herramienta no declaró los suyos). */
function hechosQueCambiaron(h: Herramienta, op: Operacion, c: ContextoHerramienta): string[] {
  const antes = op.contexto ?? {};
  const ahora = fotoDeHechos(h, c);
  const claves = new Set([...Object.keys(antes), ...Object.keys(ahora)]);
  return [...claves].filter((dato) => JSON.stringify(antes[dato] ?? null) !== JSON.stringify(ahora[dato] ?? null));
}

async function requisitosQueFaltan(h: Herramienta, args: Record<string, any>, c: ContextoHerramienta) {
  const faltan: string[] = [];
  for (const r of h.requisitos ?? []) if (!(await r.cumple(args, c))) faltan.push(r.que);
  return faltan;
}

export async function atenderTurno(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  entrada: { conversacionId: number; texto: string },
): Promise<ResultadoTurno> {
  const { q } = dep;
  const ahora = (dep.ahora ?? (() => new Date()))();
  const zona = dep.zona ?? ZONA_POR_DEFECTO;
  const conv = await E.leerConversacion(q, entrada.conversacionId);
  if (!conv) throw new Error("conversación inexistente: " + entrada.conversacionId);

  const turnoId = await E.abrirTurno(q, conv.id, entrada.texto);
  await E.guardarMensaje(q, conv.id, "entrante", entrada.texto, turnoId);
  await E.vencerPendientes(q, conv.id, agente.vencimientoConfirmacionMin ?? 60);

  const detalle: DetalleTurno = {
    modelo: dep.modelo.nombre, pasos: 0, llamadas: [], verificacion: [], uso: { entrada: 0, salida: 0 }, costo_usd: null,
  };
  const porNombre = new Map(agente.herramientas.map((h) => [h.nombre, h]));
  const textosAPegar: string[] = [];

  const ctx = async (): Promise<ContextoHerramienta> => ({
    q, conversacionId: conv.id, turnoId, canal: conv.canal, esPrueba: conv.es_prueba,
    hechos: await E.hechosVigentes(q, conv.id), ahora,
  });

  /** Corre una operación ya registrada en 'ejecutando' y la termina. Nunca tira. */
  const correr = async (op: Operacion, h: Herramienta, args: Record<string, any>) => {
    let r;
    try {
      r = await h.ejecutar(args, await ctx());
    } catch (e: any) {
      r = { ok: false, error: "la herramienta falló: " + (e?.message ?? String(e)) };
    }
    const sinEvidencia = r.ok && h.tipo === "accion" && !(r.evidencia && Object.keys(r.evidencia).length);
    if (!r.ok || sinEvidencia) {
      const error = sinEvidencia ? "la herramienta dijo ok pero no devolvió evidencia" : (r.error ?? "falló sin decir por qué");
      await E.terminarOperacion(q, op.id, { estado: "fallida", resultado: r.datos, error });
      return {
        ok: false, operacion_id: op.id, estado: "fallida", error,
        que_hacer: "No inventes el resultado ni digas que se hizo. Decile la verdad (no se pudo) y ofrecé otra salida o derivar.",
      };
    }
    await E.terminarOperacion(q, op.id, { estado: "ejecutada", resultado: r.datos, evidencia: r.evidencia ?? null });
    for (const [dato, valor] of Object.entries(r.hechos ?? {})) {
      await E.anotarHecho(q, conv.id, turnoId, dato, valor, "verificado", h.nombre);
    }
    textosAPegar.push(...(r.textos ?? []));
    return { ok: true, operacion_id: op.id, estado: "ejecutada", datos: r.datos ?? {}, evidencia: r.evidencia ?? null };
  };

  const rechazo = (porque: string, queHacer: string, extra: Record<string, unknown> = {}) =>
    ({ ok: false, corrio: false, porque, que_hacer_en_su_lugar: queHacer, ...extra });

  /**
   * Una herramienta pedida por el modelo, sin tirar NUNCA: un error interno (un argumento raro que
   * la base rechaza, una caída) vuelve como rechazo y el turno sigue. Si tirara, el turno quedaría
   * abierto y la persona sin respuesta .
   */
  async function ejecutarLlamada(nombre: string, args: Record<string, any>): Promise<Record<string, any>> {
    try {
      return await ejecutarSinRed(nombre, args);
    } catch (e: any) {
      return rechazo("error interno al correr la herramienta: " + (e?.message ?? String(e)), "no inventes el resultado: decí que no se pudo");
    }
  }

  async function ejecutarSinRed(nombre: string, args: Record<string, any>): Promise<Record<string, any>> {
    // ── internas ──
    if (nombre === INTERNAS.anotar) {
      if (typeof args.dato !== "string" || !Object.hasOwn(agente.datos, args.dato)) {
        return rechazo(`"${args.dato}" no es un dato que este agente anote`, "usá uno de: " + Object.keys(agente.datos).join(", "));
      }
      if (typeof args.valor !== "string" || !args.valor.trim()) return rechazo("el valor vino vacío", "anotá el valor que dijo la persona");
      // El FORMATO del valor lo mira el código ("Pago en efectivo cuando llega" anotado como
      // nombre y "pendiente" como dirección; después el agente no los pedía porque "ya los tenía").
      let invalido: string | null = null;
      try {
        invalido = agente.validarDato?.(args.dato, args.valor.trim()) ?? null;
      } catch (e: any) {
        invalido = "no se pudo validar (" + (e?.message ?? String(e)) + ")";
      }
      if (invalido) return rechazo(`"${args.valor}" no sirve como ${args.dato}: ${invalido}`, "no lo anotes; si la persona todavía no lo dijo, pedíselo");
      const r = await E.anotarHecho(q, conv.id, turnoId, args.dato, args.valor.trim(), "dicho");
      return { ok: true, anotado: args.dato, ...(r.anterior !== null && r.cambio ? { corrige: r.anterior } : {}) };
    }

    if (nombre === INTERNAS.confirmar || nombre === INTERNAS.cancelar) {
      const id = Number(args.operacion_id);
      if (!Number.isInteger(id) || id <= 0) return rechazo("operacion_id tiene que ser el número de la operación", "mirá los ids en 'Operaciones'");
      const op = await E.leerOperacion(q, id);
      if (!op || op.conversacion_id !== conv.id) return rechazo("esa operación no existe en esta conversación", "mirá los ids en 'Operaciones'");
      if (nombre === INTERNAS.cancelar) {
        const ok = await E.descartarOperacion(q, op.id, "cancelada", "la persona no la quiso");
        return ok ? { ok: true, operacion_id: op.id, estado: "cancelada" }
          : rechazo(`la operación está "${op.estado}", no pendiente`, "no se puede cancelar lo que no está pendiente");
      }
      if (op.estado === "ejecutada") {
        return { ok: true, operacion_id: op.id, estado: "ejecutada", ya_estaba_ejecutada: true, evidencia: op.evidencia };
      }
      if (op.estado !== "pendiente") {
        return rechazo(`la operación está "${op.estado}"`, "si la persona la sigue queriendo, volvé a llamar a la herramienta con los datos");
      }
      // ⭐ Una pregunta no es un sí: lo declara el modelo; el código no ejecuta ni cancela. Va antes
      // de mirar si vio el resumen, para que la pregunta se conteste igual. Sin `la_persona` (una llamada de antes) sigue
      // como siempre; con un valor que no existe, no se ejecuta.
      // ⭐ Si además corrigió un dato («mandalo a Calle B, ¿cuánto tarda?»), ese resumen ya no vale: no se le repite el viejo.
      const cambioElResumen = async (cambiaron: string[], ademas = "") => {
        await E.descartarOperacion(q, op.id, "reemplazada", "cambió " + cambiaron.join(", ") + " desde el resumen");
        return rechazo(
          `cambió ${cambiaron.join(", ")} desde el resumen que vio la persona`,
          "volvé a llamar a la herramienta para armar el resumen nuevo y pedile que lo confirme" + ademas,
          { cambiaron },
        );
      };
      if (args.la_persona === "solo_pregunta") {
        const suya = porNombre.get(op.herramienta);
        const corrigio = suya ? hechosQueCambiaron(suya, op, await ctx()) : [];
        if (corrigio.length) return cambioElResumen(corrigio, "; contestá también lo que preguntó");
        return rechazo("solo preguntó: no confirmó, y la operación sigue pendiente",
          "contestá lo que preguntó y, en el mismo mensaje, repetile el resumen con {{resumen}}, preguntale si lo confirma y declarala en pide_confirmacion");
      }
      if (args.la_persona != null && !RESPUESTAS_AL_RESUMEN.includes(args.la_persona)) {
        return rechazo(`"${args.la_persona}" no es un valor de la_persona`, "volvé a llamar con uno de: " + RESPUESTAS_AL_RESUMEN.join(", "));
      }
      // ⭐ La confirmación tiene que venir DESPUÉS de que un mensaje que salió le mostró el resumen:
      // en el mismo turno la persona todavía no lo vio, y si ese turno cayó al respaldo, nunca lo
      // vio. Lo que se confirma lo entiende el modelo; que el resumen haya llegado es un HECHO, y
      // lo verifica el código.
      if (op.turno_id === turnoId || !(await E.resumenMostrado(q, conv.id, op.id, turnoId))) {
        return rechazo("la persona todavía no vio el resumen", "repetile el resumen, pedile que confirme y esperá su respuesta");
      }
      const h = porNombre.get(op.herramienta);
      if (!h) return rechazo("la herramienta de esa operación ya no existe", "derivá o explicá que no se puede");
      const c = await ctx();
      // ⭐ Lo que se ejecuta tiene que ser lo que se confirmó: si un hecho que entró al resumen
      // cambió (la persona dijo "sí, pero mandalo a otra dirección"), ese resumen ya no vale.
      const cambiaron = hechosQueCambiaron(h, op, c);
      if (cambiaron.length) return cambioElResumen(cambiaron);
      // Se vuelven a mirar al confirmar: entre el resumen y el "sí" pudo cambiar el stock o la agenda.
      const faltan = await requisitosQueFaltan(h, op.datos, c);
      if (faltan.length) return rechazo("ya no se cumplen los requisitos", "contale qué cambió: " + faltan.join(", "), { faltan });
      const tomada = await E.tomarOperacion(q, op.id, conv.id, turnoId);
      if (!tomada) return rechazo("la operación ya la tomó otro proceso", "no la repitas; contale a la persona que se está procesando");
      return correr(tomada, h, op.datos);
    }

    if (nombre === INTERNAS.derivar) {
      if (!dep.derivar) return rechazo("no hay derivación configurada", "decile que por ahora no podés pasarlo a una persona");
      let motivo = String(args.motivo ?? "").trim() || "la persona necesita a alguien del equipo";
      // ⭐ Con lista de derivación, la regla la entiende el modelo y el código mira que exista y qué salida
      // tiene: una derivación fuera de la lista no se registra (batería común, E03). El respaldo del
      // motor (args.del_motor) no pasa por la lista: es la salida de un turno que no se pudo contestar.
      let pausar = true;
      if (agente.derivacion && args.del_motor !== DEL_MOTOR) {
        const d = decidirDerivacion(agente.derivacion, args.regla);
        if (!d.ok) return rechazo(d.porque, d.queHacer);
        pausar = d.pausar;
        motivo = `[${d.regla}] ${motivo}`;
      }
      const h: Herramienta = {
        nombre: INTERNAS.derivar, descripcion: "", tipo: "accion", parametros: { type: "object", properties: {} },
        ejecutar: (a) => dep.derivar!({ conversacionId: conv.id, motivo: String(a.motivo), esPrueba: conv.es_prueba, ...(pausar ? {} : { pausar: false }) }),
      };
      const c = await ctx();
      const { op, yaExistia } = await E.crearOperacion(q, {
        conversacionId: conv.id, turnoId, herramienta: h.nombre, tipo: "accion", datos: { motivo },
        estado: "ejecutando", requiereConfirmacion: false, resumen: null, clave: claveDeIdempotencia(h, { motivo }, c) + ":t" + turnoId,
      });
      if (yaExistia) return { ok: op.estado === "ejecutada", operacion_id: op.id, estado: op.estado, ya_derivada: true, evidencia: op.evidencia };
      return correr(op, h, { motivo });
    }

    // ── del cliente ──
    const h = porNombre.get(nombre);
    if (!h) return rechazo(`no existe la herramienta "${nombre}"`, "usá una de las que tenés");
    const errores = validarArgumentos(h.parametros, args);
    if (errores.length) return rechazo("argumentos inválidos: " + errores.join("; "), "corregí los argumentos o pedile el dato a la persona");
    const c = await ctx();
    const faltan = await requisitosQueFaltan(h, args, c);
    if (faltan.length) {
      return rechazo("faltan requisitos para ejecutar", "conseguí antes: " + faltan.join(", ") + " (preguntale a la persona o consultalo)", { faltan });
    }

    if (h.tipo === "consulta") {
      const { op } = await E.crearOperacion(q, {
        conversacionId: conv.id, turnoId, herramienta: h.nombre, tipo: "consulta", datos: args,
        estado: "ejecutando", requiereConfirmacion: false, resumen: null, clave: null,
      });
      return correr(op, h, args);
    }

    // Idempotencia por turno salvo que la herramienta defina la suya (ver tipos.ts). ⭐ Una clave
    // por datos y para siempre hacía que "2 yerbas" la semana siguiente devolviera el pedido viejo
    // como hecho, sin registrar nada .
    const base = claveDeIdempotencia(h, args, c);
    const clave = h.claveIdempotencia ? base : base + ":t" + turnoId;
    if (h.requiereConfirmacion) {
      // El mismo pedido mientras espera confirmación es la MISMA pendiente, no otra.
      let viva = h.claveIdempotencia ? null : await E.operacionViva(q, conv.id, base, turnoId);
      // Si la persona corrigió un hecho del resumen ("mejor mandalo a Calle B"), la pendiente vieja
      // ya no dice la verdad: se reemplaza por una nueva con el resumen actualizado.
      if (viva?.estado === "pendiente" && hechosQueCambiaron(h, viva, c).length) {
        await E.descartarOperacion(q, viva.id, "reemplazada", "cambiaron los datos del resumen");
        viva = null;
      }
      if (viva?.estado === "ejecutada") {
        return { ok: true, operacion_id: viva.id, estado: "ejecutada", ya_estaba_ejecutada: true, evidencia: viva.evidencia };
      }
      if (viva?.estado === "pendiente") {
        return {
          ok: true, operacion_id: viva.id, estado: "pendiente", resumen: viva.resumen,
          que_hacer: "Ya estaba pendiente. Repetile el resumen, pedile que confirme y declarala en pide_confirmacion.",
        };
      }
      if (viva) return rechazo("esa misma operación se está ejecutando", "no la repitas");
      const resumen = h.resumen ? await h.resumen(args, c) : `${h.nombre} ${canonico(args)}`;
      const contexto = fotoDeHechos(h, c);
      const { op, yaExistia } = await E.crearOperacion(q, {
        conversacionId: conv.id, turnoId, herramienta: h.nombre, tipo: "accion", datos: args,
        estado: "pendiente", requiereConfirmacion: true, resumen, clave, contexto,
      });
      if (yaExistia && op.estado === "ejecutada") {
        return { ok: true, operacion_id: op.id, estado: "ejecutada", ya_estaba_ejecutada: true, evidencia: op.evidencia };
      }
      if (yaExistia && op.estado === "ejecutando") {
        return rechazo("esa misma operación se está ejecutando", "no la repitas");
      }
      // Si la persona cambió algo, el pendiente viejo de la misma herramienta queda reemplazado.
      for (const otra of await E.operacionesDe(q, conv.id)) {
        if (otra.id !== op.id && otra.herramienta === h.nombre && otra.estado === "pendiente") {
          await E.descartarOperacion(q, otra.id, "reemplazada", `reemplazada por #${op.id}`);
        }
      }
      return {
        ok: true, operacion_id: op.id, estado: "pendiente", resumen,
        que_hacer:
          "NO está hecha. Repetile este resumen a la persona, pedile que confirme y declarala en pide_confirmacion. " +
          `Cuando confirme en su próximo mensaje, llamá a ${INTERNAS.confirmar}.`,
      };
    }

    const { op, yaExistia } = await E.crearOperacion(q, {
      conversacionId: conv.id, turnoId, herramienta: h.nombre, tipo: "accion", datos: args,
      estado: "ejecutando", requiereConfirmacion: false, resumen: null, clave,
    });
    if (yaExistia) {
      return op.estado === "ejecutada"
        ? { ok: true, operacion_id: op.id, estado: "ejecutada", ya_estaba_ejecutada: true, evidencia: op.evidencia }
        : rechazo("esa misma operación ya está en curso", "no la repitas");
    }
    return correr(op, h, args);
  }

  // ── el ciclo ──
  const hechos0 = await E.hechosVigentes(q, conv.id);
  const ops0 = await E.operacionesDe(q, conv.id);
  const hist = await E.historial(q, conv.id, agente.historial ?? 20);
  const mensajes: MensajeModelo[] = [
    { role: "system", content: armarSistema(agente, hechos0, ops0, ahora, zona, !!dep.derivar) },
    ...hist.map((m): MensajeModelo => (m.direccion === "entrante" ? { role: "user", content: m.texto } : { role: "assistant", content: m.texto })),
  ];
  const herramientas = [
    ...agente.herramientas.map(paraElModelo),
    // Con lista de derivación, `derivar_a_humano` exige la regla de la lista (lista-derivacion.ts).
    ...herramientasInternas(agente.datos, !!dep.derivar).map((h) =>
      (h.function.name === INTERNAS.derivar && agente.derivacion ? herramientaDerivarConLista(h, agente.derivacion) : h)),
  ];

  // Los controles que el motor corre SIEMPRE, antes que los del cliente. Miran lo que dice el agente.
  const salientes = await E.salientes(q, conv.id, 30);
  const controlesDelMotor: ControlSalida[] = [controlNoInsistir];
  if (agente.promesasDeContacto !== false) controlesDelMotor.push(promesaSinDerivacion(agente.promesasDeContacto ?? PROMESAS_DE_CONTACTO));
  if (agente.repeticion !== false) {
    controlesDelMotor.push((r, { operaciones }) => {
      // El resumen de una operación se repite a propósito (se vuelve a pedir que confirme): no cuenta.
      const sinResumenes = (t: string) => operaciones.reduce((x, o) => (o.resumen ? x.split(o.resumen).join(" ") : x), t);
      const frase = repiteEnSustancia(sinResumenes(r.texto), salientes.map((m) => sinResumenes(m.texto)));
      return frase ? { motivo: CONSIGNA_REPETICION, frase } : null;
    });
    controlesDelMotor.push((r, { hechos }) => {
      const deMas = datosPedidosDeMas(r.pide_datos, salientes, hechos);
      return deMas.length ? `pedís ${deMas.map((d) => `"${d}"`).join(", ")} por tercera vez y la persona no lo trajo: ${CONSIGNA_REPETICION}` : null;
    });
  }
  const verificar = (declarada: Respuesta, operaciones: Operacion[], hechos: Hechos) =>
    verificarRespuesta({
      respuesta: declarada, operaciones, turnoId, hechos, datos: agente.datos, textos: agente.textos,
      controles: [...controlesDelMotor, ...(agente.controles ?? [])],
      textosQueRequieren: agente.textosQueRequieren, resumenLiteral: agente.resumenLiteral,
    });
  const intentos: { declarada: Respuesta; v: Verificacion }[] = [];
  let callarRechazado: string | null = null;

  const maxPasos = agente.maxPasos ?? 6;
  let forzar: string | undefined;
  let intentosDeRespuesta = 0;
  let final: { texto: string; fuente: "modelo" | "reescrita" | "recortada" | "callado"; declarada: Respuesta } | null = null;

  // Tope duro: maxPasos con herramientas + el cierre forzado + la reescritura.
  for (let vuelta = 0; vuelta < maxPasos + 2 && !final; vuelta++) {
    if (detalle.pasos >= maxPasos && !forzar) forzar = INTERNAS.responder;
    let paso;
    try {
      paso = await dep.modelo.paso({ mensajes, herramientas, forzar });
    } catch (e: any) {
      detalle.error = String(e?.message ?? e);
      break;
    }
    detalle.pasos++;
    detalle.uso.entrada += paso.uso.entrada;
    detalle.uso.salida += paso.uso.salida;
    mensajes.push({ role: "assistant", content: paso.texto, tool_calls: paso.llamadas.length ? paso.llamadas : undefined });

    if (!paso.llamadas.length) {
      mensajes.push({ role: "user", content: `[sistema] Cerrá el turno llamando a ${INTERNAS.responder}.` });
      forzar = INTERNAS.responder;
      continue;
    }

    // En un paso forzado, lo que no sea responder ya se rechaza abajo: la respuesta vale igual.
    const soloResponder = !!forzar || paso.llamadas.every((l) => l.function.name === INTERNAS.responder);
    let respondio = false;
    for (const l of paso.llamadas) {
      let args: Record<string, any> = {};
      try {
        const leidos = JSON.parse(l.function.arguments || "{}");
        args = leidos && typeof leidos === "object" && !Array.isArray(leidos) ? leidos : {};
      } catch {
        mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify(rechazo("los argumentos no son JSON", "volvé a llamar con JSON válido")) });
        detalle.llamadas.push({ nombre: l.function.name, args: l.function.arguments, ok: false, porque: "JSON inválido" });
        continue;
      }

      // En un paso forzado (reescritura o cierre) solo vale `responder`: la reescritura corrige el
      // texto, no abre otra ronda de ejecuciones.
      if (forzar && l.function.name !== forzar) {
        mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify(rechazo("en este paso solo se puede responder", `llamá a ${forzar}`)) });
        detalle.llamadas.push({ nombre: l.function.name, args, ok: false, porque: "paso forzado: solo " + forzar });
        continue;
      }
      if (l.function.name !== INTERNAS.responder) {
        const r = await ejecutarLlamada(l.function.name, args);
        detalle.llamadas.push({
          nombre: l.function.name, args, ok: !!r.ok, operacion_id: r.operacion_id, estado: r.estado,
          porque: r.porque ?? r.error,
        });
        mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify(r) });
        continue;
      }

      // responder junto con otras herramientas: el texto se escribió sin ver los resultados.
      if (!soloResponder || respondio) {
        mensajes.push({
          role: "tool", tool_call_id: l.id,
          content: JSON.stringify(rechazo("respuesta ignorada", `mirá primero los resultados de las herramientas y después llamá a ${INTERNAS.responder} sola`)),
        });
        continue;
      }
      respondio = true;
      intentosDeRespuesta++;
      const opsAhora = await E.operacionesDe(q, conv.id);
      const hechosAhora = await E.hechosVigentes(q, conv.id);
      const pideConfirmacion = (Array.isArray(args.pide_confirmacion) ? args.pide_confirmacion : []).map(Number);
      // ⭐ El texto roto se frena ANTES de verificar: se corta en la primera señal objetiva
      // y se verifica lo que queda. Si no queda una oración entera, vuelve a escribirse.
      const roto = cortarTextoRoto(pegarResumenes(String(args.texto ?? ""), pideConfirmacion, opsAhora), { alfabetos: agente.alfabetos });
      if (roto.cortado) (detalle.texto_roto ??= []).push({ intento: intentosDeRespuesta, senal: roto.senal!, quedo: roto.texto });
      // ⭐ El saludo de otra franja se cambia por el de la hora («buen día» a las 19:15 → «buenas tardes»).
      // Corrige y sigue: nunca frena ni manda respaldo.
      if (roto.texto && agente.saludo !== false) {
        const s = corregirSaludo(roto.texto, franjaDelDia(ahora, zona, agente.saludo ?? {}), agente.saludo ?? {});
        if (s.cambios.length) {
          roto.texto = s.texto;
          (detalle.saludo ??= []).push(...s.cambios.map((c) => ({ intento: intentosDeRespuesta, ...c })));
        }
      }
      const declarada: Respuesta = {
        texto: roto.texto ?? "",
        operaciones_afirmadas: (Array.isArray(args.operaciones_afirmadas) ? args.operaciones_afirmadas : []).map(Number),
        pide_confirmacion: pideConfirmacion,
        pide_datos: (Array.isArray(args.pide_datos) ? args.pide_datos : []).map(String),
        ...(args.vuelve_la_persona === true ? { vuelve_la_persona: true } : {}),
      };
      // ⭐ NO CONTESTAR (batería común: E11, el «gracias» después de «cualquier cosa te escribo»; E24, el
      // contestador automático). Que este mensaje no se contesta lo entiende el MODELO (lo declara en
      // `no_contestar`, con el texto vacío); el código solo mira HECHOS que lo impiden, y ante la duda contesta.
      const callar = args.no_contestar === "cierre" || args.no_contestar === "automatico" ? (args.no_contestar as "cierre" | "automatico") : null;
      if (callar && !declarada.texto.trim()) {
        const noPuede = porQueNoCalla(callar, entrada.texto, opsAhora, salientes.length, turnoId);
        if (!noPuede) {
          final = { texto: "", fuente: "callado", declarada };
          detalle.no_contestar = callar;
          detalle.respuesta_declarada = declarada;
          mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify({ ok: true }) });
          continue;
        }
        callarRechazado = `no corresponde callar: ${noPuede}. Contestale`;
      }
      const v = verificar(declarada, opsAhora, hechosAhora);
      if (callarRechazado && !v.ok) {
        v.motivos = [callarRechazado, ...v.motivos.filter((m) => m !== "la respuesta está vacía")];
        v.soloFrases = false;
        callarRechazado = null;
      }
      if (roto.cortado && !roto.texto) {
        v.motivos = [
          `el texto vino roto desde «${roto.senal!.desde}» (llaves, código o letras de otro alfabeto): escribí el mensaje completo de nuevo, en castellano y sin formato`,
          ...v.motivos.filter((m) => m !== "la respuesta está vacía"),
        ];
        v.ok = false;
        v.soloFrases = false;
      }
      detalle.verificacion.push({ ...v, intento: intentosDeRespuesta });
      detalle.respuesta_declarada = declarada;
      intentos.push({ declarada, v });
      if (v.ok) {
        final = {
          texto: insertarTextos(declarada.texto, agente.textos, textosAPegar),
          fuente: intentosDeRespuesta === 1 ? "modelo" : "reescrita",
          declarada,
        };
        mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify({ ok: true }) });
      } else if (intentosDeRespuesta === 1) {
        // Escalón 1 de la escalera: la reescritura recibe la FRASE que frenó y, si eso es lo único que
        // está mal, se le dice que lo demás quede igual.
        const queHacer = v.soloFrases
          ? `lo demás está bien: dejalo tal cual; alcanza con sacar esa frase o decirla de otra forma. Llamá a ${INTERNAS.responder} de nuevo`
          : `reescribí la respuesta y llamá a ${INTERNAS.responder} de nuevo`;
        mensajes.push({
          role: "tool", tool_call_id: l.id,
          content: JSON.stringify({ ok: false, no_se_mando: true, motivos: v.motivos, que_hacer: queHacer }),
        });
        forzar = INTERNAS.responder;
      } else {
        mensajes.push({ role: "tool", tool_call_id: l.id, content: JSON.stringify({ ok: false, no_se_mando: true }) });
        break;
      }
    }
    if (intentosDeRespuesta >= 2 && !final) break;
  }

  // ── la escalera del respaldo ──
  // ⭐ El respaldo nunca le pide a la persona que escriba de nuevo (el control frenó dos
  // veces una respuesta bien armada por «cuando quieras» y salió «¿Me lo escribís de otra forma?»).
  //   1. la reescritura nombra la frase que frenó (arriba);
  //   2. si igual falla y lo único que frena son frases, se manda lo comprobado SIN ellas, re-verificado;
  //   3. si no queda nada que decir: el resumen pendiente, o el respaldo, que ofrece una persona.
  if (!final && !detalle.error && intentos.length >= 2) {
    for (const { declarada: d, v } of [...intentos].reverse()) {
      if (!v.soloFrases) continue;
      const rec = sinLasFrases(d.texto, v.frases);
      if (!rec) continue;
      const recortada: Respuesta = { ...d, texto: rec.texto, pide_datos: /[¿?]/.test(rec.texto) ? d.pide_datos : [] };
      const v2 = verificar(recortada, await E.operacionesDe(q, conv.id), await E.hechosVigentes(q, conv.id));
      detalle.verificacion.push({ ...v2, intento: intentos.length + 1 });
      if (!v2.ok) continue;
      final = { texto: insertarTextos(recortada.texto, agente.textos, textosAPegar), fuente: "recortada", declarada: recortada };
      detalle.recortada = rec.quitadas;
      break;
    }
  }

  let texto: string;
  let fuente: ResultadoTurno["fuente"];
  let afirmadas: number[] = [];
  let declarado: Pick<Respuesta, "pide_confirmacion" | "pide_datos"> = { pide_confirmacion: [], pide_datos: [] };
  const opsDelTurno = (await E.operacionesDe(q, conv.id)).filter((o) => o.turno_id === turnoId || o.confirmada_turno_id === turnoId);
  const hechas = opsDelTurno.filter((o) => o.tipo === "accion" && o.estado === "ejecutada" && o.herramienta !== INTERNAS.derivar);
  const anterior = await E.ultimaSaliente(q, conv.id);
  if (final) {
    texto = final.texto;
    fuente = final.fuente;
    afirmadas = final.declarada.operaciones_afirmadas;
    declarado = { pide_confirmacion: final.declarada.pide_confirmacion, pide_datos: final.declarada.pide_datos };
  } else if (detalle.error && !hechas.length && !opsDelTurno.some((o) => o.herramienta === INTERNAS.derivar && o.estado === "ejecutada")) {
    // ⭐ LA FALLA TÉCNICA, honesta (un mensaje se puede perder con todo "en verde").
    // El modelo no contestó y no se ejecutó nada: la persona recibe un aviso honesto UNA vez (no uno por
    // reintento), el turno queda como `falla` (cuenta en /salud) y la entrada del canal deja el mensaje
    // para reintentar (entrada.ts). No se le pide que escriba de nuevo: el reintento contesta.
    fuente = "falla";
    detalle.respaldo = "el modelo falló";
    // En la sala y la web nadie reintenta: el aviso no promete un reintento .
    const directo = CANALES_DIRECTOS.includes(conv.canal);
    const yaAvisado = !directo && anterior?.fuente === "falla" && ahora.getTime() - new Date(anterior.creado_en).getTime() < FALLA_AVISO_CADA_MS;
    texto = yaAvisado ? "" : directo ? TEXTO_DE_LA_FALLA_DIRECTA : agente.textos.respaldo_falla ?? TEXTO_DE_LA_FALLA;
  } else {
    fuente = "respaldo";
    detalle.respaldo = detalle.error ? "el modelo falló después de ejecutar algo"
      : intentosDeRespuesta >= 2 ? "la respuesta no pasó la verificación dos veces" : "se agotaron los pasos";
    const pendientes = opsDelTurno.filter((o) => o.estado === "pendiente" && o.requiere_confirmacion && o.resumen);
    if (pendientes.length === 1) {
      // Lo que quedó esperando confirmación se le muestra igual: el resumen lo armó el código.
      texto = (agente.textos.respaldo_resumen ?? "{resumen}. ¿Lo confirmás?").replace("{resumen}", pendientes[0]!.resumen!);
      declarado = { pide_confirmacion: [pendientes[0]!.id], pide_datos: [] };
    } else {
      // Sin derivación configurada, el respaldo no puede ofrecer una persona que no existe .
      texto = !dep.derivar && agente.textos.respaldo_sin_derivacion ? agente.textos.respaldo_sin_derivacion : agente.textos.respaldo;
      // El respaldo que promete que alguien va a escribir sale SOLO si la derivación quedó HECHA. Y el
      // primero de la charla no deriva (puede ser un freno de más de un control): el texto ofrece una
      // persona y, si vuelve a pasar en el turno siguiente, ahí sí: un respaldo suelto no deriva.
      // Si el turno ya derivó, no se deriva otra vez: saldría un segundo aviso "Actualización" (serían mails dobles).
      const yaDerivo = opsDelTurno.find((o) => o.herramienta === INTERNAS.derivar && o.estado === "ejecutada");
      const derivar = !yaDerivo && !!dep.derivar && !!agente.textos.respaldo_derivado && (anterior?.fuente === "respaldo" || !!detalle.error);
      if (yaDerivo && agente.textos.respaldo_derivado) {
        texto = agente.textos.respaldo_derivado;
        afirmadas = [yaDerivo.id];
      }
      if (derivar) {
        const r = await ejecutarLlamada(INTERNAS.derivar, { motivo: "el agente no pudo responder este turno (" + detalle.respaldo + "): leer la charla", del_motor: DEL_MOTOR });
        detalle.llamadas.push({ nombre: INTERNAS.derivar, args: { motivo: "respaldo" }, ok: !!r.ok, operacion_id: r.operacion_id, estado: r.estado });
        if (r.ok && r.estado === "ejecutada") {
          texto = agente.textos.respaldo_derivado!;
          afirmadas = [r.operacion_id];
        }
      }
    }
    // Si en este turno SÍ se ejecutó algo, el respaldo lo dice (con su respaldo en la base): que la
    // persona no se entere de un pedido hecho es el camino a que lo pida dos veces.
    if (hechas.length) {
      const plantilla = agente.textos.respaldo_hecho ?? "Eso sí: quedó hecho {hecho}.";
      texto += "\n\n" + plantilla.replace("{hecho}", hechas.map((o) => o.resumen ?? o.herramienta).join("; "));
      afirmadas = [...afirmadas, ...hechas.map((o) => o.id)];
    }
  }

  detalle.costo_usd = costoDelUso(detalle.uso);
  // Lo que la respuesta QUE SALIÓ declara: es lo que miran los invariantes (invariantes.ts). ⚠️ Guardar
  // el mensaje NO prueba que llegó (un estado escrito antes de la acción no la prueba):
  // en un canal con puente, `entrega` queda "pendiente" hasta que el puente informa (estado.marcarEntrega).
  if (texto) {
    const entrega = CANALES_DIRECTOS.includes(conv.canal) ? "directa" : "pendiente";
    await E.guardarMensaje(q, conv.id, "saliente", texto, turnoId, { fuente, operaciones_afirmadas: afirmadas, ...declarado, entrega });
  }
  await E.cerrarTurno(q, turnoId, {
    respuesta: texto || null, fuente, detalle, tokensEntrada: detalle.uso.entrada, tokensSalida: detalle.uso.salida, costoUsd: detalle.costo_usd,
  });
  return { turnoId, respuesta: texto, fuente, detalle };
}

/**
 * Corre `fn` con el candado de la conversación tomado. Si otro turno lo tiene, espera (sondea)
 * hasta `esperaMaxMs`; si no lo consigue, devuelve null y el mensaje queda en ag_entradas para
 * el próximo turno: no se pierde.
 */
export async function conLaConversacion<T>(
  q: Consulta,
  conversacionId: number,
  fn: () => Promise<T>,
  o: { esperaMaxMs?: number; cadaMs?: number; dormir?: (ms: number) => Promise<void> } = {},
): Promise<T | null> {
  const dormir = o.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const hasta = Date.now() + (o.esperaMaxMs ?? 60_000);
  const dueno = Math.random().toString(36).slice(2) + Date.now().toString(36);
  while (!(await E.tomarConversacion(q, conversacionId, dueno))) {
    if (Date.now() > hasta) return null;
    await dormir(o.cadaMs ?? 500);
  }
  try {
    return await fn();
  } finally {
    await E.soltarConversacion(q, conversacionId, dueno);
  }
}
