/**
 * DATOS DE PRUEBA RELATIVOS A HOY. Nunca fijos.
 *
 * ⚠️ EL ERROR QUE EVITA: el más silencioso de un arnés de pruebas
 *
 * Si los horarios que el arnés le da al agente están clavados a fechas concretas, están bien
 * el día que se escriben. Días después, el arnés le pasa al agente **turnos en el pasado**,
 * el agente los ofrece (porque el sistema se los da) y el juez lo penaliza por ofrecer
 * fechas imposibles.
 *
 * O sea: los números miden al agente **peleando contra datos imposibles que le da la
 * prueba**. Y no falla ruidosamente, que es lo peor: no hay
 * excepción ni test en rojo. Solo envejece.
 *
 * Y el daño no termina ahí: **los números de antes y los de después dejan de ser
 * comparables**, así que la serie histórica con la que decidís si algo mejoró queda mentida
 * hacia atrás.
 *
 *   **Un dato de prueba fijo es correcto el día que se escribe y miente todos los siguientes.**
 *
 * Vale para cualquier fixture con tiempo adentro: horarios libres, vencimientos, "hace tres
 * días", el mes en curso, la antigüedad de un registro sembrado.
 */

/**
 * Los próximos N días hábiles a partir de mañana.
 *
 * ⚠️ Los fines de semana quedan afuera a propósito: ofrecer un sábado es tan irreal como
 * ofrecer una fecha pasada, y el juez lo marca igual. Si el cliente atiende sábados, se pasa
 * `diasHabiles` con los que corresponda.
 *
 * @param cantidad     cuántos días se necesitan
 * @param diasHabiles  qué días cuentan (0 = domingo … 6 = sábado). Por defecto lunes a viernes.
 */
export function proximosHabiles(cantidad, diasHabiles = [1, 2, 3, 4, 5]) {
  const dias = [];
  const d = new Date();
  // Tope de seguridad: si `diasHabiles` viene vacío por un error de config, esto sería un
  // bucle infinito dentro de un test, que es la peor forma de fallar (no falla: cuelga).
  let vueltas = 0;
  while (dias.length < cantidad && vueltas++ < 400) {
    d.setDate(d.getDate() + 1);
    if (diasHabiles.includes(d.getDay())) dias.push(new Date(d));
  }
  if (dias.length < cantidad) {
    throw new Error(`no se pudieron generar ${cantidad} días hábiles con [${diasHabiles}]`);
  }
  return dias;
}

/**
 * Huecos de agenda para el arnés, con la MISMA forma que devuelve producción.
 *
 * La etiqueta se arma con `Intl` y la zona horaria del proyecto, igual que la app: si el
 * arnés inventa su propio formato, el modelo ve un formato que en producción no existe y
 * vuelves a medir un sistema distinto del que corre.
 *
 * @param horas  hora decimal de cada hueco. 10.5 = 10:30.
 * @param opts   { zona, dias, diasHabiles }
 */
export function huecosDePrueba(horas = [10, 14, 10.5], opts = {}) {
  const {
    zona = "America/Argentina/Buenos_Aires",
    dias = 2,
    diasHabiles = [1, 2, 3, 4, 5],
  } = opts;

  const fmt = new Intl.DateTimeFormat("es-AR", {
    timeZone: zona,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const habiles = proximosHabiles(dias, diasHabiles);

  // Se ordenan cronológicamente. Un listado de horarios desordenado no lo produce ninguna
  // agenda real, y el modelo los ofrece en el orden en que se los das.
  return horas
    .map((hora, i) => {
      const x = new Date(habiles[i % habiles.length]);
      x.setHours(Math.floor(hora), Math.round((hora % 1) * 60), 0, 0);
      return { desdeISO: x.toISOString(), etiqueta: fmt.format(x) };
    })
    .sort((a, b) => a.desdeISO.localeCompare(b.desdeISO));
}

/**
 * Una fecha relativa a hoy, para sembrar historia ("el reclamo entró hace 3 días").
 *
 * Existe para que no quede escrito `new Date("2026-08-11")` en una fixtura, que es la misma
 * trampa con otra ropa: el registro sembrado envejece y un día tienes "hace 3 días" que en
 * realidad son cuarenta.
 */
export function haceDias(dias) {
  const d = new Date();
  d.setDate(d.getDate() - dias);
  return d;
}
