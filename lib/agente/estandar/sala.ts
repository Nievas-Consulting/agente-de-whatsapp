import { tokenOk } from "../payload";
import { abrirConversacion, marcarConversacion } from "./estado";
import { atenderTurno, conLaConversacion, type DependenciasMotor } from "./motor";
import { costoDelUso } from "./modelo";
import type { Consulta, DefinicionAgente } from "./tipos";

/**
 * LA SALA DE PRUEBA: una página con el MOTOR REAL para hablar con el agente antes del canal
 * (antes del canal, siempre una sala de prueba). Tres diferencias con el canal:
 *
 *   1. No escribe en las tablas del negocio: la conversación nace `es_prueba` y las herramientas
 *      lo reciben en `ctx.esPrueba` (ver la tienda de ejemplo).
 *   2. Tope de gasto propio, por día: una pestaña olvidada no quema la API del cliente.
 *   3. Guarda el detrás de escena de cada turno y lo muestra solo con ?detalle=1.
 *
 * Token PROPIO (SALA_TOKEN), distinto del del webhook: se apaga o rota la sala sin tocar el canal,
 * y el link que se comparte no sirve contra el endpoint que atiende a clientes reales. Sin token
 * válido: 404, no "acceso denegado" (eso confirmaría que la página existe).
 */

export const CANAL_SALA = "sala";

/** true solo si SALA_TOKEN está, coincide, y NO es el mismo secreto que el del webhook. */
export function salaHabilitada(token: string | undefined | null): boolean {
  const esperado = process.env.SALA_TOKEN;
  if (!esperado || !token) return false;
  if (process.env.AGENTE_TOKEN && esperado === process.env.AGENTE_TOKEN) {
    console.error("[sala] SALA_TOKEN es igual a AGENTE_TOKEN: la sala queda apagada hasta que sean distintos");
    return false;
  }
  return tokenOk(token, esperado);
}

export type ConsumoDelDia = { tokens: number; usd: number | null; topeTokens: number; topeUsd: number | null; superado: boolean };

/** Lo que la sala gastó hoy (todas las sesiones), contra su tope. */
export async function consumoDeLaSala(q: Consulta): Promise<ConsumoDelDia> {
  const [f] = await q<{ tokens: number; usd: number | null }>(
    `SELECT COALESCE(sum(t.tokens_entrada + t.tokens_salida), 0)::int AS tokens, sum(t.costo_usd)::float8 AS usd
       FROM ag_turnos t JOIN ag_conversaciones c ON c.id = t.conversacion_id
      WHERE c.canal = $1 AND t.creado_en > date_trunc('day', now())`,
    [CANAL_SALA],
  );
  // ⭐ El tope que manda es el de PLATA: con el índice del catálogo en el prompt, un turno
  // gasta ~19 k tokens y un tope en tokens se llena antes que el de USD (~190 turnos con 4 M). Con los
  // precios configurados, el default es USD 2 por día y los tokens quedan como red alta (por si falta el
  // precio). Sin precios, el costo no se puede calcular y el tope en tokens es el único. Un día de rondas
  // y verificador se sube con SALA_TOPE_USD_DIA_TEMPORAL y se baja al cerrar, anotado en la bitácora.
  const conPrecio = costoDelUso({ entrada: 1, salida: 1 }) !== null;
  const topeTokens = Number(process.env.SALA_TOPE_TOKENS_DIA ?? (conPrecio ? 12_000_000 : 300_000));
  const usdEnv = process.env.SALA_TOPE_USD_DIA_TEMPORAL ?? process.env.SALA_TOPE_USD_DIA;
  const topeUsd = usdEnv ? Number(usdEnv) : conPrecio ? 2 : null;
  const tokens = f?.tokens ?? 0;
  const usd = f?.usd ?? null;
  return { tokens, usd, topeTokens, topeUsd, superado: tokens >= topeTokens || (topeUsd !== null && usd !== null && usd >= topeUsd) };
}

/** Lo que muestra ?detalle=1 debajo de cada respuesta. */
export type DetalleDeLaSala = {
  fuente: string;
  herramientas: { nombre: string; ok: boolean; porque?: string; operacion_id?: number; estado?: string }[];
  operaciones: { id: number; herramienta: string; estado: string; evidencia: unknown; error: string | null }[];
  verificacion: { intento: number; ok: boolean; motivos: string[] }[];
  consumo: { pasos: number; tokens_entrada: number; tokens_salida: number; costo_usd: number | null; modelo: string };
  respaldo?: string;
  error?: string;
};

export async function turnoDeLaSala(
  agente: DefinicionAgente,
  dep: DependenciasMotor,
  e: { sesion: string; texto: string },
): Promise<{ respuesta: string; detalle: DetalleDeLaSala } | { error: string; status: number }> {
  const texto = e.texto.trim().slice(0, 2000);
  if (!/^[a-z0-9-]{8,64}$/i.test(e.sesion) || !texto) return { error: "pedido inválido", status: 400 };
  const consumo = await consumoDeLaSala(dep.q);
  if (consumo.superado) return { error: "la sala llegó a su tope de gasto de hoy", status: 429 };

  const conversacionId = await abrirConversacion(dep.q, CANAL_SALA, e.sesion, { esPrueba: true });
  // La sala va SIN espera para juntar mensajes: la persona mira la pantalla y 20 s parecen un cuelgue.
  const r = await conLaConversacion(dep.q, conversacionId, () => atenderTurno(agente, dep, { conversacionId, texto }));
  if (!r) return { error: "todavía estoy respondiendo el mensaje anterior", status: 409 };

  const ops = await dep.q<DetalleDeLaSala["operaciones"][number]>(
    `SELECT id, herramienta, estado, evidencia, error FROM ag_operaciones
      WHERE conversacion_id = $1 AND (turno_id = $2 OR confirmada_turno_id = $2) ORDER BY id`,
    [conversacionId, r.turnoId],
  );
  return {
    respuesta: r.respuesta,
    detalle: {
      fuente: r.fuente,
      herramientas: r.detalle.llamadas.map(({ nombre, ok, porque, operacion_id, estado }) => ({ nombre, ok, porque, operacion_id, estado })),
      operaciones: ops,
      verificacion: r.detalle.verificacion,
      consumo: {
        pasos: r.detalle.pasos, tokens_entrada: r.detalle.uso.entrada, tokens_salida: r.detalle.uso.salida,
        costo_usd: r.detalle.costo_usd, modelo: r.detalle.modelo,
      },
      respaldo: r.detalle.respaldo,
      error: r.detalle.error,
    },
  };
}

/** "Empezar de nuevo": la conversación vieja se cierra (queda para mirarla) y el navegador usa otra sesión. */
export async function reiniciarSala(q: Consulta, sesion: string) {
  const [c] = await q<{ id: number }>(`SELECT id FROM ag_conversaciones WHERE canal = $1 AND contacto_ref = $2`, [CANAL_SALA, sesion]);
  if (c) await marcarConversacion(q, c.id, "cerrada");
}
