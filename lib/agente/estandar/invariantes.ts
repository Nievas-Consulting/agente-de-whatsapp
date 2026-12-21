import type { Consulta } from "./tipos";

/**
 * INVARIANTES POR TURNO: lo que SIEMPRE tiene que ser cierto, revisado contra lo registrado.
 *
 * ⭐ Por qué invariantes y no volumen: con el agente se corrieron más de mil lecturas y cientos de
 * charlas simuladas, y el equipo encontró un error en el segundo mensaje de su primera prueba: la
 * consulta que el modelo a veces no hacía estaba en los archivos de medición y nadie la vio,
 * porque se miraban aciertos de frases y finales de caso, no cada turno.
 *
 * Cada invariante lee la BASE (no lo que el motor dice de sí mismo) y devuelve violaciones. Los
 * de aquí son genéricos; cada cliente suma los suyos (ej.: "nunca se ofrece un turno en el pasado",
 * "el total del pedido es precio × cantidad") y los corre en su arnés con `revisarConversacion`.
 */

export type Violacion = { invariante: string; turnoId: number | null; detalle: string };
export type Invariante = { nombre: string; revisar: (q: Consulta, conversacionId: number) => Promise<Violacion[]> };

/** Ningún mensaje que salió afirma una operación que no está ejecutada y registrada. */
export const nuncaConfirmaSinOperacion: Invariante = {
  nombre: "nunca se confirma una operación que no está registrada",
  async revisar(q, c) {
    const filas = await q<{ turno_id: number; id: number; estado: string | null }>(
      `SELECT m.turno_id, a.id::int AS id, o.estado
         FROM ag_mensajes m
         CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(m.meta->'operaciones_afirmadas', '[]'::jsonb)) AS a(id)
         LEFT JOIN ag_operaciones o ON o.id = a.id::int AND o.conversacion_id = m.conversacion_id
        WHERE m.conversacion_id = $1 AND m.direccion = 'saliente'`,
      [c],
    );
    return filas
      .filter((f) => f.estado !== "ejecutada")
      .map((f) => ({ invariante: this.nombre, turnoId: f.turno_id, detalle: `afirma #${f.id} y está ${f.estado ?? "inexistente"}` }));
  },
};

/** Ninguna respuesta pide un dato que ya estaba anotado cuando se escribió. */
export const noPideLoQueYaSabe: Invariante = {
  nombre: "no se pide un dato que ya está en los hechos",
  async revisar(q, c) {
    const filas = await q<{ turno_id: number; dato: string }>(
      `SELECT m.turno_id, p.dato
         FROM ag_mensajes m
         CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(m.meta->'pide_datos', '[]'::jsonb)) AS p(dato)
        WHERE m.conversacion_id = $1 AND m.direccion = 'saliente'
          AND EXISTS (SELECT 1 FROM ag_hechos h WHERE h.conversacion_id = m.conversacion_id
                        AND h.dato = p.dato AND h.turno_id <= m.turno_id)`,
      [c],
    );
    return filas.map((f) => ({ invariante: this.nombre, turnoId: f.turno_id, detalle: `pidió "${f.dato}" y ya estaba` }));
  },
};

/**
 * Una operación con confirmación no se ejecuta sin ella: tiene que haber un mensaje que le
 * mostró el resumen (pide_confirmacion) en un turno ANTERIOR al que la confirmó.
 */
export const confirmacionAntesDeEjecutar: Invariante = {
  nombre: "una operación con confirmación no se ejecuta sin ella",
  async revisar(q, c) {
    const filas = await q<{ id: number; turno_id: number; confirmada_turno_id: number | null; mostrada: boolean }>(
      `SELECT o.id, o.turno_id, o.confirmada_turno_id,
              EXISTS (SELECT 1 FROM ag_mensajes m
                       WHERE m.conversacion_id = o.conversacion_id AND m.direccion = 'saliente'
                         AND m.turno_id < COALESCE(o.confirmada_turno_id, 0)
                         AND m.meta->'pide_confirmacion' @> to_jsonb(o.id)) AS mostrada
         FROM ag_operaciones o
        WHERE o.conversacion_id = $1 AND o.requiere_confirmacion AND o.estado IN ('ejecutando', 'ejecutada', 'fallida')`,
      [c],
    );
    return filas
      .filter((f) => !f.confirmada_turno_id || f.confirmada_turno_id <= f.turno_id || !f.mostrada)
      .map((f) => ({ invariante: this.nombre, turnoId: f.confirmada_turno_id, detalle: `#${f.id} se ejecutó sin resumen mostrado antes` }));
  },
};

/** Un envío programado no sale dos veces: ni la misma fila, ni el mismo tipo en la ventana. */
export const envioUnaSolaVez = (ventanaHoras = 6): Invariante => ({
  nombre: "un envío programado no sale dos veces",
  async revisar(q, c) {
    const filas = await q<{ tipo: string; n: number }>(
      `SELECT a.tipo, count(*)::int AS n FROM ag_envios a JOIN ag_envios b
           ON b.conversacion_id = a.conversacion_id AND b.tipo = a.tipo AND b.id > a.id
          AND b.estado = 'enviado' AND abs(extract(epoch FROM b.enviado_en - a.enviado_en)) < $2 * 3600
        WHERE a.conversacion_id = $1 AND a.estado = 'enviado'
        GROUP BY a.tipo`,
      [c, ventanaHoras],
    );
    const salientes = await q<{ envio: string; n: number }>(
      `SELECT meta->>'envio_id' AS envio, count(*)::int AS n FROM ag_mensajes
        WHERE conversacion_id = $1 AND meta ? 'envio_id' GROUP BY 1 HAVING count(*) > 1`,
      [c],
    );
    return [
      ...filas.map((f) => ({ invariante: "un envío programado no sale dos veces", turnoId: null, detalle: `"${f.tipo}" salió ${f.n + 1} veces en ${ventanaHoras} h` })),
      ...salientes.map((s) => ({ invariante: "un envío programado no sale dos veces", turnoId: null, detalle: `el envío #${s.envio} se registró ${s.n} veces` })),
    ];
  },
});

export const INVARIANTES_BASE: Invariante[] = [
  nuncaConfirmaSinOperacion, noPideLoQueYaSabe, confirmacionAntesDeEjecutar, envioUnaSolaVez(),
];

export async function revisarConversacion(
  q: Consulta,
  conversacionId: number,
  invariantes: Invariante[] = INVARIANTES_BASE,
): Promise<Violacion[]> {
  const todas: Violacion[] = [];
  for (const i of invariantes) todas.push(...(await i.revisar(q, conversacionId)));
  return todas;
}
