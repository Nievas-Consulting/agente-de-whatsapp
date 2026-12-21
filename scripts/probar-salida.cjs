// Prueba de salida.cjs. La señal se emite desde adentro (process.emit) porque en Windows las señales del SO no llegan a los
// manejadores. En los casos con cierre propio, el cierre escribe "CERRADO": si no aparece, el cierre fue cortado.
const { spawnSync } = require("child_process");
const salida = process.argv[2];

const casos = [
  ["sin cierre propio", `setInterval(()=>{},1000); setTimeout(()=>process.emit('SIGTERM'),200);`, 143, false],
  ["cierre propio que llama exit(0)", `const h=setInterval(()=>{},1000); process.on('SIGTERM',()=>{ setTimeout(()=>{ process.stdout.write('CERRADO'); clearInterval(h); process.exit(0); },300); }); setTimeout(()=>process.emit('SIGTERM'),200);`, 143, true],
  ["cierre propio que vacía el event loop", `const h=setInterval(()=>{},1000); process.on('SIGTERM',()=>{ setTimeout(()=>{ process.stdout.write('CERRADO'); clearInterval(h); },300); }); setTimeout(()=>process.emit('SIGTERM'),200);`, 143, true],
  ["cierre propio que sale con 1 (error real)", `const h=setInterval(()=>{},1000); process.on('SIGTERM',()=>process.exit(1)); setTimeout(()=>process.emit('SIGTERM'),200);`, 1, false],
  ["sin señal: la app termina sola con 0", `setTimeout(()=>{},100);`, 0, false],
];

let fallos = 0;
for (const [nombre, codigo, esperado, necesitaCierre] of casos) {
  const r = spawnSync(process.execPath, ["--require", salida, "-e", codigo], { timeout: 5000 });
  const cerro = String(r.stdout).includes("CERRADO");
  const ok = r.status === esperado && (!necesitaCierre || cerro);
  if (!ok) fallos++;
  const nota = necesitaCierre ? (cerro ? " · el cierre propio TERMINÓ" : " · ⛔ el cierre propio NO llegó a terminar") : "";
  console.log(`${ok ? "✅" : "❌"} ${nombre}: salió con ${r.status} (esperado ${esperado})${nota}`);
}
process.exit(fallos ? 1 : 0);
