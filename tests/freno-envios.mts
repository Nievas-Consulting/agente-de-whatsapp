// La prueba del doble disparo del freno final de envíos (db/006_freno_envios.sql). Cómo funciona: db/FRENO-ENVIOS.md.
// ⚠️ PGlite es una sola conexión: la carrera real (advisory lock) se prueba en el cliente contra su Postgres, con N procesos a la vez.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
const db = new PGlite();
const sql = fs.readFileSync(new URL("../db/006_freno_envios.sql", import.meta.url), "utf8");
await db.exec(sql); await db.exec(sql); // idempotente
let ok = 0, mal = 0;
const t = (c: unknown, m: string) => { c ? ok++ : (mal++, console.log("FALLA:", m)); };
// La hora base es relativa a hoy: el control de fechas (tests/fechas.mts) no admite fechas clavadas.
let base = Date.now(); const at = (min: number) => new Date(base + min * 60000).toISOString();
// Lo que devuelve ag_freno_pedir: el id del envío reservado o, si frena, el motivo.
type Reserva = { envio_id: number | null; motivo: string | null };
const pedir = async (p: string, tipo: string, plantilla: string, texto: string, min: number, nombres: string[] = []) =>
  (await db.query<Reserva>("select * from ag_freno_pedir($1,$2,$3,$4,$5,$6)", [p, tipo, plantilla, texto, nombres, at(min)])).rows[0]!;
const cerrar = (id: number | null, s: number | null) => db.query("select ag_freno_cerrar($1,$2)", [id, s]);
const entra = (p: string, min: number) => db.query("select ag_freno_entrante($1,$2)", [p, at(min)]);
const norm = async (x: string, n: string[] = []) => (await db.query<{ n: string }>("select ag_freno_normalizar($1,$2) n", [x, n])).rows[0]!.n;

// normalizar
t(await norm("Martín, ya revisé tu caso 😊", ["Martín Pérez"]) === await norm("Ya revisé tu caso"), "nombre conocido");
t(await norm("Hola Juan, tu carrito ABC-QWERT") === await norm("tu carrito ABC-ZXCVB"), "saludo + código");
t(await norm("Vacío, sí hay") !== await norm("Entraña, sí hay"), "primera palabra con coma no se saca");

// el agente: barrido cada minuto ×29 con el mismo texto (con y sin nombre) → sale 1
let salen = 0;
for (let i = 0; i < 29; i++) { const r = await pedir("persona-prueba", "respuesta", "", i % 2 ? "Martín, ya revisé: no hay nada trabajable." : "Ya revisé: no hay nada trabajable.", i, ["Martín"]); if (r.envio_id) { salen++; await cerrar(r.envio_id, 200); } }
t(salen === 1, "el agente ×29 → " + salen);
const al = (await db.query<{ n: number }>("select count(*)::int n from ag_freno_envios where persona='persona-prueba' and avisado")).rows[0]!.n;
t(al === 1, "una alerta por persona: " + al);

// doble disparo ×5 a la vez (misma plantilla) → 1
const rs = await Promise.all([1,2,3,4,5].map(() => pedir("dd", "plantilla", "CA1", "Tu carrito te espera ABC-AAAAA", 0)));
t(rs.filter(r => r.envio_id).length === 1, "doble disparo ×5");
// la plantilla nunca más, aunque la persona escriba y pasen días
await cerrar(rs.find(r => r.envio_id)!.envio_id, 200); await entra("dd", 10);
t(!(await pedir("dd", "plantilla", "CA1", "Tu carrito te espera ABC-BBBBB", 60 * 24 * 5)).envio_id, "plantilla para siempre");

// falló pero salió: timeout (null) → incierto → el reintento no sale, ni con la persona escribiendo
let r = await pedir("fs", "programado", "", "Te recuerdo tu turno de mañana a las 10", 0); await cerrar(r.envio_id, null);
t(!(await pedir("fs", "programado", "", "Te recuerdo tu turno de mañana a las 10", 1)).envio_id, "incierto no se reintenta");
r = await pedir("fs5", "programado", "", "Otro texto", 0); await cerrar(r.envio_id, 503);
t(!(await pedir("fs5", "programado", "", "Otro texto", 1)).envio_id, "5xx = incierto");
// 4xx: un reintento sí, el tercero no
r = await pedir("f4", "programado", "", "Hola de nuevo", 0); await cerrar(r.envio_id, 429);
r = await pedir("f4", "programado", "", "Hola de nuevo", 1); t(!!r.envio_id, "4xx: 1 reintento"); await cerrar(r.envio_id, 400);
t(!(await pedir("f4", "programado", "", "Hola de nuevo", 2)).envio_id, "4xx: tercero no");

// seguidos sin respuesta: el 4.º no sale; si la persona escribe, se libera
for (let i = 0; i < 3; i++) { r = await pedir("seg", "programado", "", "seguimiento " + "abc"[i] + " distinto", i * 30); t(!!r.envio_id, "seguido " + i); await cerrar(r.envio_id, 200); }
t((await pedir("seg", "programado", "", "seguimiento d", 100)).motivo === "freno_seguidos_sin_respuesta", "4.º seguido");
await entra("seg", 110); t(!!(await pedir("seg", "respuesta", "", "Gracias por escribir", 111)).envio_id, "tras entrante sale");

// charla sana larga e intensa (lo real más intenso: 23/h): 40 turnos cada 8 min, 3 burbujas por turno, cortesías repetidas → no se corta nada
let cortes = 0;
for (let i = 0; i < 40; i++) { await entra("sana", i * 8); for (let b = 0; b < 3; b++) {
  const txt = b === 2 ? "Perfecto" : `respuesta ${i}-${b} sobre el pedido`; r = await pedir("sana", "respuesta", "", txt, i * 8 + 0.1 * (b + 1));
  if (!r.envio_id) { cortes++; console.log(" corte", i, b, r.motivo); } else await cerrar(r.envio_id, 200); } }
t(cortes === 0, "charla sana cortes=" + cortes);
// el humano del negocio: sin «seguidos», con tope por hora propio
let int = 0; for (let i = 0; i < 25; i++) { r = await pedir("ale", "interno", "", "Nueva derivación #" + i, i); if (r.envio_id) { int++; await cerrar(r.envio_id, 200); } }
t(int === 20, "interno por hora: " + int);
// bucle lento: el mismo texto una vez por día ×10 sin que la persona escriba → sale 1
salen = 0; for (let d = 0; d < 10; d++) { r = await pedir("lento", "programado", "", "Seguimos con tu caso?", d * 60 * 24); if (r.envio_id) { salen++; await cerrar(r.envio_id, 200); } }
t(salen === 1, "bucle lento → " + salen);
// textos distintos uno por día ×10 sin respuesta → el tope total corta en 8
salen = 0; for (let d = 0; d < 10; d++) { r = await pedir("lento2", "programado", "", "seguimiento numero " + "abcdefghij"[d], d * 60 * 24); if (r.envio_id) { salen++; await cerrar(r.envio_id, 200); } }
t(salen === 7, "seguidos_total: salen " + salen);
// al humano del negocio, dos derivaciones de leads distintos con el mismo texto fijo → salen las dos
r = await pedir("ale2", "interno", "", "Nuevo lead derivado LEAD-12345, mirá el CRM", 0); t(!!r.envio_id, "interno 1"); await cerrar(r.envio_id, 200);
t(!!(await pedir("ale2", "interno", "", "Nuevo lead derivado LEAD-67890, mirá el CRM", 5)).envio_id, "interno 2 (otro lead)");
// la persona pregunta lo mismo de nuevo: la cortesía vuelve a salir; la respuesta LARGA igual se frena por defecto
// (si la regresión del cliente muestra que es legítima, va como excepción en el bloque ⚠️ de ag_freno_pedir)
r = await pedir("rep", "respuesta", "", "Abrimos de lunes a viernes de 9 a 18 y los sábados de 9 a 13", 0); await cerrar(r.envio_id, 200);
r = await pedir("rep", "respuesta", "", "De nada!", 1); await cerrar(r.envio_id, 200); await entra("rep", 60);
t(!!(await pedir("rep", "respuesta", "", "De nada", 61)).envio_id, "cortesía tras entrante");
t((await pedir("rep", "respuesta", "", "Abrimos de lunes a viernes de 9 a 18 y los sábados de 9 a 13", 62)).motivo === "freno_texto_repetido", "larga igual: frena por defecto");
console.log(`ok ${ok} · fallas ${mal}`); process.exit(mal ? 1 : 0);
