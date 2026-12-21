import { tokenOk } from "../payload";

/**
 * LA CLAVE DE LO QUE ABRE UNA PERSONA: los controles del dueño (`/api/agente/control/<CONTROL_TOKEN>`) y las
 * migraciones (`/api/agente/migrar/<CONTROL_TOKEN>`) se abren en el navegador y su dirección termina en un
 * favorito. Por eso llevan una clave PROPIA (CONTROL_TOKEN), como la sala (SALA_TOKEN):
 *
 *   · AGENTE_TOKEN es la de las máquinas (ManyChat y n8n: entrada, entrega, barrido, envíos, humano, salud). Con
 *     ella se meten mensajes falsos y se disparan envíos: nunca va a un navegador, una nota ni un favorito.
 *   · CONTROL_TOKEN en un favorito: lo peor que pasa es que alguien apague, prenda o cambie el modo (y corra las
 *     migraciones, que se pueden correr dos veces sin romper nada).
 *
 * Si CONTROL_TOKEN está vacía o es igual a AGENTE_TOKEN, la ruta no abre y lo dice en llano (sin mostrar ninguna
 * de las dos). AGENTE_TOKEN nunca abre estas rutas.
 */
export type PuertaDelControl = { ok: true } | { ok: false; status: number; error: string };

export function puertaDelControl(recibido: string | undefined | null): PuertaDelControl {
  const control = process.env.CONTROL_TOKEN ?? "";
  const agente = process.env.AGENTE_TOKEN ?? "";
  if (!control.trim()) {
    return {
      ok: false,
      status: 503,
      error:
        "Los controles están cerrados: falta CONTROL_TOKEN en las variables del servicio. Es una clave propia, " +
        "distinta de AGENTE_TOKEN: genérala, cárgala y vuelve a publicar.",
    };
  }
  if (agente && control === agente) {
    return {
      ok: false,
      status: 503,
      error:
        "Los controles están cerrados: CONTROL_TOKEN es igual a AGENTE_TOKEN, y tienen que ser distintas (la del " +
        "agente nunca va a un navegador). Genera una nueva para CONTROL_TOKEN, cárgala y vuelve a publicar.",
    };
  }
  if (!recibido || !tokenOk(recibido, control)) return { ok: false, status: 401, error: "no autorizado" };
  return { ok: true };
}
