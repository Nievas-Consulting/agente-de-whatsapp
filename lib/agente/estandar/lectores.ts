import type { Adjunto, LectorDeAdjuntos } from "./entrada";

/**
 * LOS LECTORES DE ADJUNTOS: un agente de WhatsApp entiende audios DESDE EL DÍA UNO.
 *
 * ⭐ Desde el primer día una parte de la gente manda audios, y un agente que sale con el lector
 * apagado no los entiende. Por eso la ruta del canal lo enchufa por defecto si hay OPENAI_API_KEY.
 *
 * Lo que se juntó de los agentes que ya atienden:
 *   · se baja SOLO de manybot-files por https (es la URL pública que pone ManyChat; cualquier otra es
 *     un pedido para bajar lo que alguien quiera desde nuestro servidor);
 *   · con tope de peso y de duración, y timeouts (20 s bajar, 40 s transcribir);
 *   · `language=es` y una PISTA del dominio (las palabras del negocio), sin ejemplos inventados;
 *   · lo que el modelo de transcripción devuelve ante el silencio ("Gracias por ver", "Subtítulos…")
 *     no se toma como texto;
 *   · NUNCA tira: null = no se pudo, y la entrada le dice al modelo "[mandó un audio que no se pudo
 *     abrir]" para que lo diga (si falla, pedirle que lo escriba, nunca quedarse callado).
 */

export const ES_DE_MANYCHAT = /^https:\/\/manybot-files\.s3[.\-a-z0-9]*\.amazonaws\.com\//i;
export const TOPE_AUDIO_BYTES = 5 * 1024 * 1024;
export const TOPE_AUDIO_SEG = 300;
// gpt-4o-mini-transcribe se apaga el 26/02/2027 (página de modelos retirados de OpenAI): gpt-transcribe
// es su reemplazo para archivos y notas de voz. Se confirma en la página de modelos antes de cambiarlo.
export const MODELO_TRANSCRIPCION = "gpt-transcribe";

/** Lo que devuelve un modelo de transcripción ante un audio en silencio. No es lo que dijo la persona. */
const ALUCINACIONES = /^(gracias por ver|subt[ií]tulos|¡?suscr[ií]bete|amara\.org|\.+|…+)/i;

/** La duración de un .ogg (Opus/Vorbis) leyendo el último granule position. null si no se puede. */
export function duracionOgg(b: Uint8Array): number | null {
  for (let i = b.length - 27; i >= 0; i--) {
    if (b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53) {
      let g = 0;
      for (let k = 7; k >= 0; k--) g = g * 256 + b[i + 6 + k]!;
      return g > 0 ? g / 48000 : null; // Opus siempre cuenta a 48 kHz
    }
  }
  return null;
}

export function lectorDeAudioOpenAI(o: {
  apiKey: string;
  modelo?: string;
  pista?: string;
  topeBytes?: number;
  topeSeg?: number;
  fetch?: typeof fetch;
  baseUrl?: string;
}): (a: Adjunto) => Promise<string | null> {
  const http = o.fetch ?? fetch;
  const base = (o.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
  return async (a) => {
    if (a.tipo !== "audio" || !ES_DE_MANYCHAT.test(a.url)) return null;
    try {
      const r = await http(a.url, { redirect: "error", signal: AbortSignal.timeout(20_000) });
      if (!r.ok) return null;
      const audio = new Uint8Array(await r.arrayBuffer());
      if (!audio.byteLength || audio.byteLength > (o.topeBytes ?? TOPE_AUDIO_BYTES)) return null;
      const seg = duracionOgg(audio);
      if (seg !== null && seg > (o.topeSeg ?? TOPE_AUDIO_SEG)) return null;
      const form = new FormData();
      const ext = (/\.(\w{2,4})(\?|$)/.exec(a.url)?.[1] ?? "ogg").toLowerCase();
      form.append("file", new Blob([audio], { type: a.mime ?? "audio/ogg" }), "audio." + ext);
      form.append("model", o.modelo ?? MODELO_TRANSCRIPCION);
      form.append("language", "es");
      if (o.pista) form.append("prompt", o.pista);
      const t = await http(base + "/audio/transcriptions", {
        method: "POST", headers: { Authorization: `Bearer ${o.apiKey}` }, body: form, signal: AbortSignal.timeout(40_000),
      });
      if (!t.ok) return null;
      const texto = String(((await t.json()) as any)?.text ?? "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
      if (!texto || ALUCINACIONES.test(texto)) return null;
      return texto.slice(0, 2000);
    } catch {
      return null;
    }
  };
}

/** El lector del proyecto: audios con OpenAI; imágenes y archivos, null (se le dice al modelo que no se abrió). */
export function lectorDelProyecto(env: Record<string, string | undefined> = process.env): LectorDeAdjuntos | undefined {
  if (!env.OPENAI_API_KEY) return undefined;
  const audio = lectorDeAudioOpenAI({ apiKey: env.OPENAI_API_KEY, modelo: env.MODELO_TRANSCRIPCION, pista: env.TRANSCRIPCION_PISTA });
  return async (a) => (a.tipo === "audio" ? audio(a) : null);
}
