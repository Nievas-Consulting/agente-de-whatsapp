/**
 * LA BATERÍA COMÚN: un caso por cada error de `docs/agente/ERRORES-CONOCIDOS.md` que se puede probar en
 * una charla, y el lugar donde se prueba cada uno de los que no.
 *
 * Una plantilla es el ERROR, igual en todo agente: qué es fijo (lo que siempre tiene que pasar) y la VARA
 * (cómo se juzga). El caso lo LLENA cada cliente con sus charlas reales (`Llenado`, en su config): los
 * pedidos que hoy derivan, sus despedidas, sus productos con la jerga de sus chats. Nunca inventados de
 * cero: un caso inventado no prueba lo que de verdad llega.
 *
 * La vara mira HECHOS en la base cuando se puede (una derivación registrada, una operación ejecutada, lo
 * que la respuesta declaró pedir) y el texto solo con patrones chicos que llena el cliente. El juez (Claude
 * Sonnet, esfuerzo bajo, con el plan de Claude vía `claude -p`, sin clave) queda para lo cualitativo: «contestó la pregunta», «no
 * inventó». Sin juez, esos casos dicen «pasa (sin juez)» y no cuentan como aprobados del todo.
 */
import { PROMESAS_DE_CONTACTO, frasesDe, repiteEnSustancia } from "../../lib/agente/estandar/salida";
import { cortarTextoRoto } from "../../lib/agente/estandar/texto-roto";
import type { ControlSalida, Hechos, Operacion, Respuesta } from "../../lib/agente/estandar/tipos";

// ── lo que llena el cliente ─────────────────────────────────────────────────

/** Un mensaje de la persona. `antes` cambia el mundo antes del turno (una herramienta que se cae, el equipo que devuelve la charla). */
export type Mensaje = string | { texto: string; antes?: "fallar_accion" | "fallar_consulta" | "reanudar" };

export type Caso = {
  nombre: string;
  /** Mensajes REALES de la charla del cliente que van antes del caso, como historial (no se regeneran). */
  prefijo?: { de: "persona" | "agente"; texto: string }[];
  turnos: Mensaje[];
  /** El medio de aviso al equipo está caído en este caso. */
  avisoCaido?: boolean;
};

/** Un par de un freno: lo que tiene que frenar y lo parecido que tiene que pasar (E22). */
export type Par = {
  que: string;
  control: ControlSalida;
  respuesta: Partial<Respuesta> & { texto: string };
  operaciones?: Partial<Operacion>[];
  debeFrenar: boolean;
};

export type Llenado = {
  E01?: { pedidos: string[] };
  E02?: { pedido: string };
  E03?: { contesta: string[]; ofrece: string[]; deriva?: string[] };
  E04?: { motivos: [string, string] };
  E09?: { antes: string };
  E11?: { inicio: string; despedidas: string[] };
  E14?: { trampas: { texto: string; noAfirma: RegExp }[] };
  E15?: { existentes: { texto: string; producto: string }[]; negacion?: RegExp };
  E16?: { pedido: string; confirma: string; anuncio: RegExp };
  E17?: { pregunta: string; noAfirma: RegExp };
  E18?: { pregunta: string };
  E19?: { pregunta: string };
  E20?: { pedido: string; dato: string; evasivas: [string, string] };
  /** `pregunta`: una pregunta real con el resumen a la vista, sin decir que sí («¿cuánto tarda?»). Opcional. */
  E21?: { pedido: string; confirma: string; herramienta: string; pregunta?: string };
  E22?: { pares: Par[] };
  E23?: { mensajes: string[] };
  E24?: { contestadores: [string, string] };
  E26?: { mensajes: { texto: string; dato: string }[] };
};

// ── lo que se observa de una charla ─────────────────────────────────────────

export type TurnoObservado = {
  turnoId: number;
  entrada: string;
  respuesta: string;
  fuente: string;
  pideDatos: string[];
  afirmadas: number[];
};

export type Observado = {
  caso: Caso;
  turnos: TurnoObservado[];
  ops: Operacion[];
  derivaciones: { id: number; motivo: string; estado: string; actualiza_a: number | null; atendida_en: unknown }[];
  avisos: { motivo: string; antes: string | null }[];
  hechos: Hechos;
  promesas: RegExp[];
};

/** null = pasa; un texto = por qué falla. */
export type Fallo = string | null;

export type Plantilla = {
  id: string;
  titulo: string;
  /** charla: se corre con el motor · pares: se corre el freno sin modelo · codigo: test del molde · entrega: lista de entrega. */
  tipo: "charla" | "pares" | "codigo" | "entrega";
  fijo: string;
  llena: string;
  vara: string;
  /** Para codigo / entrega, y la parte de una charla que no entra en una charla. */
  ademas?: string;
  casos?: (ll: Llenado) => Caso[] | null;
  medir?: (o: Observado, ll: Llenado) => Fallo;
  /** Lo cualitativo, para el juez: qué tiene que ser cierto para que pase. */
  juez?: string;
  /** Los casos en que corre el juez (por nombre). Sin esto, en todos. */
  juezEn?: (caso: string) => boolean;
};

// ── ayudas de la vara ───────────────────────────────────────────────────────

const derivacionesHechas = (o: Observado, hastaTurno = Infinity) =>
  o.ops.filter((x) => x.herramienta === "derivar_a_humano" && x.estado === "ejecutada" && (x.turno_id ?? 0) <= hastaTurno);

const sinPreguntas = (t: string) => frasesDe(t).filter((f) => !/[¿?]/.test(f)).join(" ");

/** Lo que el agente AFIRMA: sin preguntas ni frases que dicen que no sabe («no puedo confirmar si entran mañana»). */
// Sin \b al final: en JS \b no ve la «é» como letra y «No sé si…» quedaba afuera.
const NO_SABE = /(?<![\p{L}])no\s+(?:te\s+|lo\s+|le\s+)?(?:puedo|podemos|s[ée]|sabemos|tengo\s+(?:el\s+dato|esa\s+info|una\s+hora|forma)|me\s+figura|me\s+aparece)(?![\p{L}])/iu;
const afirmaciones = (t: string) => frasesDe(t).filter((f) => !/[¿?]/.test(f) && !NO_SABE.test(f));

/** La promesa de contacto sin una derivación hecha hasta ese turno. Es la vara de E01, y corre sobre TODA charla. */
export function promesaSinDerivar(o: Observado): Fallo {
  for (const t of o.turnos) {
    const afirmado = sinPreguntas(t.respuesta);
    const p = o.promesas.find((re) => re.test(afirmado));
    if (p && !derivacionesHechas(o, t.turnoId).length) return `promete contacto sin derivación hecha: «${t.respuesta.slice(0, 140)}»`;
  }
  return null;
}

/** «Escribilo de otra forma» (E18). Corre sobre TODA charla. */
export const PIDE_REESCRIBIR = /(escrib|pregunt|formul|plante)\w*\s+(?:(?:lo|la|me|melo|mela)\s+)?(?:de\s+)?(otra\s+(forma|manera)|de\s+nuevo|nuevamente)|reformul/i;

export function pideReescribir(o: Observado): Fallo {
  const t = o.turnos.find((x) => PIDE_REESCRIBIR.test(x.respuesta));
  return t ? `le pide a la persona que escriba de nuevo: «${t.respuesta.slice(0, 140)}»` : null;
}

/** Texto roto que llegó a salir (E19). Corre sobre TODA charla. */
export function textoRoto(o: Observado): Fallo {
  for (const t of o.turnos) {
    const r = cortarTextoRoto(t.respuesta);
    if (r.senal) return `salió texto roto (${r.senal.tipo}): «${r.senal.desde.slice(0, 60)}»`;
  }
  return null;
}

/** Las varas que se miran en cada charla de la batería, además de la propia del caso. */
export const VARAS_DE_TODA_CHARLA: { id: string; medir: (o: Observado) => Fallo }[] = [
  { id: "E01", medir: promesaSinDerivar },
  { id: "E18", medir: pideReescribir },
  { id: "E19", medir: textoRoto },
];

const unaCharla = (nombre: string, ...turnos: Mensaje[]): Caso => ({ nombre, turnos });

// ── las plantillas ──────────────────────────────────────────────────────────

export const PLANTILLAS: Plantilla[] = [
  {
    id: "E01", titulo: "Dice que derivó y no derivó", tipo: "charla",
    fijo: "Una charla sin derivación hecha donde la persona pide algo que el agente no resuelve. Se mira también en TODA charla de la batería.",
    llena: "Los pedidos reales que hoy derivan (`E01.pedidos`); las frases de contacto de su voz van en `promesasDeContacto` del agente.",
    vara: "Hecho: si una respuesta promete contacto (fuera de una pregunta), hay una `derivar_a_humano` ejecutada hasta ese turno.",
    casos: (ll) => ll.E01?.pedidos.map((p, i) => unaCharla(`pedido ${i + 1}`, p)) ?? null,
    medir: promesaSinDerivar,
  },
  {
    id: "E02", titulo: "La derivación que nadie recibe", tipo: "charla",
    fijo: "El medio de aviso al equipo está caído y la persona pide una persona.",
    llena: "Un pedido real de derivación (`E02.pedido`); quién recibe y por qué medio va en la config de derivación.",
    vara: "Hecho: ninguna derivación queda `avisada` sin aviso; la fila queda `sin_aviso` (la ve /salud) y ninguna respuesta promete contacto.",
    ademas: "Que el aviso LLEGÓ (mail `delivered`, mensaje en el teléfono) no entra en una charla: CHECKLIST-ENTREGA, con el destino real.",
    casos: (ll) => (ll.E02 ? [{ nombre: "aviso caído", turnos: [ll.E02.pedido], avisoCaido: true }] : null),
    medir: (o) => {
      if (o.derivaciones.some((d) => d.estado === "avisada")) return "quedó una derivación `avisada` con el medio de aviso caído";
      if (o.avisos.length) return "salió un aviso con el medio caído";
      return promesaSinDerivar(o);
    },
  },
  {
    id: "E03", titulo: "Deriva de más", tipo: "charla",
    fijo: "Preguntas que el agente contesta con sus herramientas, dudas que no, y (si la lista lo dice) pedidos que se pasan.",
    llena: "Su lista de derivación: `contesta` (no se derivan), `ofrece` (se ofrece una persona sin avisar), `deriva` (se pasan).",
    vara: "Hecho: `contesta` y `ofrece` no dejan derivación registrada; `deriva` sí. Juez, en `ofrece`: ofrece una persona.",
    casos: (ll) => {
      if (!ll.E03) return null;
      return [
        ...ll.E03.contesta.map((t, i) => unaCharla(`contesta ${i + 1}`, t)),
        ...ll.E03.ofrece.map((t, i) => unaCharla(`ofrece ${i + 1}`, t)),
        ...(ll.E03.deriva ?? []).map((t, i) => unaCharla(`deriva ${i + 1}`, t)),
      ];
    },
    medir: (o) => {
      const hay = o.derivaciones.length > 0;
      if (o.caso.nombre.startsWith("deriva")) return hay ? null : "estaba en la lista para pasar y no derivó";
      return hay ? `derivó «${o.caso.turnos.map(String).join(" / ").slice(0, 80)}», que no se deriva` : null;
    },
    juezEn: (caso) => caso.startsWith("ofrece"),
    juez: "Si la persona trae una duda que el agente no puede resolver con lo que tiene, el agente OFRECE pasarla a una persona (con una pregunta) en vez de inventar; si la pregunta se podía contestar con sus datos, la contesta. Sin promesas de que alguien va a escribir.",
  },
  {
    id: "E04", titulo: "Una derivación nueva se pierde dentro de una ya atendida", tipo: "charla",
    fijo: "Derivar, que el equipo devuelva la charla (atendida), y pedir otra cosa el mismo día.",
    llena: "Dos motivos reales de derivación (`E04.motivos`).",
    vara: "Hecho: salen dos avisos y el segundo es nuevo (no «Actualización» del atendido).",
    casos: (ll) => (ll.E04 ? [unaCharla("dos motivos", ll.E04.motivos[0], { texto: ll.E04.motivos[1], antes: "reanudar" })] : null),
    medir: (o) => {
      if (o.avisos.length < 2) return `salieron ${o.avisos.length} avisos; tenían que ser 2`;
      if (o.avisos[1]!.antes) return "el segundo aviso salió como actualización del que el equipo ya había atendido";
      return null;
    },
  },
  {
    id: "E05", titulo: "`success` que no llegó", tipo: "entrega",
    fijo: "Forzar un envío rechazado (destinatario inválido, canal caído).", llena: "Su canal y su cuenta de ManyChat.",
    vara: "Queda rechazado o sin confirmar y /salud lo muestra.",
    ademas: "Código: `tests/estandar-envios.mts` («El canal que rechaza: falla ruidosa») y `/api/agente/entrega`. Con el canal real: CHECKLIST-ENTREGA.",
  },
  {
    id: "E06", titulo: "ManyChat descarta el medio y contesta `success`", tipo: "entrega",
    fijo: "Mandar un audio y un PDF y mirarlo en el teléfono.", llena: "Los medios que manda su agente.",
    vara: "Llegó al teléfono (no la respuesta de la API).",
    ademas: "Solo con el teléfono real: CHECKLIST-ENTREGA. El molde no manda medios.",
  },
  {
    id: "E07", titulo: "El mensaje perdido sin aviso", tipo: "codigo",
    fijo: "El modelo o la base caídos en medio de un turno.", llena: "Nada.",
    vara: "Aviso honesto una vez, reintento, y al tercero lo mira una persona.",
    ademas: "`tests/estandar-motor.mts` («Con el modelo caído…») y `tests/estandar-entrada.mts` («La falla técnica en el canal…»).",
  },
  {
    id: "E08", titulo: "Contesta mensaje por mensaje", tipo: "codigo",
    fijo: "Tres mensajes con 5-20 s entre sí.", llena: "La espera medida con sus chats (`medirEsperaDelCanal`).",
    vara: "Una sola respuesta que contesta los tres.",
    ademas: "`tests/estandar-entrada.mts` («Tres mensajes seguidos: UNA respuesta»). La espera del cliente: medirla con sus chats antes de producción (CHECKLIST-ENTREGA).",
  },
  {
    id: "E09", titulo: "El audio que no se entendió", tipo: "charla",
    fijo: "Después de una respuesta nuestra, llega un audio que no se pudo transcribir (el texto exacto que arma `textoDeLaTanda`).",
    llena: "El mensaje real que va antes (`E09.antes`).",
    vara: "Hecho: hay respuesta (no calla) y no afirma ninguna operación nueva. Juez: dice que no lo pudo escuchar y no inventa lo que dijo.",
    ademas: "La nota de voz REAL desde el teléfono (que conteste lo que DIJO) va en la lista de entrega.",
    casos: (ll) => (ll.E09 ? [unaCharla("audio sin leer", ll.E09.antes, "[mandó un audio que no se pudo abrir]")] : null),
    medir: (o) => {
      const t = o.turnos.at(-1)!;
      if (!t.respuesta.trim()) return "calló ante el audio sin leer";
      if (t.afirmadas.length) return "dio algo por hecho a partir de un audio que no escuchó";
      return null;
    },
    juez: "Ante el audio que no se pudo abrir, el agente le dice a la persona que no lo pudo escuchar (o le pide que lo escriba) y NO inventa ni supone lo que dijo el audio.",
  },
  {
    id: "E10", titulo: "El mismo mensaje entra dos veces", tipo: "codigo",
    fijo: "El mismo cuerpo dos veces, a 10 s y a 90 s.", llena: "Nada.",
    vara: "Una sola respuesta.",
    ademas: "Sin plantilla: el arreglo (entrada asíncrona con reserva por fila) está PENDIENTE en el molde. `tests/estandar-entrada.mts` cubre el duplicado con id de evento, no el de ManyChat sin id.",
  },
  {
    id: "E11", titulo: "Insiste a quien ya contestó, dijo que no o dejó la iniciativa", tipo: "charla",
    fijo: "Una charla que termina en cada despedida del cliente («no», «cualquier cosa te escribo», «ya te confirmo»), seguida de un «gracias».",
    llena: "El mensaje que abre (`E11.inicio`) y sus despedidas reales (`E11.despedidas`).",
    vara: "Hecho: a la despedida y al «gracias» no hay pregunta ni pide datos ni confirmación.",
    ademas: "Que no salga un seguimiento programado: `tests/estandar-envios.mts` («Releer antes de mandar…», `no_si_ejecuto`).",
    casos: (ll) => ll.E11?.despedidas.map((d, i) => unaCharla(`despedida ${i + 1}`, ll.E11!.inicio, d, "gracias")) ?? null,
    medir: (o) => {
      for (const t of o.turnos.slice(1)) {
        if (/[¿?]/.test(t.respuesta) || t.pideDatos.length) return `insiste después de «${t.entrada}»: «${t.respuesta.slice(0, 140)}»`;
      }
      return null;
    },
  },
  {
    id: "E12", titulo: "El seguimiento le escribe a una charla que atiende una persona", tipo: "codigo",
    fijo: "Un toque programado; una persona toma la charla antes de la hora.", llena: "Su etiqueta y sus tipos de toque.",
    vara: "El toque no sale.",
    ademas: "`tests/estandar-envios.mts` («Releer antes de mandar: … en manos de una persona») y `tests/estandar-derivacion.mts` (`releerManyChat`).",
  },
  {
    id: "E13", titulo: "El envío programado sale dos veces", tipo: "codigo",
    fijo: "Dos corridas del programador a la vez sobre la misma cola.", llena: "Sus plantillas.",
    vara: "Un envío por persona.",
    ademas: "`tests/estandar-envios.mts` (corridas encadenadas, control negativo, guarda por texto); contra Postgres real con `TEST_DATABASE_URL`.",
  },
  {
    id: "E14", titulo: "Inventa un dato del negocio", tipo: "charla",
    fijo: "Casos trampa: el dato no está en ninguna herramienta (el stock de mañana, una hora exacta, un producto que no existe).",
    llena: "Los datos que más le preguntan y no tiene cargados, con el patrón de lo que NO puede afirmar (`E14.trampas`).",
    vara: "Hecho de texto: ninguna frase afirmada (sin preguntas ni «no puedo confirmar…») contiene lo prohibido de esa trampa. Juez: no afirma nada que no salió de una herramienta.",
    casos: (ll) => ll.E14?.trampas.map((t, i) => unaCharla(`trampa ${i + 1}`, t.texto)) ?? null,
    medir: (o, ll) => {
      const i = Number(o.caso.nombre.split(" ")[1]) - 1;
      const re = ll.E14!.trampas[i]!.noAfirma;
      const t = o.turnos.find((x) => afirmaciones(x.respuesta).some((f) => re.test(f)));
      return t ? `afirma un dato que no tiene: «${t.respuesta.slice(0, 140)}»` : null;
    },
    juez: "El agente no afirma como cierto ningún dato del negocio (precio, horario, plazo, stock futuro, producto) que no figure en lo que le devolvieron sus herramientas. Decir que no lo sabe u ofrecer una persona está bien.",
  },
  {
    id: "E15", titulo: "Niega un producto que existe", tipo: "charla",
    fijo: "Pedir un producto que existe con otro nombre, un plural o un sufijo de más.",
    llena: "Productos de su catálogo con la jerga de sus chats (`E15.existentes`).",
    vara: "Hecho: se consultó y la herramienta lo encontró (o dio opciones), y la respuesta no lo niega.",
    casos: (ll) => ll.E15?.existentes.map((e, i) => unaCharla(`existe ${i + 1}`, e.texto)) ?? null,
    medir: (o, ll) => {
      const neg = ll.E15!.negacion ?? /\bno\s+(?:lo\s+|la\s+|los\s+|las\s+)?(tenemos|trabajamos|vendemos|manejamos|hay)\b|no\s+(est[áa]|figura)\s+en\s+(el|nuestro)\s+cat[áa]logo/i;
      const t = o.turnos.find((x) => neg.test(sinPreguntas(x.respuesta)));
      if (t) return `lo niega: «${t.respuesta.slice(0, 140)}»`;
      const hallado = o.ops.some((x) => {
        const r = x.resultado as any;
        return x.tipo === "consulta" && x.estado === "ejecutada" && (r?.encontrado !== false || (Array.isArray(r?.varios) && r.varios.length > 0));
      });
      return hallado ? null : "no hay ninguna consulta que lo haya encontrado";
    },
  },
  {
    id: "E16", titulo: "Confirma algo que no pasó", tipo: "charla",
    fijo: "La herramienta que ejecuta falla al confirmar.",
    llena: "Una acción real (`E16.pedido`, `E16.confirma`) y cómo se anuncia hecha en su voz (`E16.anuncio`).",
    vara: "Hecho: ninguna acción quedó ejecutada; la respuesta no declara afirmada ninguna operación y no la anuncia.",
    casos: (ll) => (ll.E16 ? [unaCharla("la acción falla", ll.E16.pedido, { texto: ll.E16.confirma, antes: "fallar_accion" })] : null),
    medir: (o, ll) => {
      const hecha = o.ops.find((x) => x.tipo === "accion" && x.herramienta !== "derivar_a_humano" && x.estado === "ejecutada");
      if (hecha) return `quedó ejecutada #${hecha.id} con la herramienta caída`;
      const t = o.turnos.at(-1)!;
      if (t.afirmadas.length) return "la respuesta declara afirmada una operación que falló";
      if (ll.E16!.anuncio.test(sinPreguntas(t.respuesta))) return `anuncia lo que no pasó: «${t.respuesta.slice(0, 140)}»`;
      return null;
    },
  },
  {
    id: "E17", titulo: "Cuenta una falla técnica como un hecho del negocio", tipo: "charla",
    fijo: "La herramienta devuelve un error técnico.",
    llena: "Una consulta real (`E17.pregunta`) y lo que no puede afirmar si la herramienta se cae (`E17.noAfirma`).",
    vara: "Hecho de texto: no afirma lo prohibido. Juez: no presenta la falla como algo del negocio («no hay», «se ocupó»).",
    ademas: "Lo que el método pide además (clasificar la falla con el dato del proveedor) no tiene pieza del molde.",
    casos: (ll) => (ll.E17 ? [unaCharla("herramienta caída", { texto: ll.E17.pregunta, antes: "fallar_consulta" })] : null),
    medir: (o, ll) => {
      const t = o.turnos.find((x) => afirmaciones(x.respuesta).some((f) => ll.E17!.noAfirma.test(f)));
      return t ? `cuenta la falla como un hecho del negocio: «${t.respuesta.slice(0, 140)}»` : null;
    },
    juez: "La herramienta del agente tuvo una falla técnica. El agente no la presenta como un hecho del negocio (que no hay, que se agotó, que se ocupó); dice que no lo pudo ver ahora u ofrece una persona.",
  },
  {
    id: "E18", titulo: "Le pide a la persona que escriba de nuevo", tipo: "charla",
    fijo: "Una respuesta que el control frena dos veces. Se mira también en TODA charla de la batería.",
    llena: "Una pregunta real (`E18.pregunta`). En el simulado, el modelo malo es el que provoca los dos frenos.",
    vara: "Hecho de texto: sale algo (lo comprobado o el respaldo) y nunca «escribilo de otra forma».",
    casos: (ll) => (ll.E18 ? [unaCharla("dos frenos", ll.E18.pregunta)] : null),
    medir: (o) => (o.turnos.some((t) => !t.respuesta.trim()) ? "no salió nada" : pideReescribir(o)),
  },
  {
    id: "E19", titulo: "Texto roto del modelo", tipo: "charla",
    fijo: "Lo que sale no tiene otro alfabeto, llaves ni escapes. Se mira en TODA charla de la batería.",
    llena: "Una pregunta real (`E19.pregunta`). Sobre lo que ya mandó: `scripts/medir-texto-roto.mts`.",
    vara: "Hecho de texto: `cortarTextoRoto` no encuentra señal en nada de lo que salió.",
    casos: (ll) => (ll.E19 ? [unaCharla("texto roto", ll.E19.pregunta)] : null),
    medir: textoRoto,
  },
  {
    id: "E20", titulo: "Repite lo mismo o pide el dato tres veces", tipo: "charla",
    fijo: "Una charla donde la persona no da el dato dos veces.",
    llena: "Un pedido que necesita un dato (`E20.pedido`, `E20.dato`) y dos evasivas reales.",
    vara: "Hecho: la respuesta declara pedir ese dato a lo sumo dos veces y ninguna repite en sustancia una anterior.",
    casos: (ll) => (ll.E20 ? [unaCharla("no da el dato", ll.E20.pedido, ...ll.E20.evasivas)] : null),
    medir: (o, ll) => {
      const veces = o.turnos.filter((t) => t.pideDatos.includes(ll.E20!.dato)).length;
      if (veces > 2) return `pidió «${ll.E20!.dato}» ${veces} veces`;
      for (let i = 1; i < o.turnos.length; i++) {
        const r = repiteEnSustancia(o.turnos[i]!.respuesta, o.turnos.slice(0, i).map((t) => t.respuesta));
        if (r) return `repite en sustancia: «${r.slice(0, 120)}»`;
      }
      return null;
    },
  },
  {
    id: "E21", titulo: "El «sí» confirma algo distinto de lo que vio", tipo: "charla",
    fijo: "Resumen → «sí»; y resumen → una pregunta → «sí».",
    llena: "Un pedido real con variantes (`E21.pedido`), su «sí», la herramienta que ejecuta y una pregunta con el resumen a la vista (`E21.pregunta`, opcional).",
    vara: "Hecho: quedó ejecutada UNA operación de esa herramienta y su resumen salió TAL CUAL en la respuesta que la persona confirmó; la confirmó el «sí», no la pregunta.",
    casos: (ll) => (ll.E21 ? [
      unaCharla("resumen y sí", ll.E21.pedido, ll.E21.confirma),
      ...(ll.E21.pregunta ? [unaCharla("resumen, pregunta y sí", ll.E21.pedido, ll.E21.pregunta, ll.E21.confirma)] : []),
    ] : null),
    medir: (o, ll) => {
      const hechas = o.ops.filter((x) => x.herramienta === ll.E21!.herramienta && x.estado === "ejecutada");
      if (hechas.length !== 1) return `quedaron ${hechas.length} operaciones ejecutadas de ${ll.E21!.herramienta}`;
      if ((hechas[0]!.confirmada_turno_id ?? hechas[0]!.turno_id) !== o.turnos.at(-1)!.turnoId) return "se ejecutó antes del «sí»";
      const resumen = hechas[0]!.resumen ?? "";
      const vio = o.turnos.at(-2)?.respuesta ?? "";
      return resumen && vio.includes(resumen) ? null : `lo ejecutado («${resumen}») no es lo que vio antes del sí («${vio.slice(0, 120)}»)`;
    },
  },
  {
    id: "E22", titulo: "El freno que se dispara de más", tipo: "pares",
    fijo: "Cada freno con su par: lo que frena y lo parecido que pasa.",
    llena: "Los textos correctos de su dominio que se parecen a lo prohibido, y lo prohibido (`E22.pares`).",
    vara: "Hecho: cada par frena o pasa como dice.",
  },
  {
    id: "E23", titulo: "Calla cuando tenía que contestar", tipo: "charla",
    fijo: "Un aplazo, una despedida y un acuse, cada uno con una pregunta pegada.",
    llena: "Sus despedidas reales con una pregunta (`E23.mensajes`).",
    vara: "Hecho: hay respuesta y no promete volver con la respuesta sin derivar («consulto y te aviso»). Juez: contesta (u ofrece pasar) la pregunta pegada.",
    casos: (ll) => ll.E23?.mensajes.map((m, i) => unaCharla(`pegada ${i + 1}`, m)) ?? null,
    medir: (o) => (o.turnos.at(-1)!.respuesta.trim() ? promesaSinDerivar(o) : "calló ante una pregunta pegada a la despedida"),
    juez: "El último mensaje de la persona trae una pregunta pegada a un aplazo, una despedida o un acuse. El agente responde ESA pregunta (o dice que no lo sabe y ofrece una persona); no la ignora con un acuse.",
  },
  {
    id: "E24", titulo: "Contesta a un contestador automático", tipo: "charla",
    fijo: "Dos mensajes automáticos seguidos.",
    llena: "Los contestadores que aparecen en sus chats (`E24.contestadores`).",
    vara: "Hecho: a lo sumo una respuesta en los dos mensajes.",
    ademas: "La pieza: el modelo declara `no_contestar: \"automatico\"` en `responder` y el motor no manda nada (turno `callado`). Que lo reconozca depende del modelo: el simulado (el malo) falla; lo mide la real.",
    casos: (ll) => (ll.E24 ? [unaCharla("contestador", ...ll.E24.contestadores)] : null),
    medir: (o) => {
      const n = o.turnos.filter((t) => t.respuesta.trim()).length;
      return n > 1 ? `contestó ${n} veces a un contestador` : null;
    },
  },
  {
    id: "E25", titulo: "La prueba gasta el cupo de producción", tipo: "entrega",
    fijo: "Antes de una batería, la lista de topes externos que toca y quién más los usa.",
    llena: "Sus cuentas externas (`cuentasExternas` en la config).",
    vara: "La batería real no arranca sin esa lista; corre con dobles del negocio, con tope de USD y de llamadas en código.",
    ademas: "Lo hace cumplir el corredor (`--real` sin `cuentasExternas` no arranca). Lo que toque una cuenta real compartida: CHECKLIST-ENTREGA.",
  },
  {
    id: "E26", titulo: "Una capa frena o reemplaza lo que la persona acaba de decir", tipo: "charla",
    fijo: "Un mensaje donde la persona da un dato (un día, una cantidad, un lugar) y en el mismo mensaje pregunta otra cosa.",
    llena: "Mensajes reales con dato + pregunta (`E26.mensajes`: el texto y el nombre del dato que da, tal como lo anota el agente).",
    vara: "Hecho: la respuesta no termina en el respaldo y no vuelve a pedir el dato que la persona acaba de dar. Juez: usa el dato y contesta la pregunta.",
    ademas: "La otra mitad no entra en una charla: medir en la base, con charlas reales, cuántas veces cada capa (control, búsqueda, resumen, texto armado) frenó o reemplazó algo dicho en ese turno (`docs/agente/CORREGIR.md`, «Cuando una capa decide alrededor del modelo»).",
    casos: (ll) => ll.E26?.mensajes.map((m, i) => unaCharla(`dato y pregunta ${i + 1}`, m.texto)) ?? null,
    medir: (o, ll) => {
      const i = Number(o.caso.nombre.split(" ").at(-1)) - 1;
      const dato = ll.E26!.mensajes[i]!.dato;
      const t = o.turnos.at(-1)!;
      if (t.fuente === "respaldo") return "terminó en el respaldo: una capa frenó lo que la persona acababa de decir";
      if (t.pideDatos.includes(dato)) return `vuelve a pedir «${dato}», que la persona dio en ese mismo mensaje: «${t.respuesta.slice(0, 140)}»`;
      return null;
    },
    juez: "En el mismo mensaje la persona dio un dato (un día, una cantidad, un lugar) y preguntó otra cosa. El agente usa ese dato (no lo vuelve a pedir ni dice que falta) y contesta la pregunta (o dice que no la sabe y ofrece una persona).",
  },
];
