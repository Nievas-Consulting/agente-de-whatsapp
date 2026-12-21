import { guardarMensaje } from "./estado";
import { dentroDelHorario, proximaApertura, type Horario } from "./horario";
import type { Consulta } from "./tipos";

/**
 * ENVÍOS PROGRAMADOS (aperturas, seguimientos, recordatorios): nunca dos veces, nunca a quien
 * ya no es nuestro.
 *
 * ⭐ El error que lo originó: el programador corría cada minuto; a la hora de apertura salían de golpe
 * muchos envíos, la corrida tardaba más de un minuto y la siguiente arrancaba con la anterior
 * todavía mandando. Como lo enviado se marcaba RECIÉN AL FINAL, volvía a tomar los mismos:
 * personas reales con la plantilla paga dos veces. En las pruebas nunca
 * aparece: con 2 o 3 conversaciones una corrida dura segundos. Y leads que el
 * equipo ya había dado por perdidos recibían mensaje, porque nadie volvía a mirar antes de mandar.
 *
 * Las cuatro reglas, en este archivo:
 *   1. RESERVAR ANTES DE MANDAR: un UPDATE atómico (con FOR UPDATE SKIP LOCKED) pasa cada envío a
 *      'enviando' con la corrida que lo tomó; solo una corrida gana cada fila. La reserva vence
 *      sola (`reservaMin`) por si el proceso se cae.
 *   2. IDEMPOTENCIA EN EL ÚLTIMO PASO, además de la reserva: clave única por envío (se le pasa a
 *      `enviar` para que el proveedor también pueda deduplicar) y ventana por tipo: no sale el
 *      mismo tipo a la misma conversación dos veces en `ventanaHoras`. Si una capa falla, frena la otra.
 *   3. RELEER EL ESTADO JUSTO ANTES DE MANDAR, envío por envío: si la conversación está perdida,
 *      cerrada o en manos de una persona, o si la persona escribió después de que se programó,
 *      no se manda. Y `releer` (opcional) consulta el CRM del cliente en lote, por tanda.
 *   4. PROBAR CON VOLUMEN Y CORRIDAS SUPERPUESTAS: `tests/estandar-envios.mts` (40 conversaciones,
 *      corridas a la vez, y un control negativo que demuestra que el test SÍ ve el doble envío).
 *
 * Y lo que sumaron los toques (seguimientos) ya en uso:
 *   5. EL TOQUE SE VALIDA CONTRA LA CHARLA AL SALIR ("te dejamos por aquí arriba el
 *      presupuesto" a charlas que nunca lo recibieron). Lo que el texto AFIRMA se declara al programarlo
 *      (`datos.requiere`: la herramienta ejecutada o el texto que tuvo que haber salido) y se mira justo
 *      antes de mandar, contra lo que SALIÓ (no contra lo que se guardó: entrega 'fallida' no cuenta).
 *      Fail-closed: si no se puede comprobar, no sale.
 *   6. NO A QUIEN YA COMPRÓ (`datos.no_si_ejecuto` / `noSiEjecuto`), ni a quien está con una persona
 *      (estado 'humano' y, en ManyChat, el portón: `releerManyChat`). La etiqueta frena TODOS los caminos.
 *   7. EL HORARIO del negocio (`horario`): lo que cae afuera se corre a la próxima apertura, no se pierde;
 *      y lo que quedó viejo NO se manda tarde (`venceHoras`).
 *   8. LA GUARDA CUENTA EL TEXTO QUE SALIÓ, no solo el tipo: el mismo texto no sale dos veces
 *      a la misma charla en la ventana, aunque venga con otra clave.
 *   9. EL RELOJ SE PUEDE AVANZAR (`ahora`): un toque se prueba moviendo el reloj HASTA QUE SALGA (un toque "corrido" que se recalculaba desde datos que no cambian daba siempre la misma hora
 *      y quedaba en bucle; ningún test lo veía porque ninguno esperaba a que saliera).
 */

export type Envio = {
  id: number;
  conversacion_id: number;
  tipo: string;
  texto: string | null;
  datos: Record<string, unknown>;
  programado_para: Date | string;
  estado: string;
  corrida: string | null;
  intentos: number;
  clave_idempotencia: string;
  creado_en: Date | string;
};

export async function programarEnvio(
  q: Consulta,
  e: { conversacionId: number; tipo: string; cuando: Date; texto?: string; datos?: Record<string, unknown>; clave?: string },
): Promise<{ id: number | null; yaExistia: boolean }> {
  const clave = e.clave ?? `${e.conversacionId}|${e.tipo}|${e.cuando.toISOString()}`;
  const [f] = await q<{ id: number }>(
    `INSERT INTO ag_envios (conversacion_id, tipo, texto, datos, programado_para, clave_idempotencia)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT (clave_idempotencia) DO NOTHING RETURNING id`,
    [e.conversacionId, e.tipo, e.texto ?? null, JSON.stringify(e.datos ?? {}), e.cuando, clave],
  );
  return { id: f?.id ?? null, yaExistia: !f };
}

/** Cancela lo programado y no enviado de una conversación (ej.: pidió que no le escriban más). */
export async function cancelarEnvios(q: Consulta, conversacionId: number, motivo: string) {
  await q(
    `UPDATE ag_envios SET estado = 'cancelado', motivo = $2 WHERE conversacion_id = $1 AND estado = 'programado'`,
    [conversacionId, motivo],
  );
}

export type OpcionesCorrida = {
  /** Manda el mensaje por el canal. Devuelve evidencia (el id del proveedor). NO tiene que tragarse errores. */
  enviar: (e: Envio, o: { claveIdempotencia: string }) => Promise<{ ok: boolean; evidencia?: Record<string, unknown>; error?: string }>;
  /** Lectura del CRM en lote, justo antes de la tanda: id del envío → motivo para NO mandarlo. */
  releer?: (envios: Envio[]) => Promise<Map<number, string>>;
  /** Tope por corrida: el horario de apertura acumula todo lo de la noche. Default 50. */
  tope?: number;
  reservaMin?: number;
  ventanaHoras?: number;
  /** Después de tantos intentos (reservas vencidas), queda fallido para que lo mire una persona. */
  maxIntentos?: number;
  /** El reloj de la corrida. Default: ahora. En los tests se avanza para ver salir un toque. */
  ahora?: Date;
  /** El horario del negocio: lo que cae afuera se corre a la próxima apertura. Sin esto, sale a cualquier hora. */
  horario?: Horario;
  /** Lo programado hace más de esto no se manda tarde: queda omitido. Default 24 h. */
  venceHoras?: number;
  /** Herramientas que, ejecutadas después de programar el envío, lo frenan (ej. ["registrar_pedido"]: ya compró). */
  noSiEjecuto?: string[];
  /**
   * Variante (un setter con cadencia): ningún envío programado a la misma charla a menos de estas horas de otro.
   * Default 0 (apagado): un recordatorio de turno el mismo día no la cumple.
   */
  entreEnviosHoras?: number;
  /**
   * Una validación propia contra la charla, justo antes de mandar (ej. una lectura del modelo: "¿este
   * toque sigue teniendo sentido?"). Devuelve el motivo para NO mandar, o null. Si tira, no sale.
   */
  validarAlSalir?: (e: Envio, charla: { texto: string; direccion: string }[]) => Promise<string | null>;
  /**
   * Cuánto se espera a `enviar`. ⭐ Tiene que ser MENOR que la reserva (default: la mitad): si un
   * envío colgado sobreviviera a su reserva, otra corrida la retomaría y lo mandaría de nuevo
   * mientras el primero sigue en el aire.
   */
  timeoutMs?: number;
  corrida?: string;
};

export type ResultadoCorrida = {
  corrida: string;
  reservados: number;
  enviados: number[];
  omitidos: { id: number; motivo: string }[];
  fallidos: { id: number; error: string }[];
  /** Los que cayeron fuera de horario y se corrieron a la próxima apertura. */
  corridos: { id: number; para: Date }[];
};

/**
 * Paso 1: la reserva. Atómica: dos corridas a la vez nunca toman la misma fila, y ninguna toma más
 * de `tope`.
 *
 * ⚠️ `= ANY(ARRAY(SELECT …))` y no `IN (SELECT …)`: con `IN`, Postgres puede volver a correr la
 * subconsulta una vez por fila, y cada vuelta reserva otras `tope` (pidiendo 5 se llevaba 40). Con
 * `ARRAY` la corre una sola vez. Depende del plan que elija, así que no se nota con pocos datos.
 */
export async function reservarEnvios(q: Consulta, corrida: string, tope: number, reservaMin: number, ahora: Date = new Date()): Promise<Envio[]> {
  const filas = await q<Envio>(
    `UPDATE ag_envios SET estado = 'enviando', corrida = $1, intentos = intentos + 1,
            reservado_hasta = now() + ($3 || ' minutes')::interval
      WHERE id = ANY(ARRAY(
        SELECT id FROM ag_envios
         WHERE programado_para <= $4
           AND (estado = 'programado' OR (estado = 'enviando' AND reservado_hasta < now()))
         ORDER BY programado_para, id
         LIMIT $2
         FOR UPDATE SKIP LOCKED))
        AND (estado = 'programado' OR (estado = 'enviando' AND reservado_hasta < now()))
      RETURNING id, conversacion_id, tipo, texto, datos, programado_para, estado, corrida, intentos,
                clave_idempotencia, creado_en`,
    [corrida, tope, String(reservaMin), ahora],
  );
  return filas.sort((a, b) => a.id - b.id);
}

/** Paso 3: ¿todavía corresponde mandarlo? Se lee JUSTO antes de cada envío, no al tomar la tanda. */
export async function motivoParaNoMandar(
  q: Consulta,
  e: Envio,
  ventanaHoras: number,
  o: { ahora?: Date; venceHoras?: number; noSiEjecuto?: string[]; entreEnviosHoras?: number } = {},
): Promise<string | null> {
  const ahora = o.ahora ?? new Date();
  const vence = o.venceHoras ?? 24;
  if (new Date(e.programado_para).getTime() < ahora.getTime() - vence * 3600_000) {
    return `venció: estaba para ${new Date(e.programado_para).toISOString()} y no se manda tarde`;
  }
  const [f] = await q<{ estado: string; contesto: boolean; repetido: boolean; mismo_texto: boolean; reciente: boolean }>(
    `SELECT c.estado,
            EXISTS (SELECT 1 FROM ag_mensajes m
                     WHERE m.conversacion_id = e.conversacion_id AND m.direccion = 'entrante'
                       AND m.creado_en > e.creado_en) AS contesto,
            EXISTS (SELECT 1 FROM ag_envios o
                     WHERE o.conversacion_id = e.conversacion_id AND o.tipo = e.tipo AND o.id <> e.id
                       AND ((o.estado = 'enviado' AND o.enviado_en > now() - ($2 || ' hours')::interval)
                         -- El mismo tipo EN VUELO en otra corrida también cuenta: si no, dos filas
                         -- duplicadas tomadas por dos corridas salen las dos. Desempata el id menor.
                         OR (o.estado = 'enviando' AND o.id < e.id AND o.reservado_hasta > now()))) AS repetido,
            -- La guarda cuenta el TEXTO que salió, no solo el tipo.
            (e.texto IS NOT NULL AND EXISTS (SELECT 1 FROM ag_envios o WHERE o.conversacion_id = e.conversacion_id AND o.id <> e.id
                     AND o.estado = 'enviado' AND o.texto = e.texto AND o.enviado_en > now() - ($2 || ' hours')::interval)) AS mismo_texto,
            ($3::float8 > 0 AND EXISTS (SELECT 1 FROM ag_envios o WHERE o.conversacion_id = e.conversacion_id AND o.id <> e.id
                     AND o.estado = 'enviado' AND o.enviado_en > now() - ($3::float8 * interval '1 hour'))) AS reciente
       FROM ag_envios e JOIN ag_conversaciones c ON c.id = e.conversacion_id
      WHERE e.id = $1`,
    [e.id, String(ventanaHoras), o.entreEnviosHoras ?? 0],
  );
  if (!f) return "el envío ya no existe";
  if (f.estado !== "activa") return `la conversación está "${f.estado}"`;
  // Un estado que vence no vuelve a disparar un envío: si la persona escribió
  // después de que esto se programó, la cadencia es otra. Para un recordatorio que tiene que
  // salir igual, se programa con datos.si_contesta = 'mandar'.
  if (f.contesto && e.datos?.si_contesta !== "mandar") return "la persona escribió después de que se programó";
  if (f.repetido) return `ya salió un "${e.tipo}" a esta conversación en las últimas ${ventanaHoras} h`;
  if (f.mismo_texto) return `ese mismo texto ya le salió en las últimas ${ventanaHoras} h`;
  if (f.reciente) return `ya le salió otro envío programado hace menos de ${o.entreEnviosHoras} h`;
  // No a quien ya compró: una herramienta del freno ejecutada después de programar el envío.
  const frenos = [...(o.noSiEjecuto ?? []), ...(Array.isArray(e.datos?.no_si_ejecuto) ? (e.datos.no_si_ejecuto as string[]) : [])];
  if (frenos.length) {
    const [h] = await q<{ herramienta: string }>(
      `SELECT herramienta FROM ag_operaciones WHERE conversacion_id = $1 AND herramienta = ANY($2::text[]) AND estado = 'ejecutada'
          AND COALESCE(ejecutada_en, creada_en) > $3 LIMIT 1`,
      [e.conversacion_id, frenos, e.creado_en],
    );
    if (h) return `ya hizo "${h.herramienta}" después de que se programó`;
  }
  return await loQueAfirmaNoEstaEnLaCharla(q, e);
}

/**
 * ⭐ Lo que el toque AFIRMA tiene que estar en la charla al salir. `datos.requiere`:
 *   · `herramienta`: una operación de esa herramienta ejecutada en la conversación ("tu pedido");
 *   · `texto`: un mensaje del agente que SALIÓ y lo contiene ("el presupuesto que te mandé").
 * Se mira lo que salió: un mensaje con `entrega = fallida` no cuenta (la persona no lo vio). Si el
 * requisito está mal escrito, no se puede comprobar: no sale (fail-closed).
 */
async function loQueAfirmaNoEstaEnLaCharla(q: Consulta, e: Envio): Promise<string | null> {
  const req = e.datos?.requiere as { herramienta?: unknown; texto?: unknown } | undefined;
  if (req === undefined || req === null) return null;
  if (typeof req !== "object" || (!req.herramienta && !req.texto)) return "el toque declara qué afirma pero no se puede comprobar: no sale";
  if (req.herramienta) {
    const [h] = await q(`SELECT 1 FROM ag_operaciones WHERE conversacion_id = $1 AND herramienta = $2 AND estado = 'ejecutada' LIMIT 1`, [e.conversacion_id, String(req.herramienta)]);
    if (!h) return `el toque afirma "${req.herramienta}" y la charla no lo tiene ejecutado`;
  }
  if (req.texto) {
    const [m] = await q(
      `SELECT 1 FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente' AND position($2 in texto) > 0
          AND COALESCE(meta->>'entrega', '') <> 'fallida' LIMIT 1`,
      [e.conversacion_id, String(req.texto)],
    );
    if (!m) return `el toque nombra «${req.texto}» y eso nunca le salió a la persona`;
  }
  return null;
}

export async function correrEnvios(q: Consulta, o: OpcionesCorrida): Promise<ResultadoCorrida> {
  const corrida = o.corrida ?? `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ventana = o.ventanaHoras ?? 6;
  const res: ResultadoCorrida = { corrida, reservados: 0, enviados: [], omitidos: [], fallidos: [], corridos: [] };
  const ahora = o.ahora ?? new Date();

  const reservaMin = o.reservaMin ?? 10;
  const timeoutMs = Math.min(o.timeoutMs ?? (reservaMin * 60_000) / 2, (reservaMin * 60_000) / 2);
  const tanda = await reservarEnvios(q, corrida, o.tope ?? 50, reservaMin, ahora);
  res.reservados = tanda.length;
  const delCrm = o.releer && tanda.length ? await o.releer(tanda) : new Map<number, string>();

  // Cada cierre exige `corrida = $2`: si la reserva venció y otra corrida la retomó, esta ya no
  // la puede marcar (y su resultado queda en el log de la corrida, no pisando el de la otra).
  const cerrar = (id: number, estado: string, extra: { motivo?: string; evidencia?: unknown } = {}) =>
    q(
      `UPDATE ag_envios SET estado = $3, motivo = $4, evidencia = $5::jsonb, reservado_hasta = NULL,
              enviado_en = CASE WHEN $3 = 'enviado' THEN now() ELSE enviado_en END
        WHERE id = $1 AND corrida = $2 AND estado = 'enviando' RETURNING id`,
      [id, corrida, estado, extra.motivo ?? null, JSON.stringify(extra.evidencia ?? null)],
    );

  for (const e of tanda) {
    if (e.intentos > (o.maxIntentos ?? 3)) {
      await cerrar(e.id, "fallido", { motivo: "demasiados intentos: revisar a mano si salió" });
      res.fallidos.push({ id: e.id, error: "demasiados intentos" });
      continue;
    }
    // Lo vencido se mira ANTES de correrlo de horario: correrlo le cambia la fecha y saldría tarde.
    const vence = o.venceHoras ?? 24;
    if (new Date(e.programado_para).getTime() < ahora.getTime() - vence * 3600_000) {
      const m = `venció: estaba para ${new Date(e.programado_para).toISOString()} y no se manda tarde`;
      await cerrar(e.id, "omitido", { motivo: m });
      res.omitidos.push({ id: e.id, motivo: m });
      continue;
    }
    // Fuera de horario no se manda ni se pierde: se corre a la próxima apertura (y no gasta un intento).
    if (o.horario && !dentroDelHorario(ahora, o.horario)) {
      const para = proximaApertura(ahora, o.horario);
      const movido = await q(
        `UPDATE ag_envios SET estado = 'programado', programado_para = $3, corrida = NULL, reservado_hasta = NULL,
                intentos = GREATEST(intentos - 1, 0), motivo = 'fuera de horario: corrido a la apertura'
          WHERE id = $1 AND corrida = $2 AND estado = 'enviando' RETURNING id`,
        [e.id, corrida, para],
      );
      if (movido.length) res.corridos.push({ id: e.id, para });
      continue;
    }
    let motivo = delCrm.get(e.id) ?? (await motivoParaNoMandar(q, e, ventana, { ahora, venceHoras: o.venceHoras, noSiEjecuto: o.noSiEjecuto, entreEnviosHoras: o.entreEnviosHoras }));
    if (!motivo && o.validarAlSalir) {
      try {
        const charla = await q<{ texto: string; direccion: string }>(
          `SELECT texto, direccion FROM (SELECT id, texto, direccion FROM ag_mensajes WHERE conversacion_id = $1 ORDER BY id DESC LIMIT 30) u ORDER BY id`,
          [e.conversacion_id],
        );
        motivo = await o.validarAlSalir(e, charla);
      } catch (err: any) {
        motivo = "no se pudo validar contra la charla (" + (err?.message ?? String(err)) + "): no sale";
      }
    }
    if (motivo) {
      await cerrar(e.id, "omitido", { motivo });
      res.omitidos.push({ id: e.id, motivo });
      continue;
    }
    // ⭐ Justo antes de mandar, la reserva se RENUEVA y se comprueba que sigue siendo de esta
    // corrida. Si la tanda tardó más que la reserva (envíos lentos), otra corrida pudo retomar esta
    // fila: entonces es suya y esta no la toca.
    const sigue = await q(
      `UPDATE ag_envios SET reservado_hasta = now() + ($3 || ' minutes')::interval
        WHERE id = $1 AND corrida = $2 AND estado = 'enviando' RETURNING id`,
      [e.id, corrida, String(reservaMin)],
    );
    if (!sigue.length) continue;

    let r: Awaited<ReturnType<OpcionesCorrida["enviar"]>>;
    let corte: ReturnType<typeof setTimeout> | undefined;
    try {
      r = await Promise.race([
        o.enviar(e, { claveIdempotencia: e.clave_idempotencia }),
        new Promise<never>((_, no) => { corte = setTimeout(() => no(new Error("TIMEOUT")), timeoutMs); }),
      ]);
    } catch (err: any) {
      r = {
        ok: false,
        // Sin respuesta no se sabe si salió: queda fallido (terminal, no se reintenta solo) para
        // que lo mire una persona. Reintentarlo es arriesgar el doble envío.
        error: err?.message === "TIMEOUT" ? `el canal no respondió en ${timeoutMs} ms: revisar si salió antes de reintentar` : String(err?.message ?? err),
      };
    } finally {
      clearTimeout(corte);
    }
    if (!r.ok) {
      // Falla RUIDOSA: queda 'fallido' con el error, a la vista del monitor (el peor fallo
      // es el que deja todo en "success").
      await cerrar(e.id, "fallido", { motivo: r.error ?? "el canal rechazó sin decir por qué" });
      res.fallidos.push({ id: e.id, error: r.error ?? "rechazado" });
      continue;
    }
    const cerrada = await cerrar(e.id, "enviado", { evidencia: r.evidencia ?? null });
    // Si el cierre no tomó la fila, otra corrida la tiene: no se registra un mensaje que no es nuestro.
    if (!cerrada.length) continue;
    if (e.texto) await guardarMensaje(q, e.conversacion_id, "saliente", e.texto, null, { envio_id: e.id, tipo: e.tipo });
    res.enviados.push(e.id);
  }
  return res;
}
