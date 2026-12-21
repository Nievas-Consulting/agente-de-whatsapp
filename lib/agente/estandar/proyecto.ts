import pg from "pg";
import { agenteTienda, CATALOGO_DE_EJEMPLO } from "./ejemplo/tienda";
import { modeloOpenAI } from "./modelo";
import { clienteManyChat, avisoPorFlujoManyChat, enviarPorManyChat, portonPorEtiqueta, releerManyChat, type ClienteManyChat } from "./canal-manychat";
import { puertaConFreno, type AvisoDelFreno, type PuertaDeSalida } from "./freno";
import type { OpcionesCorrida } from "./envios";
import { esZonaValida, ZONA_POR_DEFECTO, type Horario } from "./horario";
import { marcarEntrega } from "./estado";
import { aplicarPortones, avisoPorResend, avisoPorWebhook, derivacionEstandar, type Avisador, type OpcionesDerivacion, type Porton } from "./derivacion";
import type { DependenciasMotor } from "./motor";
import type { Consulta, DefinicionAgente } from "./tipos";

/**
 * EL ÚNICO LUGAR DONDE SE ARMA EL AGENTE DEL PROYECTO. Lo usan la ruta del canal
 * (`app/api/agente/entrada/[token]`) y la sala de prueba (`app/probar/[token]`): las dos corren
 * el MISMO agente, con el mismo motor y las mismas herramientas. Si la sala armara el suyo,
 * se probaría un sistema distinto del que atiende (README, pieza 11: el arnés que mide otra cosa).
 *
 * ⚠️ Al copiar el molde a un cliente, aquí se cambia:
 *   · `agenteTienda(...)` por el agente del cliente (sus herramientas, textos, prompt);
 *   · los medios de aviso (variables de entorno, ver `.env.example`): el `derivar` ya es el real.
 */

declare global {
  // eslint-disable-next-line no-var
  var __poolAgente: InstanceType<typeof pg.Pool> | undefined;
}

export function consultaDelProyecto(): Consulta {
  // Un pool por proceso: en desarrollo Next recarga módulos y abriría uno por recarga.
  const pool = (globalThis.__poolAgente ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
  return async (sql, params = []) => (await pool.query(sql, params as any[])).rows as any;
}

export function agenteDelProyecto(): DefinicionAgente {
  return agenteTienda({
    catalogo: async () => CATALOGO_DE_EJEMPLO,
    registrarPedido: async () => {
      throw new Error("enchufar el registro de pedidos del proyecto");
    },
  });
}

/**
 * ⭐ LA ÚNICA PUERTA DE SALIDA del proyecto: todo lo que sale a una persona pasa por el freno (`freno.ts`).
 * Si el freno frena algo que hay que mirar (un bucle, el tope del día), avisa al equipo por correo o por webhook
 * (nunca por ManyChat: un aviso por el mismo canal que se frenó no llegaría).
 */
export function puertaDelProyecto(q: Consulta, env: Record<string, string | undefined> = process.env): PuertaDeSalida {
  const avisadores = avisadoresFueraDelCanal(env);
  return puertaConFreno(q, {
    avisar: async (a: AvisoDelFreno) => {
      console.error(`[freno] AVISO AL EQUIPO: ${a.explicacion} (persona ${a.persona})`);
      const dia = new Date().toISOString().slice(0, 10);
      for (const av of avisadores) {
        const r = await av.avisar({
          derivacionId: 0, conversacionId: 0, canal: "freno de envíos", contactoRef: a.persona, suscriptorRef: null,
          motivo: `Freno de envíos: ${a.explicacion}. Revisa /api/agente/control.`, antes: null, ultimoMensaje: null,
          esPrueba: false, clave: `freno-${a.motivo}-${a.persona}-${dia}`,
        });
        if (r.ok) return;
      }
    },
  });
}

/**
 * EL CLIENTE DE MANYCHAT DEL PROYECTO, con el freno adentro. Es el único `clienteManyChat(...)` fuera de los tests
 * (`tests/freno-conectado.mts` lo comprueba). null sin MANYCHAT_TOKEN.
 */
export function canalDelProyecto(env: Record<string, string | undefined> = process.env, q: Consulta = consultaDelProyecto()): ClienteManyChat | null {
  if (!env.MANYCHAT_TOKEN) return null;
  return clienteManyChat({ token: env.MANYCHAT_TOKEN, puerta: puertaDelProyecto(q, env) });
}

/** El portón del canal (la etiqueta de ManyChat que calla al agente). null sin MANYCHAT_TOKEN. */
export function portonDelProyecto(env: Record<string, string | undefined> = process.env): Porton | undefined {
  const mc = canalDelProyecto(env);
  if (!mc) return undefined;
  return portonPorEtiqueta(mc, { etiqueta: env.MANYCHAT_ETIQUETA_HUMANO || "atiende_persona" });
}

/**
 * Los medios de aviso al equipo, en orden: el primero que devuelve evidencia gana. Sin ninguno, el agente
 * no ofrece derivar y el respaldo no lo promete (y no está listo para
 * atender gente: una derivación sin aviso es una fila que nadie mira).
 */
function avisadoresFueraDelCanal(env: Record<string, string | undefined>): Avisador[] {
  const avisadores: Avisador[] = [];
  const para = (env.AVISO_PARA ?? "").split(",").map((x: string) => x.trim()).filter(Boolean);
  if (env.RESEND_API_KEY && para.length) {
    avisadores.push(avisoPorResend({ apiKey: env.RESEND_API_KEY, de: env.AVISO_DE || "avisos@tudominio.com", para, marca: env.AVISO_MARCA }));
  }
  if (env.AVISO_WEBHOOK_URL && env.AVISO_WEBHOOK_HEADER && env.AVISO_WEBHOOK_SECRETO) {
    avisadores.push(avisoPorWebhook({ url: env.AVISO_WEBHOOK_URL, header: { nombre: env.AVISO_WEBHOOK_HEADER, valor: env.AVISO_WEBHOOK_SECRETO }, marca: env.AVISO_MARCA }));
  }
  return avisadores;
}

export function opcionesDerivacionDelProyecto(q: Consulta, env: Record<string, string | undefined> = process.env): OpcionesDerivacion | null {
  const avisadores = avisadoresFueraDelCanal(env);
  const mc = canalDelProyecto(env, q);
  if (mc && env.MANYCHAT_FLUJO_AVISO) {
    avisadores.push(avisoPorFlujoManyChat(mc, { flujo: env.MANYCHAT_FLUJO_AVISO, campo: env.MANYCHAT_CAMPO_AVISO || "aviso_equipo" }));
  }
  if (!avisadores.length) return null;
  return { q, avisadores, porton: portonDelProyecto(env), pausar: env.DERIVAR_PAUSA !== "0" };
}

/**
 * LA ZONA HORARIA DEL NEGOCIO, de su configuración (`AGENTE_ZONA`). Es una sola para todo: la fecha y la hora que
 * lee el modelo («# Ahora»), el saludo según la hora (`saludo.ts`) y el horario de los envíos. Vacía, ZONA_POR_DEFECTO.
 *
 * Una zona mal escrita no tira el agente (un mensaje que entra no se puede perder por un error de configuración):
 * se atiende con ZONA_POR_DEFECTO y queda la alerta, que `/api/agente/salud` muestra hasta que se corrija.
 */
export function revisarZona(env: Record<string, string | undefined> = process.env): { zona: string; alerta: string | null } {
  const zona = (env.AGENTE_ZONA ?? "").trim();
  if (!zona) return { zona: ZONA_POR_DEFECTO, alerta: null };
  if (!esZonaValida(zona)) {
    return {
      zona: ZONA_POR_DEFECTO,
      alerta: `AGENTE_ZONA no es una zona horaria válida ("${zona}"): el agente usa ${ZONA_POR_DEFECTO} hasta que se corrija. Va el nombre IANA, por ejemplo America/Mexico_City o Europe/Madrid.`,
    };
  }
  return { zona, alerta: null };
}

export function zonaDelProyecto(env: Record<string, string | undefined> = process.env): string {
  const { zona, alerta } = revisarZona(env);
  if (alerta) console.error("[zona]", alerta);
  return zona;
}

export function dependenciasDelProyecto(env: Record<string, string | undefined> = process.env): DependenciasMotor {
  const q = consultaDelProyecto();
  const derivacion = opcionesDerivacionDelProyecto(q, env);
  return {
    q,
    modelo: modeloOpenAI(),
    // La hora del negocio, de su configuración: con ella el motor fecha «# Ahora» y elige el saludo.
    zona: zonaDelProyecto(env),
    // La derivación REAL (derivacion.ts): registro + aviso + pausa + portón. Sin medios de aviso
    // configurados, no hay `derivar`: el agente no ofrece pasar con una persona y el respaldo no lo promete.
    ...(derivacion ? { derivar: derivacionEstandar(derivacion) } : {}),
  };
}

/**
 * Las opciones de los envíos programados del proyecto (`/api/agente/envios`), o null si no hay canal para mandar.
 * El horario del negocio sale de AGENTE_HORARIO ("09:00-21:00") y AGENTE_HORARIO_DIAS ("1,2,3,4,5,6"; 0 = domingo).
 */
export function opcionesEnviosDelProyecto(q: Consulta, env: Record<string, string | undefined> = process.env): OpcionesCorrida | null {
  const mc = canalDelProyecto(env, q);
  if (!mc) return null;
  const [desde, hasta] = (env.AGENTE_HORARIO || "09:00-21:00").split("-");
  const horario: Horario = {
    zona: zonaDelProyecto(env), desde, hasta,
    dias: (env.AGENTE_HORARIO_DIAS || "1,2,3,4,5,6").split(",").map((x: string) => Number(x.trim())),
  };
  return {
    enviar: enviarPorManyChat(q, mc),
    releer: releerManyChat(q, mc, { etiqueta: env.MANYCHAT_ETIQUETA_HUMANO || "atiende_persona" }),
    horario,
    noSiEjecuto: (env.ENVIOS_NO_SI_EJECUTO ?? "").split(",").map((x: string) => x.trim()).filter(Boolean),
    ...(env.ENVIOS_ENTRE_HORAS ? { entreEnviosHoras: Number(env.ENVIOS_ENTRE_HORAS) } : {}),
  };
}

/**
 * Manda la respuesta de un turno por el canal (por la puerta, con el freno) y deja anotada la entrega.
 * La usan la entrada y el barrido: la app es la que manda, n8n solo hace de puente y de reloj.
 * Sin canal configurado no sale nada (la sala de prueba no usa esto).
 */
export async function responderPorElCanal(q: Consulta, r: { turnoId: number; respuesta: string }, env: Record<string, string | undefined> = process.env) {
  const mc = canalDelProyecto(env, q);
  if (!mc) return { enviado: false, motivo: "sin canal configurado (falta MANYCHAT_TOKEN): no sale nada" };
  const [c] = await q<{ conversacion_id: number; suscriptor_ref: string | null; canal: string }>(
    `SELECT t.conversacion_id, c.suscriptor_ref, c.canal FROM ag_turnos t JOIN ag_conversaciones c ON c.id = t.conversacion_id WHERE t.id = $1`, [r.turnoId]);
  if (!c) return { enviado: false, motivo: "turno inexistente" };
  if (!c?.suscriptor_ref) {
    await marcarEntrega(q, r.turnoId, { ok: false, detalle: "la charla no tiene subscriber_id de ManyChat" });
    return { enviado: false, motivo: "la charla no tiene subscriber_id de ManyChat" };
  }
  const canal = c.canal === "instagram" ? "instagram" : c.canal === "facebook" ? "facebook" : "whatsapp";
  const ok = await mc.mandarTexto(c.suscriptor_ref, r.respuesta, canal, "respuesta");
  await marcarEntrega(q, r.turnoId, { ok, detalle: ok ? undefined : "no salió: el freno de envíos lo frenó o ManyChat no lo aceptó" });
  // Con la respuesta ya afuera, recién ahora la etiqueta del portón de una derivación de este turno.
  await aplicarPortones(q, portonDelProyecto(env), { conversacionId: c.conversacion_id });
  return { enviado: ok, ...(ok ? {} : { motivo: "no salió: el freno de envíos lo frenó o ManyChat no lo aceptó (ver /api/agente/control)" }) };
}
