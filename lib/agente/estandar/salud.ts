import type { Consulta } from "./tipos";

/**
 * /salud: lo que el monitor tiene que mirar, CONTADO EN LA BASE.
 *
 * ⭐ Con las métricas en memoria, un reinicio las ponía en cero justo cuando más importaban. Y el
 * peor fallo es el que deja todo en "success" (el saldo del proveedor en cero días enteros sin que
 * nadie se entere; un mensaje perdido con el 202 de n8n). Cada número de aquí es
 * una persona del otro lado que escribió y no recibió lo que tenía que recibir.
 *
 * `alertas` lista solo lo que hay que mirar YA; el resto es contexto. Una señal distingue la falla del
 * caso esperado: un respaldo no es una falla técnica, y un "ocupado" no es un error.
 */

export type Salud = {
  ok: boolean;
  alertas: string[];
  ventana_horas: number;
  turnos: number;
  /** Turnos donde el modelo no contestó (se reintentan). */
  fallas: number;
  /** Turnos que no pasaron la verificación y salieron por el respaldo. */
  respaldos: number;
  /** Turnos que salieron sin la frase que frenaba (escalón 2). */
  recortadas: number;
  /** Turnos que no se contestaron a propósito (un cierre o un contestador, `no_contestar`): contexto, no alerta. */
  callados: number;
  /** Turnos donde el control de texto roto cortó algo. */
  texto_roto: number;
  /** Mensajes de la persona sin tomar hace más de 3 minutos: nadie les está dando turno. */
  huerfanas: number;
  /** Mensajes que el agente NO pudo contestar y quedaron para una persona. */
  entradas_con_error: number;
  /** Respuestas que el canal rechazó (la persona no las recibió). */
  salidas_fallidas: number;
  /** Respuestas sin informe del canal hace más de 10 minutos: no se sabe si salieron. */
  salidas_sin_confirmar: number;
  /** Derivaciones cuyo aviso al equipo no salió. */
  derivaciones_sin_aviso: number;
  /** Etiquetas del portón que no se pudieron poner: el agente podría hablar encima de una persona. */
  portones_fallidos: number;
  /** Charlas que atiende una persona ahora. */
  con_una_persona: number;
  envios_fallidos: number;
};

export async function estadoDeSalud(q: Consulta, o: { horas?: number } = {}): Promise<Salud> {
  const h = String(o.horas ?? 24);
  const [t] = await q<any>(
    `SELECT count(*)::int AS turnos,
            count(*) FILTER (WHERE t.fuente = 'falla')::int AS fallas,
            count(*) FILTER (WHERE t.fuente = 'respaldo')::int AS respaldos,
            count(*) FILTER (WHERE t.fuente = 'recortada')::int AS recortadas,
            count(*) FILTER (WHERE t.fuente = 'callado')::int AS callados,
            count(*) FILTER (WHERE jsonb_array_length(COALESCE(t.detalle->'texto_roto', '[]'::jsonb)) > 0)::int AS texto_roto
       FROM ag_turnos t JOIN ag_conversaciones c ON c.id = t.conversacion_id
      WHERE NOT c.es_prueba AND t.creado_en > now() - ($1 || ' hours')::interval`,
    [h],
  );
  const [e] = await q<any>(
    `SELECT count(*) FILTER (WHERE e.tomada_en IS NULL AND e.recibida_en < now() - interval '3 minutes')::int AS huerfanas,
            -- Cerradas con error (las que se reintentan vuelven a quedar sin tomar; las que se contestan
            -- después limpian el error).
            count(*) FILTER (WHERE e.error IS NOT NULL AND e.tomada_en IS NOT NULL)::int AS entradas_con_error
       FROM ag_entradas e JOIN ag_conversaciones c ON c.id = e.conversacion_id
      WHERE NOT c.es_prueba AND e.recibida_en > now() - ($1 || ' hours')::interval`,
    [h],
  );
  const [m] = await q<any>(
    `SELECT count(*) FILTER (WHERE m.meta->>'entrega' = 'fallida')::int AS salidas_fallidas,
            count(*) FILTER (WHERE m.meta->>'entrega' = 'pendiente' AND m.creado_en < now() - interval '10 minutes')::int AS salidas_sin_confirmar
       FROM ag_mensajes m JOIN ag_conversaciones c ON c.id = m.conversacion_id
      WHERE NOT c.es_prueba AND m.direccion = 'saliente' AND m.creado_en > now() - ($1 || ' hours')::interval`,
    [h],
  );
  const [d] = await q<any>(
    `SELECT count(*) FILTER (WHERE estado = 'sin_aviso')::int AS derivaciones_sin_aviso,
            count(*) FILTER (WHERE porton = 'fallo')::int AS portones_fallidos
       FROM ag_derivaciones WHERE NOT es_prueba AND creada_en > now() - ($1 || ' hours')::interval`,
    [h],
  );
  const [c] = await q<any>(`SELECT count(*)::int AS con_una_persona FROM ag_conversaciones WHERE estado = 'humano' AND NOT es_prueba`);
  const [v] = await q<any>(
    `SELECT count(*)::int AS envios_fallidos FROM ag_envios WHERE estado = 'fallido' AND COALESCE(enviado_en, programado_para) > now() - ($1 || ' hours')::interval`,
    [h],
  );
  const s = { ...t, ...e, ...m, ...d, ...c, ...v };
  const alertas: string[] = [];
  if (s.huerfanas) alertas.push(`${s.huerfanas} mensaje(s) sin turno hace más de 3 min: ¿corre el barrido?`);
  if (s.entradas_con_error) alertas.push(`${s.entradas_con_error} mensaje(s) que el agente no pudo contestar: los tiene que ver una persona`);
  if (s.salidas_fallidas) alertas.push(`${s.salidas_fallidas} respuesta(s) que el canal rechazó (¿saldo del monedero de ManyChat?)`);
  if (s.salidas_sin_confirmar) alertas.push(`${s.salidas_sin_confirmar} respuesta(s) sin informe de entrega: ¿está cargado MANYCHAT_TOKEN en el servidor?`);
  if (s.derivaciones_sin_aviso) alertas.push(`${s.derivaciones_sin_aviso} derivación(es) sin aviso al equipo`);
  if (s.portones_fallidos) alertas.push(`${s.portones_fallidos} etiqueta(s) del portón sin poner: ponerla a mano en ManyChat`);
  if (s.fallas) alertas.push(`${s.fallas} turno(s) con falla técnica del modelo`);
  return { ok: alertas.length === 0, alertas, ventana_horas: Number(h), ...s };
}
