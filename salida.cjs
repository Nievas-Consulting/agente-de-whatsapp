// salida.cjs: que la app vuelva sola después de un reinicio del servidor.
//
// EasyPanel crea las apps con reinicio "on-failure" (y cada despliegue lo vuelve a poner): si al apagarse el servidor la app
// termina con código 0, swarm lo toma como salida normal y NO la vuelve a levantar. Un reinicio del proveedor del
// servidor puede dejar así la app caída horas, sin que nadie se entere.
//
// Se carga ANTES que la app: `node --require ./salida.cjs server.js`. Ante SIGTERM/SIGINT:
//  · si la app NO tiene su propio cierre, sale con 143;
//  · si la app SÍ lo tiene (Next 16 lo trae, y las apps con envíos en curso suelen tenerlo), lo deja terminar y solo cambia el
//    código final: un 0 pasa a ser 143. Así no corta trabajo a mitad de camino.
// ⚠️ Registrar un listener de SIGTERM le saca a Node su comportamiento por defecto (morir). Por eso, si somos los únicos
// escuchando, salimos nosotros; si no, la app es la que decide cuándo.

let apagando = false;

const salirOriginal = process.exit.bind(process);
process.exit = (codigo) => salirOriginal(apagando && (codigo === 0 || codigo === undefined) ? 143 : codigo);

for (const senal of ["SIGTERM", "SIGINT"]) {
  process.prependListener(senal, () => {
    apagando = true;
    process.exitCode = 143; // si la app termina sola, vaciando el event loop, sale con esto y no con 0
    if (process.listenerCount(senal) === 1) salirOriginal(143); // nadie más escucha: no hay cierre propio que esperar
  });
}
