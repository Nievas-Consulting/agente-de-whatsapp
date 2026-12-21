import type { Consulta } from "./tipos";

/**
 * EL FRENO FINAL DE ENVÍOS, conectado de fábrica (`db/006_freno_envios.sql`, cómo se usa en `db/FRENO-ENVIOS.md`).
 *
 * Es la ÚNICA puerta de salida hacia una persona: el cliente de ManyChat (`canal-manychat.ts`) no puede mandar
 * nada sin pasar por una `PuertaDeSalida`, y en el proyecto esa puerta es `puertaConFreno`. Por cada envío:
 *
 *   0. ¿está encendido? ¿la persona está habilitada? (modo prueba: solo los contactos de prueba)
 *   1. `ag_freno_pedir`: el mismo texto, la plantilla repetida, los seguidos sin respuesta, el tope por hora,
 *      el tope del día del negocio entero. Si dice que no, NO sale (y si toca, avisa al equipo).
 *   2. el envío real
 *   3. `ag_freno_cerrar` con lo que contestó el canal: 2xx enviado · 4xx fallo · sin respuesta incierto.
 *
 * Falla cerrado: si la base no contesta en el paso 0 o 1, no se manda.
 * Por qué existe: un error en cualquier parte puede mandarle a una persona el mismo mensaje una vez por minuto, durante horas.
 */

export type TipoEnvio = "respuesta" | "programado" | "plantilla" | "interno";

export type PedidoDeSalida = {
  /** El id con el que el canal identifica a la persona (en ManyChat, el subscriber_id). */
  persona: string;
  tipo: TipoEnvio;
  /** El flujo o la plantilla, si es eso lo que sale. */
  plantilla?: string;
  texto: string;
  /** Nombres conocidos de la persona: «Juan, ya está» y «Ya está» cuentan como el mismo texto. */
  nombres?: string[];
};

export type ResultadoSalida = { salio: boolean; status?: number | null; motivo?: string };

/**
 * `mandar` hace el envío real y devuelve el código HTTP del canal (null si no hubo respuesta: timeout, red caída).
 * La puerta decide si se llama.
 */
export type PuertaDeSalida = (p: PedidoDeSalida, mandar: () => Promise<number | null>) => Promise<ResultadoSalida>;

/** Lo que se le dice al equipo cuando el freno frena algo que hay que mirar. */
export type AvisoDelFreno = { motivo: string; explicacion: string; persona: string };

export const EXPLICACION: Record<string, string> = {
  freno_apagado: "los envíos están apagados con el interruptor general",
  freno_modo_prueba: "el agente está en modo prueba y esta persona no es un contacto de prueba",
  freno_tope_dia_total: "se llegó al tope de envíos del día para todo el negocio: no sale nada más a clientes hasta que baje o se suba el tope",
  freno_texto_repetido: "el agente iba a mandarle a la misma persona el mismo texto otra vez",
  freno_envio_incierto: "un envío anterior igual quedó en duda (pudo haber salido): no se repite a ciegas",
  freno_plantilla_repetida: "esa plantilla ya le salió a esta persona",
  freno_reintentos_agotados: "el canal rechazó dos veces el mismo envío",
  freno_seguidos_sin_respuesta: "demasiados mensajes seguidos sin que la persona conteste",
  freno_tope_por_hora: "demasiados mensajes a la misma persona en una hora",
  freno_sin_respuesta_de_la_base: "la base no contestó: sin el freno, no se manda",
};

/**
 * La puerta con el freno. `avisar` recibe solo lo que hay que mirar (un bucle, el tope del día); nunca se llama
 * por el interruptor apagado ni por el modo prueba, que son decisiones del dueño.
 */
export function puertaConFreno(q: Consulta, o: { avisar?: (a: AvisoDelFreno) => Promise<void> } = {}): PuertaDeSalida {
  return async (p, mandar) => {
    let reserva: { envio_id: number | string | null; motivo: string | null; avisar: boolean } | undefined;
    try {
      // las otras formas de nombrar a la persona (su teléfono), para el modo prueba
      const otras = await q<{ contacto_ref: string }>(
        `SELECT DISTINCT contacto_ref FROM ag_conversaciones WHERE suscriptor_ref = $1 OR contacto_ref = $1`, [p.persona]);
      const claves = [p.persona, ...otras.map((x) => x.contacto_ref)];
      const [h] = await q<{ motivo: string | null }>(`SELECT ag_freno_habilitado($1::text[]) AS motivo`, [claves]);
      if (h?.motivo) return { salio: false, motivo: h.motivo };
      [reserva] = await q<{ envio_id: number | string | null; motivo: string | null; avisar: boolean }>(
        `SELECT * FROM ag_freno_pedir($1, $2, $3, $4, $5::text[])`,
        [p.persona, p.tipo, p.plantilla ?? "", p.texto, p.nombres ?? []]);
    } catch (e: any) {
      console.error("[freno] la base no contestó: no se manda", e?.message);
      return { salio: false, motivo: "freno_sin_respuesta_de_la_base" };
    }
    if (!reserva?.envio_id) {
      const motivo = reserva?.motivo ?? "freno_sin_respuesta_de_la_base";
      console.warn(`[freno] no sale (${motivo}): ${EXPLICACION[motivo] ?? motivo}`);
      if (reserva?.avisar && o.avisar) {
        await o.avisar({ motivo, explicacion: EXPLICACION[motivo] ?? motivo, persona: p.persona }).catch((e) => console.error("[freno] el aviso no salió", e?.message));
      }
      return { salio: false, motivo };
    }
    let status: number | null = null;
    try {
      status = await mandar();
    } catch {
      status = null; // no se sabe si salió: incierto, no se reintenta
    }
    await q(`SELECT ag_freno_cerrar($1, $2)`, [reserva.envio_id, status]).catch((e: any) => console.error("[freno] no se pudo cerrar el envío", e?.message));
    return { salio: status !== null && status >= 200 && status < 300, status };
  };
}

/** La entrada del canal anota cada mensaje de la persona: sin esto el freno corta charlas sanas. */
export async function anotarEntrante(q: Consulta, persona: string) {
  await q(`SELECT ag_freno_entrante($1)`, [persona]);
}

/** ¿El agente puede contestarle a esta persona? null = sí; si no, el motivo (apagado o modo prueba). */
export async function habilitado(q: Consulta, claves: (string | null | undefined)[]): Promise<string | null> {
  const [h] = await q<{ motivo: string | null }>(`SELECT ag_freno_habilitado($1::text[]) AS motivo`, [claves.filter(Boolean)]);
  return h?.motivo ?? null;
}

// ── los controles del dueño ─────────────────────────────────────────────────

export type EstadoDelFreno = {
  envios_encendidos: boolean;
  modo_prueba: boolean;
  contactos_de_prueba: string[];
  tope_dia_total: number;
  enviados_ultimas_24h: number;
  bloqueados_ultimas_24h: Record<string, number>;
  alertas: string[];
  en_llano: string;
};

export async function estadoDelFreno(q: Consulta): Promise<EstadoDelFreno> {
  const conf = Object.fromEntries((await q<{ clave: string; valor: number }>(`SELECT clave, valor FROM ag_freno_config`)).map((r) => [r.clave, Number(r.valor)]));
  const contactos = (await q<{ contacto: string }>(`SELECT contacto FROM ag_freno_contactos_prueba ORDER BY creado_en`)).map((r) => r.contacto);
  const [{ n }] = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM ag_freno_envios WHERE direccion = 'saliente' AND tipo <> 'interno'
        AND estado IN ('pendiente','enviado','incierto') AND creado_en > now() - interval '24 hours'`);
  const bloq = await q<{ motivo: string; n: number }>(
    `SELECT motivo, count(*)::int AS n FROM ag_freno_envios WHERE estado = 'bloqueado' AND creado_en > now() - interval '24 hours' GROUP BY motivo`);
  const encendidos = (conf.envios_encendidos ?? 1) !== 0;
  const prueba = (conf.modo_prueba ?? 1) !== 0;
  const tope = conf.tope_dia_total ?? 200;
  const alertas: string[] = [];
  if (!encendidos) alertas.push("Los envíos están APAGADOS: el agente no le manda nada a nadie.");
  if (n >= tope) alertas.push(`Se llegó al tope del día (${n} de ${tope}): no sale nada más a clientes hasta que baje o subas el tope.`);
  const bloqueados = Object.fromEntries(bloq.map((b) => [b.motivo, b.n]));
  for (const [m, k] of Object.entries(bloqueados)) {
    if (m !== "freno_apagado" && m !== "freno_tope_dia_total") alertas.push(`${k} envío(s) frenado(s) en 24 h: ${EXPLICACION[m] ?? m}. Un freno que dispara es un error arriba: se busca la causa.`);
  }
  const en_llano = !encendidos
    ? "Apagado: el agente no le escribe a nadie."
    : prueba
      ? `Modo prueba: el agente solo le contesta a ${contactos.length ? contactos.join(", ") : "nadie todavía (agrega un contacto de prueba)"}. El resto de la gente que escriba no recibe respuesta del agente.`
      : "Abierto a todos: el agente le contesta a cualquier persona que escriba, y los seguimientos salen a todos.";
  return { envios_encendidos: encendidos, modo_prueba: prueba, contactos_de_prueba: contactos, tope_dia_total: tope, enviados_ultimas_24h: n, bloqueados_ultimas_24h: bloqueados, alertas, en_llano };
}

export const AL_ABRIR_A_TODOS =
  "Si apagas el modo prueba, desde ese momento el agente le contesta a TODAS las personas que le escriban al WhatsApp del negocio " +
  "(y a Instagram o Messenger si están conectados), y los seguimientos programados también les salen a todas. " +
  "El interruptor general y el tope del día siguen funcionando. Para volver atrás, se enciende el modo prueba de nuevo.";

/** Cambia un control. Devuelve qué hizo, en llano. */
export async function cambiarControl(
  q: Consulta,
  c: { envios?: "apagar" | "encender"; modoPrueba?: "apagar" | "encender"; confirmo?: boolean; topeDia?: number; agregarPrueba?: string; quitarPrueba?: string },
): Promise<{ hecho: string[]; falta_confirmar?: string }> {
  const hecho: string[] = [];
  const poner = (clave: string, valor: number) =>
    q(`INSERT INTO ag_freno_config (clave, valor) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [clave, valor]);
  if (c.envios) {
    await poner("envios_encendidos", c.envios === "encender" ? 1 : 0);
    hecho.push(c.envios === "encender" ? "Envíos encendidos." : "Envíos APAGADOS: no sale nada hasta que los enciendas.");
  }
  if (c.topeDia !== undefined) {
    if (!Number.isInteger(c.topeDia) || c.topeDia < 1) throw new Error("el tope del día tiene que ser un número entero mayor que 0");
    await poner("tope_dia_total", c.topeDia);
    hecho.push(`Tope del día: ${c.topeDia} envíos a clientes en 24 horas.`);
  }
  if (c.agregarPrueba) {
    await q(`INSERT INTO ag_freno_contactos_prueba (contacto) VALUES ($1) ON CONFLICT (contacto) DO NOTHING`, [c.agregarPrueba.trim()]);
    hecho.push(`Contacto de prueba agregado: ${c.agregarPrueba.trim()}.`);
  }
  if (c.quitarPrueba) {
    await q(`DELETE FROM ag_freno_contactos_prueba WHERE contacto = $1`, [c.quitarPrueba.trim()]);
    hecho.push(`Contacto de prueba quitado: ${c.quitarPrueba.trim()}.`);
  }
  if (c.modoPrueba === "encender") {
    await poner("modo_prueba", 1);
    hecho.push("Modo prueba encendido: el agente solo le contesta a los contactos de prueba.");
  }
  if (c.modoPrueba === "apagar") {
    if (!c.confirmo) return { hecho, falta_confirmar: AL_ABRIR_A_TODOS + " Si es lo que quieres, repite el pedido agregando confirmo=si." };
    await poner("modo_prueba", 0);
    hecho.push("Modo prueba apagado. " + AL_ABRIR_A_TODOS);
  }
  return { hecho };
}

/**
 * SOLO PARA TESTS: una puerta que deja pasar todo, para probar el formato de lo que se le manda al canal.
 * Ningún archivo fuera de `tests/` la usa (`tests/freno-conectado.mts` lo comprueba).
 */
export const puertaSinFrenoSoloParaTests: PuertaDeSalida = async (_p, mandar) => {
  const status = await mandar();
  return { salio: status !== null && status >= 200 && status < 300, status };
};
