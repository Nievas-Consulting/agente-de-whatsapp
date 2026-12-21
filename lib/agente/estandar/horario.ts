/**
 * EL HORARIO de lo que el agente manda solo (seguimientos, recordatorios, toques).
 *
 * Una persona del negocio no le escribe a un cliente a las 3 de la mañana ni un domingo, y un
 * envío que cae fuera de horario no se pierde: se corre a la próxima apertura (p. ej.
 * 9 a 22). ⚠️ Lo que se corre se ACUMULA en la apertura: es el pico que prueba
 * `tests/estandar-envios.mts`, y por eso `correrEnvios` tiene tope por corrida.
 *
 * La hora es la del NEGOCIO (`zona`), no la del servidor: el disparador de n8n y el contenedor
 * corren en UTC (CAPACIDADES, "el horario de un disparador NO es la hora de tu cliente").
 */

/**
 * La zona horaria si el negocio no configuró la suya. Solo es un respaldo: el proyecto pasa SIEMPRE la de su
 * configuración (`AGENTE_ZONA`, vía `zonaDelProyecto` de `proyecto.ts`) al motor, al saludo y a los envíos.
 */
export const ZONA_POR_DEFECTO = "America/Argentina/Buenos_Aires";

/** ¿`zona` es una zona horaria IANA que el sistema conoce? ("America/Mexico_City", "Europe/Madrid"…) */
export function esZonaValida(zona: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zona });
    return true;
  } catch {
    return false;
  }
}

export type Horario = {
  /** Zona del negocio. Default ZONA_POR_DEFECTO. */
  zona?: string;
  /** Días hábiles: 0 = domingo … 6 = sábado. Default lunes a sábado. */
  dias?: number[];
  /** "HH:MM" en la hora del negocio. Default 09:00. */
  desde?: string;
  /** "HH:MM", excluido. Default 21:00. */
  hasta?: string;
};

const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** El día de la semana y el minuto del día de `instante` en la zona del negocio. */
function enLaZona(instante: Date, zona: string): { dia: number; minuto: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zona, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instante).map((x) => [x.type, x.value]),
  );
  const dias = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return { dia: dias.indexOf(p.weekday!), minuto: Number(p.hour) * 60 + Number(p.minute) };
}

export function dentroDelHorario(instante: Date, h: Horario = {}): boolean {
  const { dia, minuto } = enLaZona(instante, h.zona ?? ZONA_POR_DEFECTO);
  return (h.dias ?? [1, 2, 3, 4, 5, 6]).includes(dia) && minuto >= minutos(h.desde ?? "09:00") && minuto < minutos(h.hasta ?? "21:00");
}

/**
 * El próximo instante dentro del horario, desde `instante` (él mismo si ya está adentro). Avanza
 * de a minuto hasta la apertura: así respeta los cambios de horario de la zona sin cuentas raras.
 * Tope: 8 días (un horario sin ningún día hábil es un error de configuración y tira).
 */
export function proximaApertura(instante: Date, h: Horario = {}): Date {
  if (dentroDelHorario(instante, h)) return instante;
  // Primero al próximo minuto redondo, después de a 15 minutos y, al final, se afina de a uno.
  let t = new Date(Math.ceil(instante.getTime() / 60_000) * 60_000);
  const tope = t.getTime() + 8 * 24 * 3600_000;
  while (!dentroDelHorario(t, h)) {
    if (t.getTime() > tope) throw new Error("el horario no tiene ningún momento hábil: revisar `dias`, `desde` y `hasta`");
    t = new Date(t.getTime() + 15 * 60_000);
  }
  let afinado = new Date(t.getTime() - 15 * 60_000);
  while (!dentroDelHorario(afinado, h)) afinado = new Date(afinado.getTime() + 60_000);
  return afinado.getTime() < instante.getTime() ? t : afinado;
}
