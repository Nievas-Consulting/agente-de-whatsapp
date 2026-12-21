import { resolverPorNombre, tieneDato } from "../herramientas";
import { anunciaSinOperacion } from "../verificacion";
import type { ControlSalida, DefinicionAgente, Herramienta } from "../tipos";

/**
 * UN AGENTE DE EJEMPLO, de dominio neutro: una tienda con dos herramientas.
 *
 * Es el molde de lo que escribe cada cliente encima del esqueleto. Todo lo de este archivo es
 * "del cliente"; nada de aquí va al motor:
 *
 *   · el PROMPT: quién es, el negocio, el tono. Sin reglas de ejecución ("no confirmes sin…"):
 *     esas viven en las herramientas y en el protocolo del motor;
 *   · las HERRAMIENTAS con su regla adentro: `registrar_pedido` exige nombre y dirección, valida
 *     el producto y el stock, pide confirmación y devuelve el id del pedido como evidencia;
 *   · los TEXTOS aprobados, que el código pega literales;
 *   · los CONTROLES sobre lo que dice el agente (aquí: ningún precio que no haya salido de una
 *     consulta registrada).
 *
 * Al copiarlo para un cliente: el catálogo y `registrarPedido` se cambian por su base o su API.
 */

export type Producto = { nombre: string; precio: number; stock: number; unidad: string };

export type DependenciasTienda = {
  catalogo: () => Promise<Producto[]>;
  /** Escribe el pedido en el sistema del negocio y devuelve su id. En la sala NO se llama (ver abajo). */
  registrarPedido: (p: { producto: string; cantidad: number; nombre: string; direccion: string; total: number }) => Promise<{ id: string }>;
};

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

export function agenteTienda(dep: DependenciasTienda): DefinicionAgente {
  // ⭐ El modelo NOMBRA el producto y el código lo resuelve: las herramientas reciben el
  // nombre, nunca un id copiado de una lista. Si hay más de uno posible, se pregunta; no se elige.
  const resolver = async (nombre: string) => resolverPorNombre(nombre, await dep.catalogo(), (p) => p.nombre, { alcance: "catálogo completo" });
  const buscar = async (nombre: string) => {
    const r = await resolver(nombre);
    return r.estado === "uno" ? r.item : null;
  };

  const consultarPrecio: Herramienta = {
    nombre: "consultar_precio",
    descripcion: "Precio, unidad y stock de un producto del catálogo, por su NOMBRE (como lo dijo la persona). Usala antes de dar cualquier precio.",
    tipo: "consulta",
    parametros: {
      type: "object",
      properties: { producto: { type: "string", description: "El nombre del producto" } },
      required: ["producto"],
      additionalProperties: false,
    },
    async ejecutar(args) {
      const r = await resolver(args.producto);
      if (r.estado === "varios") {
        return {
          ok: true,
          datos: {
            encontrado: false, producto_consultado: args.producto, varios: r.opciones.map((x) => x.nombre),
            que_hacer: "hay más de uno con ese nombre: preguntale cuál, mostrando las opciones; no elijas por la persona",
          },
        };
      }
      if (r.estado === "ninguno") {
        // ⭐ La herramienta dice su ALCANCE: "no está en el catálogo" es distinto
        // de "no encontré nada en los 5 primeros". Sin esto el modelo niega lo que existe.
        const nombres = (await dep.catalogo()).map((x) => x.nombre);
        return { ok: true, datos: { encontrado: false, producto_consultado: args.producto, alcance: r.alcance, hay: nombres } };
      }
      const p = r.item;
      return { ok: true, datos: { encontrado: true, producto: p.nombre, precio: p.precio, unidad: p.unidad, stock: p.stock } };
    },
  };

  const registrarPedido: Herramienta = {
    nombre: "registrar_pedido",
    descripcion: "Registra un pedido de un producto del catálogo para la persona.",
    tipo: "accion",
    requiereConfirmacion: true,
    // Lo que entra al resumen y al pedido: si cambia antes del "sí", resumen nuevo.
    usaHechos: ["nombre", "direccion"],
    parametros: {
      type: "object",
      properties: {
        producto: { type: "string" },
        cantidad: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["producto", "cantidad"],
      additionalProperties: false,
    },
    // ⭐ La regla vive Aquí. El prompt no dice "pedí el nombre antes de registrar": si falta, la
    // herramienta lo rechaza y le dice al modelo qué conseguir.
    requisitos: [
      tieneDato("nombre"),
      tieneDato("direccion", { que: "la dirección de entrega" }),
      // Antes de ofrecer el resumen, no después del "sí": no se le propone a nadie lo que no hay.
      { que: "un producto del catálogo con stock para esa cantidad", cumple: async (a) => ((await buscar(a.producto))?.stock ?? 0) >= a.cantidad },
    ],
    // ⭐ El resumen lo arma el CÓDIGO con lo que resolvió (el nombre del catálogo, el total calculado), no
    // con lo que escribió el modelo; y el motor exige que salga TAL CUAL (el código
    // armó "luz cálida", el modelo escribió "luz fría", la persona confirmó y se registró la cálida).
    resumen: async (a, ctx) => {
      const p = (await buscar(a.producto))!;
      const total = (p.precio * a.cantidad).toLocaleString("es-AR");
      return `${a.cantidad} de ${p.nombre} ($${total}), a nombre de ${ctx.hechos.nombre?.valor}, con entrega en ${ctx.hechos.direccion?.valor}`;
    },
    async ejecutar(args, ctx) {
      const p = await buscar(args.producto);
      if (!p) return { ok: false, error: `"${args.producto}" no está en el catálogo` };
      if (p.stock < args.cantidad) return { ok: false, error: `hay ${p.stock} ${p.unidad} de ${p.nombre}, no alcanza para ${args.cantidad}` };
      const total = p.precio * args.cantidad;
      // ⚠️ En la sala de prueba no se escribe en el sistema del negocio: la evidencia dice que
      // es de prueba. Si no, las charlas de prueba ensucian lo que el cliente mira.
      const { id } = ctx.esPrueba
        ? { id: "PRUEBA-" + ctx.turnoId }
        : await dep.registrarPedido({
            producto: p.nombre, cantidad: args.cantidad, total,
            nombre: String(ctx.hechos.nombre!.valor), direccion: String(ctx.hechos.direccion!.valor),
          });
      return {
        ok: true,
        datos: { pedido: id, producto: p.nombre, cantidad: args.cantidad, total },
        evidencia: { pedido_id: id, ...(ctx.esPrueba ? { prueba: true } : {}) },
        textos: ["condiciones_envio"],
      };
    },
  };

  /**
   * Control sobre lo que dice el AGENTE (no sobre la persona): todo "$ N" del texto tiene que ser
   * un precio (o precio × cantidad) que salió de una operación ejecutada en esta conversación. Es la versión
   * de "cifras literales" del estándar: un precio inventado no sale.
   */
  const preciosRespaldados: ControlSalida = (r, { operaciones }) => {
    const respaldados = new Set<number>();
    for (const o of operaciones) {
      // Lo que dice un resumen lo armó el código (con el precio del catálogo): también está respaldado.
      if (o.resumen) for (const m of o.resumen.matchAll(/\$\s?([\d.]+(?:,\d+)?)/g)) respaldados.add(Number(m[1]!.replace(/\./g, "").replace(",", ".")));
      if (o.estado !== "ejecutada" || !o.resultado) continue;
      for (const k of ["precio", "total"]) if (typeof o.resultado[k] === "number") respaldados.add(o.resultado[k] as number);
    }
    const dichos = [...r.texto.matchAll(/\$\s?([\d.]+(?:,\d+)?)/g)].map((m) => Number(m[1]!.replace(/\./g, "").replace(",", ".")));
    // Un total (precio × cantidad) también está respaldado: sale de un precio consultado.
    const esTotal = (n: number) => [...respaldados].some((p) => p > 0 && n % p === 0 && n / p <= 100);
    const sueltos = dichos.filter((n) => !respaldados.has(n) && !esTotal(n));
    return sueltos.length ? `el texto dice ${sueltos.map((n) => "$" + n).join(", ")} y eso no salió de ninguna consulta: consultá el precio antes de darlo` : null;
  };

  return {
    nombre: "tienda-ejemplo",
    prompt: [
      "Sos quien atiende el WhatsApp de una tienda de almacén. Escribís como una persona del local: corto, cálido, en español rioplatense, sin listas ni negritas.",
      "Ayudás a consultar precios y a hacer pedidos con entrega a domicilio. Si preguntan algo que no tiene que ver con la tienda, respondé breve y volvé a lo tuyo.",
    ].join("\n"),
    herramientas: [consultarPrecio, registrarPedido],
    // ⭐ La lista de derivación del cliente (lista-derivacion.ts): una sola regla, en un solo lugar. El prompt
    // de arriba no habla de derivar. La primera versión sale del relevamiento; el negocio la completa cuando el agente ya atiende.
    // «Pedir una persona» está siempre; lo que no está aquí sigue la postura ante la duda (ofrecer).
    derivacion: {
      anteLaDuda: "ofrecer",
      reglas: [
        { tema: "un reclamo por un pedido o un producto que llegó mal", salida: "pasamelo" },
        { tema: "un cobro mal hecho, un reintegro o dar de baja una cuenta", salida: "pasamelo" },
        { tema: "un pedido grande para un comercio o un comedor (precio especial)", salida: "contestalo_y_avisame",
          nota: "Pásale los precios de lista y cuéntale que el equipo lo mira para hacerle precio" },
        { tema: "precios, stock, envíos y pedidos comunes", salida: "no", nota: "Lo resolvés con tus herramientas" },
        { tema: "horarios exactos de entrega o reposiciones futuras", salida: "no", nota: "Di que no lo sabes; no lo inventes" },
      ],
    },
    datos: { nombre: "nombre de la persona, para el pedido", direccion: "dirección de entrega" },
    textos: {
      condiciones_envio: "El envío es sin cargo dentro del barrio y llega en el día si pedís antes de las 13.",
      // ⭐ El respaldo NUNCA le pide a la persona que escriba de nuevo: cuando no queda nada
      // comprobado que decir, ofrece una persona con una pregunta. Si lo acepta, el modelo deriva.
      respaldo: "Perdón, eso no te lo puedo contestar bien por acá. Si querés, le paso tu consulta a alguien de la tienda.",
      respaldo_derivado: "Perdón, eso no te lo puedo contestar bien por acá. Ya le pasé tu consulta a alguien de la tienda y te escribe por acá.",
      // Sin un medio de aviso configurado, el respaldo no ofrece una persona que no existe.
      respaldo_sin_derivacion: "Perdón, eso no te lo puedo contestar bien por acá.",
      // Si el turno quedó con un pedido esperando confirmación, el respaldo repite el resumen del código.
      respaldo_resumen: "{resumen}. ¿Te lo confirmo?",
    },
    controles: [
      preciosRespaldados,
      // Red sobre lo que dice el AGENTE: "tu pedido quedó registrado" sin declarar el pedido hecho.
      anunciaSinOperacion([{
        // Amplio para el ANUNCIO ("su pedido de 2 yerbas fue registrado", "Pedido registrado ✅"),
        // y fuera la pregunta del resumen y la falla honesta: el helper descarta las preguntas, y
        // `excluir` las cláusulas negadas o condicionales. Frenar esas rompe justo los dos mensajes
        // que más importan; dejar pasar un anuncio falso rompe la regla (verificadores, 2da y 3ra pasada).
        patron: /\bpedido\b[^.?!]{0,40}\b(registrad[oa]|anotad[oa]|confirmad[oa]|hecho|listo|en camino)\b|\b(registré|anoté|confirmé)[^.?!]{0,15}\bpedido\b/i,
        excluir: /\b(no|todavía|aún|para|si|cuando|sin|falta|faltan)\b/i,
        herramienta: "registrar_pedido",
        que: "un pedido hecho",
      }]),
    ],
  };
}

/** Catálogo de juguete para la sala y los tests. */
export const CATALOGO_DE_EJEMPLO: Producto[] = [
  { nombre: "yerba", precio: 3200, stock: 40, unidad: "paquetes de 1 kg" },
  { nombre: "aceite", precio: 2500, stock: 3, unidad: "botellas de 1,5 l" },
  { nombre: "fideos", precio: 1100, stock: 0, unidad: "paquetes de 500 g" },
];
