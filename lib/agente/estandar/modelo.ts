/**
 * El modelo, detrás de una interfaz chica: el motor no sabe si del otro lado está OpenAI, otro
 * proveedor o el modelo simulado de los tests (`tests/estandar/modelo-simulado.mts`).
 *
 * Modelo por defecto: `gpt-5.6-luna` (el de `.env.example`; el de producción lo elige el dueño en el paso 4c de AGENTS.md). Se cambia con
 * MODELO_AGENTE, sin tocar código. ⭐ Antes de cambiar de modelo se compara arquitectura con el
 * mismo modelo; se cambia solo si las trazas muestran errores de COMPRENSIÓN.
 *
 * ⚠️ Lo único que gasta la clave de API del negocio es el agente y sus herramientas. El juez de
 * las pruebas corre con el plan de Claude vía `claude -p` (tests/juez-claude.mts), sin clave.
 */

export type LlamadaHerramienta = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type MensajeModelo =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: LlamadaHerramienta[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type HerramientaParaElModelo = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type PedidoModelo = {
  mensajes: MensajeModelo[];
  herramientas: HerramientaParaElModelo[];
  /** Obliga a llamar a ESTA herramienta (la reescritura y el cierre usan `responder`). */
  forzar?: string;
};

export type Uso = { entrada: number; salida: number };

export type PasoModelo = {
  llamadas: LlamadaHerramienta[];
  /** Texto suelto, si el proveedor lo devolvió. El motor no lo manda: el turno cierra con `responder`. */
  texto: string | null;
  uso: Uso;
};

export type Modelo = {
  nombre: string;
  paso: (p: PedidoModelo) => Promise<PasoModelo>;
};

export const MODELO_POR_DEFECTO = "gpt-5.6-luna";

export type OpcionesOpenAI = {
  apiKey?: string;
  modelo?: string;
  baseUrl?: string;
  /** Solo para la familia gpt-5. "none" es lo que corre el agente por defecto: rápido y barato. */
  esfuerzo?: string;
  maxSalida?: number;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
};

/** El adaptador de OpenAI (chat/completions con tools). Siempre exige una llamada a herramienta. */
export function modeloOpenAI(o: OpcionesOpenAI = {}): Modelo {
  const env = typeof process !== "undefined" ? process.env : ({} as Record<string, string | undefined>);
  const apiKey = o.apiKey ?? env.OPENAI_API_KEY;
  const modelo = o.modelo ?? env.MODELO_AGENTE ?? MODELO_POR_DEFECTO;
  const base = (o.baseUrl ?? env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  const esfuerzo = o.esfuerzo ?? env.MODELO_AGENTE_ESFUERZO ?? "none";
  const http = o.fetch ?? globalThis.fetch;

  return {
    nombre: modelo,
    async paso(p) {
      if (!apiKey) throw new Error("falta OPENAI_API_KEY");
      const cuerpo = {
        model: modelo,
        messages: p.mensajes,
        tools: p.herramientas,
        tool_choice: p.forzar ? { type: "function", function: { name: p.forzar } } : "required",
        ...(/^gpt-5/.test(modelo)
          ? { reasoning_effort: esfuerzo, max_completion_tokens: o.maxSalida ?? 1200 }
          : { temperature: 0.3, max_tokens: o.maxSalida ?? 1200 }),
      };
      let ultimo = "";
      // Un reintento ante 429/5xx o corte de red. Más que eso, el turno cae al respaldo honesto.
      for (let intento = 0; intento < 2; intento++) {
        const ctrl = new AbortController();
        const corte = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 30_000);
        try {
          const r = await http(base + "/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
            body: JSON.stringify(cuerpo),
            signal: ctrl.signal,
          });
          if (r.status === 429 || r.status >= 500) {
            ultimo = "HTTP " + r.status;
            continue;
          }
          if (!r.ok) throw new Error("el modelo respondió HTTP " + r.status + ": " + (await r.text()).slice(0, 300));
          const d: any = await r.json();
          const m = d?.choices?.[0]?.message ?? {};
          return {
            llamadas: Array.isArray(m.tool_calls) ? m.tool_calls : [],
            texto: typeof m.content === "string" ? m.content : null,
            uso: { entrada: d?.usage?.prompt_tokens ?? 0, salida: d?.usage?.completion_tokens ?? 0 },
          };
        } catch (e: any) {
          if (e?.name !== "AbortError" && !/fetch failed|ECONN|ETIMEDOUT/i.test(String(e?.message))) throw e;
          ultimo = e?.name === "AbortError" ? "timeout" : String(e?.message);
        } finally {
          clearTimeout(corte);
        }
      }
      throw new Error("el modelo no contestó: " + ultimo);
    },
  };
}

/**
 * El costo del turno en USD, si los precios están configurados. Sin precios devuelve null y el
 * tope de gasto de la sala se mide en tokens. ⚠️ No se hardcodea un precio: cambia, y un precio
 * viejo en el código hace que el tope mienta.
 */
export function costoDelUso(uso: Uso): number | null {
  const env = typeof process !== "undefined" ? process.env : ({} as Record<string, string | undefined>);
  const pe = Number(env.AGENTE_PRECIO_ENTRADA_USD_M);
  const ps = Number(env.AGENTE_PRECIO_SALIDA_USD_M);
  if (!(pe > 0) || !(ps > 0)) return null;
  return (uso.entrada * pe + uso.salida * ps) / 1_000_000;
}
