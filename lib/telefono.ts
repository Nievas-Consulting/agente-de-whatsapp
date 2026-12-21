/**
 * Normalización de teléfonos argentinos.
 *
 * ESTO NO ES COSMÉTICO. En cualquier agente de WhatsApp el teléfono es la LLAVE DE
 * IDENTIDAD: es lo único que distingue a un contacto conocido de un desconocido, y de eso
 * depende qué información se le puede dar. Si el operador carga "11 15-5555-0001" y
 * WhatsApp manda "5491155550001", la verificación falla y la persona recibe un
 * "no puedo darte información" absurdo sobre sus propios datos.
 *
 * Formato canónico (el que manda WhatsApp / ManyChat): 549 + área + número, sin '+',
 * sin espacios y SIN el 15 local. Ejemplo: 5491155550001
 *
 * ⚠️ Límite conocido: distinguir el "15" local del comienzo de un número real depende
 * del largo del código de área, que en Argentina es variable (2, 3 o 4 dígitos). Por eso
 * la app SIEMPRE tiene que mostrar el número YA normalizado al guardar, para que el
 * operador lo vea y lo corrija si quedó mal.
 */

export function normalizarTelefono(entrada: string): string {
  let d = (entrada ?? "").replace(/\D/g, "");
  if (!d) return "";

  // Prefijos de salida internacional y ceros de larga distancia
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) d = d.slice(2);
  if (d.startsWith("0")) d = d.slice(1);

  // El 9 de móvil lo agregamos al final; si ya venía, lo sacamos para no duplicarlo
  if (d.startsWith("9") && d.length >= 11) d = d.slice(1);

  // El "15" local: solo si lo que queda después tiene largo de número nacional (10).
  // 11 15 5555 0001 -> área 11 + 15 + 8 dígitos = 12 -> se saca el 15.
  const areas = [4, 3, 2]; // probamos de más largo a más corto
  for (const largo of areas) {
    if (d.length === 12 && d.slice(largo, largo + 2) === "15") {
      d = d.slice(0, largo) + d.slice(largo + 2);
      break;
    }
  }

  if (!d) return "";
  return `549${d}`;
}

/** Cómo se muestra en pantalla: +54 9 11 5555-0001 */
export function mostrarTelefono(canonico: string): string {
  const d = (canonico ?? "").replace(/\D/g, "");
  if (!d.startsWith("549") || d.length < 12) return canonico ?? "";
  const resto = d.slice(3);
  // El código de área argentino es de largo variable. Para MOSTRAR alcanza con
  // distinguir CABA/GBA (11) del resto (3 dígitos: 351, 341, 261, 381…).
  // Los pocos de 4 dígitos se van a ver mal separados; el valor guardado es el correcto.
  const area = resto.startsWith("11") ? resto.slice(0, 2) : resto.slice(0, 3);
  const num = resto.slice(area.length);
  const medio = num.slice(0, num.length - 4);
  const fin = num.slice(-4);
  return `+54 9 ${area} ${medio}-${fin}`;
}

/** Un móvil argentino normalizado tiene 13 dígitos: 549 + 10. */
export function telefonoValido(canonico: string): boolean {
  return /^549\d{10}$/.test(canonico ?? "");
}
