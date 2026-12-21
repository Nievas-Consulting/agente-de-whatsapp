/**
 * Normalización de teléfonos argentinos: todos los formatos al canónico.
 *
 * Por qué existe este test y no es opcional: el teléfono es la llave de identidad del
 * agente. Si normaliza mal, un contacto conocido pasa a desconocido y la app le niega
 * información sobre sus propios datos. Es el peor error posible de cara al usuario, porque
 * el sistema queda contradiciéndose a sí mismo.
 *
 * Es fácil que pase: si se siembran datos de prueba con teléfonos de 12 dígitos en vez de
 * 13, el normalizador les inserta un 9 de más, NINGÚN contacto se verifica, y la evaluación
 * pasa en verde porque mide el camino de "desconocido" creyendo medir el de "conocido". El
 * camino más sensible del agente queda sin probar de verdad.
 *
 *   npx tsx tests/telefono.mts
 */
import { normalizarTelefono, mostrarTelefono, telefonoValido } from "../lib/telefono";

const CANONICO = "5491155550001";

/** Todas estas son la MISMA persona escrita como la escribe la gente de verdad. */
const EQUIVALENTES: [string, string][] = [
  ["5491155550001", "el que manda WhatsApp / ManyChat"],
  ["+5491155550001", "con el más"],
  ["+54 9 11 5555-0001", "como se ve en pantalla"],
  ["54 9 11 5555 0001", "con espacios"],
  ["011 15 5555-0001", "como lo escribe alguien en Argentina, con 0 y con 15"],
  ["11 15-5555-0001", "sin el 0, con el 15"],
  ["1155550001", "pelado, sin 9 y sin 15"],
  ["01115 5555 0001", "todo junto con 0 y 15"],
  ["005491155550001", "con prefijo de salida internacional"],
];

let fallas = 0;

console.log("· todos los formatos tienen que dar el mismo canónico ·");
for (const [entrada, comentario] of EQUIVALENTES) {
  const real = normalizarTelefono(entrada);
  const ok = real === CANONICO;
  if (!ok) fallas++;
  console.log(`  ${ok ? "OK   " : "FALLA"}  ${entrada.padEnd(20)} -> ${real.padEnd(14)} (${comentario})`);
}

console.log("\n— interior: código de área de 3 dígitos ·");
for (const [entrada, esperado] of [
  ["+54 9 261 555-0199", "5492615550199"],
  ["0261 15 555-0199", "5492615550199"],
  ["2615550199", "5492615550199"],
] as [string, string][]) {
  const real = normalizarTelefono(entrada);
  const ok = real === esperado;
  if (!ok) fallas++;
  console.log(`  ${ok ? "OK   " : "FALLA"}  ${entrada.padEnd(20)} -> ${real}`);
}

console.log("\n— la validez es 549 + 10 dígitos, ni uno más ni uno menos ·");
for (const [n, esperado] of [
  ["5491155550001", true],
  ["549115555001", false], // 12: el error de los datos de prueba sembrados con 12 dígitos
  ["54911555500012", false], // 14
  ["", false],
] as [string, boolean][]) {
  const real = telefonoValido(n);
  const ok = real === esperado;
  if (!ok) fallas++;
  console.log(`  ${ok ? "OK   " : "FALLA"}  ${(n || "(vacío)").padEnd(20)} válido=${real}`);
}

console.log("\n— ida y vuelta: lo que se muestra se puede volver a normalizar ·");
for (const canonico of ["5491155550001", "5492615550199", "5493415550123"]) {
  const mostrado = mostrarTelefono(canonico);
  const vuelta = normalizarTelefono(mostrado);
  const ok = vuelta === canonico;
  if (!ok) fallas++;
  console.log(`  ${ok ? "OK   " : "FALLA"}  ${canonico} -> "${mostrado}" -> ${vuelta}`);
}

console.log("\n— basura: no explota y no inventa un número ·");
for (const basura of ["", "   ", "hola", "+++", "abc-def"]) {
  const real = normalizarTelefono(basura);
  const ok = real === "" || !telefonoValido(real);
  if (!ok) fallas++;
  console.log(`  ${ok ? "OK   " : "FALLA"}  ${JSON.stringify(basura).padEnd(12)} -> ${JSON.stringify(real)}`);
}

console.log(
  fallas === 0
    ? "\nOK: todos los formatos caen en el mismo canónico"
    : `\n${fallas} falla(s): la llave de identidad está rota, NO deployar`
);
process.exit(fallas === 0 ? 0 : 1);
