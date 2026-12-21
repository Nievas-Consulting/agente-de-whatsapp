"use client";

import { useEffect, useRef, useState } from "react";
import type { DetalleDeLaSala } from "@/lib/agente/estandar/sala";

/**
 * La charla de la sala. Una pregunta, una respuesta: el turno vuelve en la misma llamada, sin
 * poll, así que no existe la trampa del mensaje pintado dos veces (el poll de /nuevos y el
 * turno en vuelo se pisaban). Y no se manda otro mensaje mientras hay uno en vuelo.
 *
 * Colores sobrios y neutros a propósito: al copiarlo a un cliente, se cambian las variables de
 * `--sala-*` por los de SU material real (molde de la sala, línea 5). Nada más.
 */

type Mensaje = { quien: "persona" | "agente" | "error"; texto: string; detalle?: DetalleDeLaSala };

const nuevaSesion = () =>
  (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^a-z0-9-]/gi, "");

export default function Sala({ token, detalle }: { token: string; detalle: boolean }) {
  const [sesion, setSesion] = useState("");
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [enVuelo, setEnVuelo] = useState(false);
  const [queEs, setQueEs] = useState(false);
  const fin = useRef<HTMLDivElement>(null);

  // Cada carga de la página es una charla nueva: si la sesión sobreviviera a la recarga, la
  // pantalla arrancaría vacía y el agente seguiría la charla vieja, y lo que se prueba no se ve.
  useEffect(() => {
    setSesion(nuevaSesion());
  }, [token]);
  useEffect(() => {
    fin.current?.scrollIntoView({ behavior: "smooth" });
  }, [mensajes, enVuelo]);

  const api = (cuerpo: Record<string, unknown>) =>
    fetch(`/api/probar/${token}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sesion, ...cuerpo }) });

  async function mandar() {
    const t = texto.trim();
    if (!t || enVuelo || !sesion) return;
    setTexto("");
    setMensajes((m) => [...m, { quien: "persona", texto: t }]);
    setEnVuelo(true);
    try {
      const r = await api({ accion: "turno", texto: t });
      const d = await r.json().catch(() => ({}));
      setMensajes((m) => [...m, r.ok ? { quien: "agente", texto: d.respuesta, detalle: d.detalle } : { quien: "error", texto: d.error ?? "HTTP " + r.status }]);
    } catch (e: any) {
      setMensajes((m) => [...m, { quien: "error", texto: "no se pudo conectar: " + (e?.message ?? e) }]);
    } finally {
      setEnVuelo(false);
    }
  }

  async function empezarDeNuevo() {
    if (enVuelo) return;
    await api({ accion: "reiniciar" }).catch(() => {});
    setSesion(nuevaSesion());
    setMensajes([]);
  }

  return (
    <div className="sala">
      <style>{CSS}</style>
      <header>
        <div>
          <span className="titulo">Sala de prueba</span>
          <button className="link" onClick={() => setQueEs((v) => !v)}>Qué es esto</button>
        </div>
        <button className="sobrio" onClick={empezarDeNuevo} disabled={enVuelo}>Empezar de nuevo</button>
      </header>

      {queEs && (
        <div className="queEs">
          Acá hablás con el agente real, con sus reglas y sus herramientas. <b>Lo que escribas no le llega a nadie</b>:
          no sale por WhatsApp y no se registra ningún pedido o reserva de verdad. <b>Lo que sí es real y cuesta</b>:
          cada mensaje consulta al modelo con la API del negocio, y la sala tiene un tope de gasto por día.
        </div>
      )}

      <main>
        {mensajes.map((m, i) => (
          <div key={i} className={"fila " + m.quien}>
            <div className="burbuja">{m.texto}</div>
            {detalle && m.detalle && <Detalle d={m.detalle} />}
          </div>
        ))}
        {enVuelo && <div className="fila agente"><div className="burbuja escribiendo">…</div></div>}
        <div ref={fin} />
      </main>

      <form onSubmit={(e) => { e.preventDefault(); mandar(); }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribí como lo haría alguien por WhatsApp" maxLength={2000} />
        <button type="submit" disabled={enVuelo || !texto.trim()}>Enviar</button>
      </form>
    </div>
  );
}

/** El detrás de escena del turno. Los errores se muestran en rojo, nunca se esconden. */
function Detalle({ d }: { d: DetalleDeLaSala }) {
  const c = d.consumo;
  return (
    <div className="detalle">
      <div>
        <b>fuente:</b> <span className={d.fuente === "respaldo" ? "mal" : ""}>{d.fuente}{d.respaldo ? ` (${d.respaldo})` : ""}</span>
        {d.error && <span className="mal"> · {d.error}</span>}
      </div>
      {d.herramientas.length > 0 && (
        <div>
          <b>herramientas:</b>{" "}
          {d.herramientas.map((h, i) => (
            <span key={i} className={h.ok ? "" : "mal"}>
              {h.nombre}{h.operacion_id ? ` #${h.operacion_id}` : ""}{h.estado ? ` ${h.estado}` : ""}{h.ok ? "" : ` ✗ ${h.porque ?? ""}`}
              {i < d.herramientas.length - 1 ? " · " : ""}
            </span>
          ))}
        </div>
      )}
      {d.operaciones.length > 0 && (
        <div>
          <b>operaciones:</b>{" "}
          {d.operaciones.map((o) => `#${o.id} ${o.herramienta} ${o.estado}${o.evidencia ? " " + JSON.stringify(o.evidencia) : ""}${o.error ? " (" + o.error + ")" : ""}`).join(" · ")}
        </div>
      )}
      <div>
        <b>verificación:</b>{" "}
        {d.verificacion.length === 0 ? "-" : d.verificacion.map((v) => (
          <span key={v.intento} className={v.ok ? "bien" : "mal"}>
            {v.intento}: {v.ok ? "ok" : v.motivos.join(" | ")}{" "}
          </span>
        ))}
      </div>
      <div>
        <b>consumo:</b> {c.modelo} · {c.pasos} pasos · {c.tokens_entrada}+{c.tokens_salida} tokens
        {c.costo_usd !== null ? ` · USD ${c.costo_usd.toFixed(4)}` : ""}
      </div>
    </div>
  );
}

const CSS = `
:root { --sala-fondo:#f7f7f5; --sala-texto:#1d1d1b; --sala-suave:#6b6b66; --sala-borde:#deded8;
        --sala-persona:#e8eef7; --sala-agente:#ffffff; --sala-acento:#2f4f6f; --sala-mal:#b3261e; --sala-bien:#2e7d32; }
@media (prefers-color-scheme: dark) {
  :root { --sala-fondo:#161615; --sala-texto:#ecece8; --sala-suave:#9a9a94; --sala-borde:#33332f;
          --sala-persona:#22303f; --sala-agente:#20201e; --sala-acento:#9fbfe0; --sala-mal:#ff8a80; --sala-bien:#81c784; }
}
body { margin:0; background:var(--sala-fondo); color:var(--sala-texto); font:15px/1.45 system-ui, sans-serif; }
.sala { max-width:720px; margin:0 auto; min-height:100vh; display:flex; flex-direction:column; padding:0 16px; box-sizing:border-box; }
header { display:flex; justify-content:space-between; align-items:center; padding:14px 0; border-bottom:1px solid var(--sala-borde); }
.titulo { font-size:14px; font-weight:600; margin-right:12px; }
button { font:inherit; cursor:pointer; }
.link { background:none; border:0; color:var(--sala-suave); text-decoration:underline; font-size:13px; padding:0; }
.sobrio { background:none; border:1px solid var(--sala-borde); color:var(--sala-texto); border-radius:6px; padding:5px 10px; font-size:13px; }
.queEs { margin-top:10px; padding:10px 12px; border:1px solid var(--sala-borde); border-radius:8px; font-size:13px; color:var(--sala-suave); }
main { flex:1; padding:16px 0; display:flex; flex-direction:column; gap:10px; }
.fila { display:flex; flex-direction:column; }
.fila.persona { align-items:flex-end; }
.burbuja { max-width:85%; padding:8px 12px; border-radius:12px; white-space:pre-wrap; overflow-wrap:anywhere; border:1px solid var(--sala-borde); }
.persona .burbuja { background:var(--sala-persona); }
.agente .burbuja { background:var(--sala-agente); }
.error .burbuja { color:var(--sala-mal); border-color:var(--sala-mal); }
.escribiendo { color:var(--sala-suave); }
.detalle { max-width:85%; margin-top:4px; font:12px/1.4 ui-monospace, monospace; color:var(--sala-suave); overflow-wrap:anywhere; }
.mal { color:var(--sala-mal); } .bien { color:var(--sala-bien); }
form { position:sticky; bottom:0; display:flex; gap:8px; padding:12px 0 16px; background:var(--sala-fondo); border-top:1px solid var(--sala-borde); }
input { flex:1; min-width:0; font:inherit; padding:9px 12px; border:1px solid var(--sala-borde); border-radius:8px; background:var(--sala-agente); color:var(--sala-texto); }
form button { border:0; border-radius:8px; padding:0 16px; background:var(--sala-acento); color:var(--sala-fondo); }
form button:disabled { opacity:.5; cursor:default; }
`;
