/**
 * El modelo SIMULADO: las pruebas del agente estándar no llaman a OpenAI.
 *
 * Un guion es una función que recibe el pedido (los mensajes con los resultados de las
 * herramientas) y devuelve qué herramientas pide el "modelo" en este paso. Así se escriben a
 * mano los comportamientos que importan: incluidos los MALOS: afirmar lo que no se hizo,
 * confirmar en el mismo turno, pedir un dato que ya se tiene: y se prueba que el código los
 * ataja. Un modelo real se porta bien casi siempre; el esqueleto se prueba contra el casi.
 */
import type { LlamadaHerramienta, Modelo, PedidoModelo, PasoModelo } from "../../lib/agente/estandar/modelo";

let secuencia = 0;

export const llamar = (nombre: string, args: Record<string, unknown> = {}): LlamadaHerramienta => ({
  id: "call_" + ++secuencia,
  type: "function",
  function: { name: nombre, arguments: JSON.stringify(args) },
});

export const responder = (
  texto: string,
  d: { afirma?: number[]; confirma?: number[]; pide?: string[] } = {},
): LlamadaHerramienta =>
  llamar("responder", {
    texto,
    operaciones_afirmadas: d.afirma ?? [],
    pide_confirmacion: d.confirma ?? [],
    pide_datos: d.pide ?? [],
  });

/** Los resultados de herramientas que ya volvieron en ESTE turno, en orden (lo que el modelo "ve"). */
export function resultados(p: PedidoModelo): Record<string, any>[] {
  const desde = p.mensajes.map((m) => m.role).lastIndexOf("user");
  return p.mensajes.slice(desde + 1).filter((m) => m.role === "tool").map((m) => JSON.parse((m as any).content));
}

/** El último mensaje de la persona. */
export const ultimoDeLaPersona = (p: PedidoModelo) =>
  [...p.mensajes].reverse().find((m) => m.role === "user" && !String((m as any).content).startsWith("[sistema]"))?.content as string;

export type Guion = (p: PedidoModelo, paso: number) => LlamadaHerramienta[] | LlamadaHerramienta;

/**
 * `guion` decide cada paso. `paso` cuenta desde 0 dentro del turno (se reinicia cuando aparece
 * un mensaje nuevo de la persona). Cada paso informa 100 tokens de entrada y 20 de salida.
 */
export function modeloSimulado(guion: Guion): Modelo & { pedidos: PedidoModelo[] } {
  const pedidos: PedidoModelo[] = [];
  let turnoVisto = "";
  let paso = 0;
  return {
    nombre: "simulado",
    pedidos,
    async paso(p): Promise<PasoModelo> {
      pedidos.push(structuredClone(p));
      // El turno se reconoce por todo lo que hay hasta el último mensaje de la persona: dentro de
      // un turno eso no cambia (solo se agregan pasos detrás); en el turno siguiente, sí.
      let i = p.mensajes.length - 1;
      while (i > 0 && !(p.mensajes[i]!.role === "user" && !String((p.mensajes[i] as any).content).startsWith("[sistema]"))) i--;
      const turno = JSON.stringify(p.mensajes.slice(0, i + 1));
      if (turno !== turnoVisto) {
        turnoVisto = turno;
        paso = 0;
      }
      const r = guion(p, paso++);
      return { llamadas: Array.isArray(r) ? r : [r], texto: null, uso: { entrada: 100, salida: 20 } };
    },
  };
}

/** Un modelo que siempre falla (la API caída). */
export const modeloCaido = (): Modelo => ({
  nombre: "caido",
  paso: async () => {
    throw new Error("el modelo no contestó: HTTP 503");
  },
});
