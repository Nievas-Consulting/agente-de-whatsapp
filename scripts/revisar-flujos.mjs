#!/usr/bin/env node
/**
 * Revisa los flujos de n8n EXPORTADOS (los .json de una carpeta), sin claves y sin tocar n8n:
 *   · todo webhook tiene clave (authentication distinto de "none");
 *   · ningún nodo manda por la API de envío de ManyChat o de WhatsApp (la única puerta es la app, con el freno);
 *   · ningún nodo que llama a la app tiene reintentos automáticos;
 *   · pinData vacío (un export guarda datos reales de las ejecuciones).
 *
 *   node scripts/revisar-flujos.mjs <carpeta con los .json>      (por ejemplo, los que exportó tu sistema)
 *
 * Sale con 1 si algo no pasa. Para exportar los flujos, usa la herramienta de flujos de tu sistema.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const carpeta = process.argv[2];
if (!carpeta) { console.error("uso: node scripts/revisar-flujos.mjs <carpeta con los .json de n8n>"); process.exit(2); }
const archivos = [];
const recorrer = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? recorrer(p) : n.endsWith(".json") && archivos.push(p); } };
recorrer(carpeta);
const ENVIA = /manychat\.com\/fb\/sending|sendContent|sendFlow|sendWhatsAppTemplate|graph\.facebook\.com[^"'\s]*\/messages/i;
let mal = 0, flujos = 0;
for (const f of archivos) {
  let w; try { w = JSON.parse(readFileSync(f, "utf8")); } catch { continue; }
  if (!Array.isArray(w?.nodes)) continue;
  flujos++;
  const nombre = w.name ?? f;
  for (const n of w.nodes) {
    const params = JSON.stringify(n.parameters ?? {});
    if (n.type === "n8n-nodes-base.webhook" && (n.parameters?.authentication ?? "none") === "none") { mal++; console.log(`SIN CLAVE      ${nombre} · ${n.name}`); }
    if (ENVIA.test(params)) { mal++; console.log(`SEGUNDA PUERTA ${nombre} · ${n.name}: manda por su cuenta y esquiva el freno (las respuestas las manda la app)`); }
    if (n.retryOnFail && /\/api\/agente\//.test(params)) { mal++; console.log(`REINTENTO      ${nombre} · ${n.name}: sin reintentos automáticos`); }
  }
  if (w.pinData && Object.keys(w.pinData).length) { mal++; console.log(`DATOS FIJADOS  ${nombre}: vaciar pinData antes de guardarlo`); }
}
console.log(`revisar-flujos: ${flujos} flujo(s), ${mal ? mal + " problema(s)" : "limpio"}`);
process.exit(mal ? 1 : 0);
