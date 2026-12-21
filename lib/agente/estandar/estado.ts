import type { Consulta, Hecho, Hechos, Operacion, OrigenHecho } from "./tipos";

/**
 * EL ESTADO GUARDADO del agente estándar, sobre `db/004_agente_estandar.sql`.
 *
 * ⭐ Ningún dato de aquí lo escribe el modelo directo. Los hechos 'dicho' entran por la
 * herramienta interna `anotar_dato` (que valida la clave), los 'verificado' los escribe una
 * herramienta del cliente después de consultar, y las operaciones las escribe el motor.
 *
 * Todo con sentencias sueltas (sin transacciones) para que alcance con la `q` del proyecto.
 * Donde importa la carrera, la sentencia es atómica por sí misma: UPDATE … WHERE estado = …
 * RETURNING, o INSERT … ON CONFLICT.
 */

// ── conversaciones ──────────────────────────────────────────────────────────

export async function abrirConversacion(
  q: Consulta,
  canal: string,
  contactoRef: string,
  opciones: { esPrueba?: boolean; suscriptorRef?: string | null } = {},
): Promise<number> {
  const [fila] = await q<{ id: number }>(
    `INSERT INTO ag_conversaciones (canal, contacto_ref, es_prueba, suscriptor_ref)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (canal, contacto_ref) DO UPDATE
       SET actualizada_en = now(), suscriptor_ref = COALESCE(EXCLUDED.suscriptor_ref, ag_conversaciones.suscriptor_ref)
     RETURNING id`,
    [canal, contactoRef, opciones.esPrueba === true, opciones.suscriptorRef ?? null],
  );
  return fila!.id;
}

export async function leerConversacion(q: Consulta, id: number) {
  const [c] = await q<{ id: number; canal: string; contacto_ref: string; estado: string; es_prueba: boolean }>(
    `SELECT id, canal, contacto_ref, estado, es_prueba FROM ag_conversaciones WHERE id = $1`,
    [id],
  );
  return c ?? null;
}

/** perdida | cerrada | humano frenan los envíos programados. Ver envios.ts. */
export async function marcarConversacion(q: Consulta, id: number, estado: string) {
  await q(`UPDATE ag_conversaciones SET estado = $2, actualizada_en = now() WHERE id = $1`, [id, estado]);
}

/**
 * El candado del turno: dos turnos de la MISMA charla no corren a la vez, porque los dos
 * leerían el mismo estado y escribirían encima. Vence solo (por si el proceso se cae a mitad).
 * Devuelve true si lo tomó.
 */
export async function tomarConversacion(q: Consulta, id: number, dueno: string, segundos = 600): Promise<boolean> {
  // 600 s: un turno con el modelo lento llega a varios minutos (pasos × timeout × reintentos), y
  // un candado que vence a mitad de turno deja entrar a otro sobre el mismo estado.
  const filas = await q(
    `UPDATE ag_conversaciones
        SET ocupada_hasta = now() + ($2 || ' seconds')::interval, ocupada_por = $3
      WHERE id = $1 AND (ocupada_hasta IS NULL OR ocupada_hasta < now())
      RETURNING id`,
    [id, String(segundos), dueno],
  );
  return filas.length === 1;
}

/** Suelta el candado solo si sigue siendo de `dueno`: si venció y lo tomó otro, no se lo saca. */
export async function soltarConversacion(q: Consulta, id: number, dueno: string) {
  await q(
    `UPDATE ag_conversaciones SET ocupada_hasta = NULL, ocupada_por = NULL, actualizada_en = now()
      WHERE id = $1 AND ocupada_por = $2`,
    [id, dueno],
  );
}

// ── turnos y mensajes ───────────────────────────────────────────────────────

export async function abrirTurno(q: Consulta, conversacionId: number, entrada: string): Promise<number> {
  const [t] = await q<{ id: number }>(
    `INSERT INTO ag_turnos (conversacion_id, entrada) VALUES ($1, $2) RETURNING id`,
    [conversacionId, entrada],
  );
  return t!.id;
}

export async function cerrarTurno(
  q: Consulta,
  turnoId: number,
  t: { respuesta: string | null; fuente: string; detalle: unknown; tokensEntrada: number; tokensSalida: number; costoUsd: number | null },
) {
  await q(
    `UPDATE ag_turnos
        SET respuesta = $2, fuente = $3, detalle = $4::jsonb, tokens_entrada = $5, tokens_salida = $6,
            costo_usd = $7, terminado_en = now()
      WHERE id = $1`,
    [turnoId, t.respuesta, t.fuente, JSON.stringify(t.detalle), t.tokensEntrada, t.tokensSalida, t.costoUsd],
  );
}

export async function guardarMensaje(
  q: Consulta,
  conversacionId: number,
  direccion: "entrante" | "saliente",
  texto: string,
  turnoId: number | null = null,
  meta: Record<string, unknown> = {},
) {
  await q(
    `INSERT INTO ag_mensajes (conversacion_id, turno_id, direccion, texto, meta) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [conversacionId, turnoId, direccion, texto, JSON.stringify(meta)],
  );
}

/** Los últimos `n` mensajes, en orden. Es contexto para el modelo, NO la memoria del caso. */
export async function historial(q: Consulta, conversacionId: number, n: number) {
  const filas = await q<{ direccion: "entrante" | "saliente"; texto: string }>(
    `SELECT direccion, texto FROM (
       SELECT id, direccion, texto FROM ag_mensajes WHERE conversacion_id = $1 ORDER BY id DESC LIMIT $2
     ) u ORDER BY id`,
    [conversacionId, n],
  );
  return filas;
}

// ── hechos ──────────────────────────────────────────────────────────────────

export async function hechosVigentes(q: Consulta, conversacionId: number): Promise<Hechos> {
  const filas = await q<Hecho>(
    `SELECT id, dato, valor, origen, fuente, creado_en FROM ag_hechos
      WHERE conversacion_id = $1 AND vigente ORDER BY id`,
    [conversacionId],
  );
  const h: Hechos = {};
  for (const f of filas) h[f.dato] = f;
  return h;
}

/**
 * Anota un hecho. Si ya había uno vigente para el mismo dato:
 *   · mismo valor y mismo origen (o el nuevo es 'dicho' y el viejo 'verificado') → no hace nada:
 *     que la persona repita algo no le baja la categoría a un dato verificado;
 *   · distinto → la fila vieja queda como historia (vigente=false) y la nueva apunta a ella.
 *     Eso es "lo corregido": se sabe qué se creía antes y cuándo cambió.
 */
export async function anotarHecho(
  q: Consulta,
  conversacionId: number,
  turnoId: number | null,
  dato: string,
  valor: unknown,
  origen: OrigenHecho,
  fuente: string | null = null,
): Promise<{ cambio: boolean; anterior: unknown }> {
  const [previo] = await q<{ id: number; valor: unknown; origen: OrigenHecho }>(
    `SELECT id, valor, origen FROM ag_hechos WHERE conversacion_id = $1 AND dato = $2 AND vigente
      ORDER BY id DESC LIMIT 1`,
    [conversacionId, dato],
  );
  const igual = previo && JSON.stringify(previo.valor) === JSON.stringify(valor);
  if (igual && (previo!.origen === origen || previo!.origen === "verificado")) {
    return { cambio: false, anterior: previo!.valor };
  }
  if (previo) await q(`UPDATE ag_hechos SET vigente = false WHERE id = $1`, [previo.id]);
  await q(
    `INSERT INTO ag_hechos (conversacion_id, turno_id, dato, valor, origen, fuente, reemplaza_a)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [conversacionId, turnoId, dato, JSON.stringify(valor ?? null), origen, fuente, previo?.id ?? null],
  );
  return { cambio: true, anterior: previo?.valor ?? null };
}

// ── operaciones ─────────────────────────────────────────────────────────────

const COLUMNAS_OP = `id, conversacion_id, turno_id, herramienta, tipo, datos, estado, requiere_confirmacion,
  resumen, contexto, confirmada_turno_id, resultado, evidencia, error, clave_idempotencia, creada_en`;

export async function operacionesDe(q: Consulta, conversacionId: number): Promise<Operacion[]> {
  return q<Operacion>(`SELECT ${COLUMNAS_OP} FROM ag_operaciones WHERE conversacion_id = $1 ORDER BY id`, [conversacionId]);
}

export async function leerOperacion(q: Consulta, id: number): Promise<Operacion | null> {
  const [o] = await q<Operacion>(`SELECT ${COLUMNAS_OP} FROM ag_operaciones WHERE id = $1`, [id]);
  return o ?? null;
}

/**
 * Registra una operación nueva. Si la clave de idempotencia ya está viva (pendiente,
 * ejecutando o ejecutada), NO crea otra: devuelve la existente con `yaExistia: true`.
 * El índice único parcial es el que lo garantiza, no un SELECT previo.
 */
export async function crearOperacion(
  q: Consulta,
  o: {
    conversacionId: number; turnoId: number; herramienta: string; tipo: "consulta" | "accion";
    datos: Record<string, unknown>; estado: "pendiente" | "ejecutando"; requiereConfirmacion: boolean;
    resumen: string | null; clave: string | null; contexto?: Record<string, unknown> | null;
  },
): Promise<{ op: Operacion; yaExistia: boolean }> {
  const nuevas = await q<Operacion>(
    `INSERT INTO ag_operaciones
       (conversacion_id, turno_id, herramienta, tipo, datos, estado, requiere_confirmacion, resumen, clave_idempotencia, contexto)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb)
     ON CONFLICT DO NOTHING
     RETURNING ${COLUMNAS_OP}`,
    [o.conversacionId, o.turnoId, o.herramienta, o.tipo, JSON.stringify(o.datos), o.estado,
      o.requiereConfirmacion, o.resumen, o.clave, o.contexto ? JSON.stringify(o.contexto) : null],
  );
  if (nuevas[0]) return { op: nuevas[0], yaExistia: false };
  const [viva] = await q<Operacion>(
    `SELECT ${COLUMNAS_OP} FROM ag_operaciones
      WHERE clave_idempotencia = $1 AND estado IN ('pendiente', 'ejecutando', 'ejecutada')
      ORDER BY id DESC LIMIT 1`,
    [o.clave],
  );
  if (!viva) throw new Error("conflicto de idempotencia sin operación viva");
  return { op: viva, yaExistia: true };
}

/**
 * Pasa una operación pendiente a 'ejecutando'. Atómico: si dos turnos (o dos reintentos del
 * canal) confirman a la vez, solo uno la toma y el otro recibe null.
 */
export async function tomarOperacion(
  q: Consulta,
  id: number,
  conversacionId: number,
  turnoConfirma: number,
): Promise<Operacion | null> {
  const [o] = await q<Operacion>(
    `UPDATE ag_operaciones SET estado = 'ejecutando', confirmada_turno_id = $3
      WHERE id = $1 AND conversacion_id = $2 AND estado = 'pendiente'
      RETURNING ${COLUMNAS_OP}`,
    [id, conversacionId, turnoConfirma],
  );
  return o ?? null;
}

export async function terminarOperacion(
  q: Consulta,
  id: number,
  r: { estado: "ejecutada" | "fallida"; resultado?: unknown; evidencia?: unknown; error?: string | null },
) {
  await q(
    `UPDATE ag_operaciones
        SET estado = $2, resultado = $3::jsonb, evidencia = $4::jsonb, error = $5,
            ejecutada_en = CASE WHEN $2 = 'ejecutada' THEN now() ELSE NULL END
      WHERE id = $1 AND estado = 'ejecutando'`,
    [id, r.estado, JSON.stringify(r.resultado ?? null), JSON.stringify(r.evidencia ?? null), r.error ?? null],
  );
}

/** cancelada | reemplazada | vencida. Solo sobre pendientes: lo ejecutado no se des-ejecuta. */
export async function descartarOperacion(
  q: Consulta,
  id: number,
  estado: "cancelada" | "reemplazada" | "vencida",
  motivo: string,
): Promise<boolean> {
  const filas = await q(
    `UPDATE ag_operaciones SET estado = $2, error = $3 WHERE id = $1 AND estado = 'pendiente' RETURNING id`,
    [id, estado, motivo],
  );
  return filas.length === 1;
}

/**
 * Lo que quedó esperando confirmación demasiado tiempo se vence: un "sí" de mañana no confirma
 * el resumen de hoy (los precios, el stock o la agenda pudieron cambiar). Devuelve los ids.
 */
export async function vencerPendientes(q: Consulta, conversacionId: number, minutos: number): Promise<number[]> {
  const filas = await q<{ id: number }>(
    `UPDATE ag_operaciones SET estado = 'vencida', error = 'pasó el tiempo para confirmar'
      WHERE conversacion_id = $1 AND estado = 'pendiente'
        AND creada_en < now() - ($2 || ' minutes')::interval
      RETURNING id`,
    [conversacionId, String(minutos)],
  );
  return filas.map((f) => f.id);
}

/**
 * ¿Le llegó a la persona el resumen de esta operación? Es decir: ¿el último mensaje que SALIÓ, en un
 * turno anterior, la declaró en pide_confirmacion? No alcanza con que la pendiente sea de un turno
 * anterior: si ese turno terminó en el respaldo, la persona nunca vio el resumen, y su "sí" es a
 * otra cosa (lo encontró tests/invariantes.mts). Y si el canal informó que ese mensaje NO
 * salió (`entrega = fallida`), tampoco lo vio: guardar el mensaje no prueba que llegó.
 */
export async function resumenMostrado(q: Consulta, conversacionId: number, operacionId: number, antesDelTurno: number) {
  // El ÚLTIMO mensaje que salió antes de este turno: el "sí" de la persona contesta a lo último que vio.
  // Un resumen de dos mensajes atrás, tapado por otra respuesta, ya no es lo que confirma
  // (lo que el agente ofreció es estado, y se reconoce por el mensaje que mandó).
  const [ultimo] = await q<{ muestra: boolean; entrega: string | null }>(
    `SELECT meta->'pide_confirmacion' @> to_jsonb($2::int) AS muestra, meta->>'entrega' AS entrega FROM ag_mensajes
      WHERE conversacion_id = $1 AND direccion = 'saliente'
        -- el aviso de una falla técnica no tapa el resumen: el "sí" seguía siendo a ese resumen
        AND COALESCE(meta->>'fuente', '') <> 'falla'
        -- antes de este turno, incluidos los envíos programados (no tienen turno): si después del resumen
        -- salió un seguimiento, el "sí" contesta al seguimiento.
        AND id < COALESCE((SELECT min(id) FROM ag_mensajes WHERE turno_id = $3), 2147483647)
      ORDER BY id DESC LIMIT 1`,
    [conversacionId, operacionId, antesDelTurno],
  );
  return !!ultimo?.muestra && ultimo.entrega !== "fallida";
}

/**
 * La misma acción con los mismos datos que sigue viva: pendiente, en curso, o ya ejecutada EN ESTE
 * TURNO (si el modelo la vuelve a pedir después de confirmarla, no es un pedido nuevo).
 */
export async function operacionViva(
  q: Consulta,
  conversacionId: number,
  prefijoClave: string,
  turnoId: number,
): Promise<Operacion | null> {
  const [o] = await q<Operacion>(
    `SELECT ${COLUMNAS_OP} FROM ag_operaciones
      WHERE conversacion_id = $1 AND starts_with(clave_idempotencia, $2)
        AND (estado IN ('pendiente', 'ejecutando')
             OR (estado = 'ejecutada' AND (turno_id = $3 OR confirmada_turno_id = $3)))
      ORDER BY id DESC LIMIT 1`,
    [conversacionId, prefijoClave, turnoId],
  );
  return o ?? null;
}

// ── lo que salió ────────────────────────────────────────────────────────────

/** Los últimos `n` mensajes del agente de las últimas `horas` (texto y lo que declararon), en orden. Para los controles del motor. */
export async function salientes(q: Consulta, conversacionId: number, n: number, horas = 24) {
  return q<{ texto: string; meta: Record<string, any> }>(
    `SELECT texto, meta FROM (
       SELECT id, texto, meta FROM ag_mensajes WHERE conversacion_id = $1 AND direccion = 'saliente'
          AND creado_en > now() - ($3 || ' hours')::interval ORDER BY id DESC LIMIT $2
     ) u ORDER BY id`,
    [conversacionId, n, String(horas)],
  );
}

/** El último mensaje del agente: de dónde salió (modelo, respaldo, falla…) y cuándo. */
export async function ultimaSaliente(q: Consulta, conversacionId: number) {
  const [m] = await q<{ fuente: string | null; creado_en: Date }>(
    `SELECT meta->>'fuente' AS fuente, creado_en FROM ag_mensajes
      WHERE conversacion_id = $1 AND direccion = 'saliente' ORDER BY id DESC LIMIT 1`,
    [conversacionId],
  );
  return m ?? null;
}

/**
 * Lo que el puente del canal (n8n) informa después de mandar la respuesta de un turno.
 *
 * ⚠️ "aceptado" es lo máximo que dice ManyChat: su `success` NO es "llegó" (CAPACIDADES: audios y PDF
 * por `sendContent` dan success y no salen; sin saldo, también). Por eso hay tres estados y ninguno se
 * llama "entregado": `aceptado` (el canal lo tomó), `fallida` (el canal lo rechazó: la persona no lo
 * vio) y `pendiente` (nadie informó todavía; si dura, es una salida sin confirmar en /salud). Un
 * resumen que salió en un mensaje `fallida` no cuenta como mostrado (ver resumenMostrado).
 */
export async function marcarEntrega(q: Consulta, turnoId: number, r: { ok: boolean; detalle?: string }) {
  const filas = await q<{ id: number }>(
    `UPDATE ag_mensajes SET meta = meta || jsonb_build_object('entrega', $2::text, 'entrega_detalle', $3::text, 'entrega_en', now())
      WHERE turno_id = $1 AND direccion = 'saliente'
        -- lo que ya salió no vuelve atrás: un reintento frenado no pisa un 'aceptado'
        AND ($2::text = 'aceptado' OR coalesce(meta->>'entrega', '') <> 'aceptado') RETURNING id`,
    [turnoId, r.ok ? "aceptado" : "fallida", r.detalle ?? null],
  );
  return filas.length;
}
