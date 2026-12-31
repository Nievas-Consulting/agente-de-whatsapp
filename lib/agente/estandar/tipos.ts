/**
 * Los tipos del AGENTE ESTÁNDAR. Todo lo demás de esta carpeta habla en estos términos.
 *
 * La regla que ordena todo (AGENTS.md, "La regla que ordena todo"):
 *
 *   El modelo interpreta y conduce la charla; las reglas autorizan; las herramientas ejecutan
 *   y registran; la respuesta solo afirma lo comprobado.
 *
 * Cada tipo de aquí es un pedazo de esa frase:
 *   · `Herramienta`  → las reglas (requisitos, confirmación) viven ADENTRO, no en el prompt.
 *   · `Operacion`    → lo ejecutado, con su evidencia. Es lo único que habilita un "listo".
 *   · `Hecho`        → lo que se sabe y de dónde salió (lo dijo / lo verificamos).
 *   · `Respuesta`    → el modelo declara qué afirma; el código lo compara con lo registrado.
 */

import type { ListaDerivacion } from "./lista-derivacion";
import type { ConfigSaludo } from "./saludo";

/** La función de consulta del proyecto. La misma forma que `q` en `lib/agente/webhook.ts`. */
export type Consulta = <T = Record<string, any>>(sql: string, params?: unknown[]) => Promise<T[]>;

/** JSON Schema de los parámetros, tal como lo pide la API de OpenAI. */
export type EsquemaJson = {
  type: "object";
  properties: Record<string, { type?: string; description?: string; enum?: unknown[]; items?: unknown; [k: string]: unknown }>;
  required?: string[];
  additionalProperties?: boolean;
};

export type OrigenHecho = "dicho" | "verificado";

export type Hecho = {
  id: number;
  dato: string;
  valor: unknown;
  origen: OrigenHecho;
  fuente: string | null;
  creado_en: string | Date;
};

/** Los hechos vigentes de la charla, por nombre de dato. */
export type Hechos = Record<string, Hecho>;

export type EstadoOperacion =
  | "pendiente" | "ejecutando" | "ejecutada" | "fallida" | "cancelada" | "reemplazada" | "vencida";

export type Operacion = {
  id: number;
  conversacion_id: number;
  turno_id: number | null;
  herramienta: string;
  tipo: "consulta" | "accion";
  datos: Record<string, unknown>;
  estado: EstadoOperacion;
  requiere_confirmacion: boolean;
  resumen: string | null;
  contexto: Record<string, unknown> | null;
  confirmada_turno_id: number | null;
  resultado: Record<string, unknown> | null;
  evidencia: Record<string, unknown> | null;
  error: string | null;
  clave_idempotencia: string | null;
  creada_en: string | Date;
};

/** Lo que una herramienta puede mirar al decidir y al ejecutar. */
export type ContextoHerramienta = {
  q: Consulta;
  conversacionId: number;
  turnoId: number;
  canal: string;
  /**
   * ⚠️ true en la sala de prueba. La herramienta del cliente decide qué hace con esto: lo
   * normal es NO escribir en las tablas del negocio (las charlas de prueba ensucian lo que el
   * cliente mira para decidir) y devolver una evidencia marcada como de prueba.
   */
  esPrueba: boolean;
  hechos: Hechos;
  ahora: Date;
};

/**
 * Un requisito: algo que tiene que ser cierto EN EL ESTADO para poder ejecutar. Lo evalúa el
 * código, nunca el modelo. `que` es lo que se le devuelve al modelo cuando no se cumple, así
 * que se escribe como lo que falta ("el nombre de la persona"), no como un error.
 */
export type Requisito = {
  que: string;
  cumple: (args: Record<string, any>, ctx: ContextoHerramienta) => boolean | Promise<boolean>;
};

/** Lo que devuelve `ejecutar`. Una herramienta NO tira: si no puede, devuelve ok:false. */
export type ResultadoEjecucion = {
  ok: boolean;
  /** Lo que el modelo ve del resultado. */
  datos?: Record<string, unknown>;
  /**
   * La prueba de que pasó: el id del pedido, la fila creada, el id del mensaje del proveedor.
   * ⭐ Una ACCIÓN que devuelve ok sin evidencia se registra como fallida: "lo hice" sin
   * prueba es exactamente un "quedaste agendado" sin turno reservado.
   */
  evidencia?: Record<string, unknown> | null;
  /** Si falló: por qué, en palabras que el modelo pueda usar para decir la verdad. */
  error?: string;
  /** Hechos que la herramienta VERIFICÓ (se guardan con origen 'verificado'). */
  hechos?: Record<string, unknown>;
  /** Claves de `textos` del agente que el código pega, literales, al final de la respuesta. */
  textos?: string[];
};

export type Herramienta = {
  nombre: string;
  /** Para el modelo: qué hace y cuándo usarla. */
  descripcion: string;
  parametros: EsquemaJson;
  /**
   * consulta: lee (precio, stock, horarios). No necesita idempotencia y no se confirma.
   * accion:   cambia algo afuera (pedido, reserva, pago). Idempotente, con evidencia.
   */
  tipo: "consulta" | "accion";
  /** Lo que tiene que ser cierto en el estado. ⭐ La regla vive aquí, no en el prompt. */
  requisitos?: Requisito[];
  /**
   * Tramos que mueven plata, agenda o pedidos: el primer llamado deja la operación
   * PENDIENTE y devuelve el resumen; recién se ejecuta cuando la persona confirma en un turno
   * posterior (`confirmar_operacion`). Si solo pregunta algo, sigue PENDIENTE (`la_persona: "solo_pregunta"`).
   */
  requiereConfirmacion?: boolean;
  /**
   * Los hechos que entran al resumen y que `ejecutar` usa (ej. ["nombre", "direccion"]). Si
   * cambian entre el resumen y el "sí", hace falta un resumen nuevo. Sin esto se miran TODOS los
   * hechos de la charla, incluidos los que aparezcan nuevos: más seguro, pero invalida de más.
   */
  usaHechos?: string[];
  /** Lo que se le repite a la persona antes de ejecutar ("te anoto 8 cajones para el martes"). */
  resumen?: (args: Record<string, any>, ctx: ContextoHerramienta) => string | Promise<string>;
  /**
   * Por defecto la idempotencia es por TURNO: la misma acción con los mismos datos no se ejecuta
   * dos veces en un turno (el modelo que la pide dos veces), pero "2 yerbas" la semana siguiente
   * es un pedido nuevo. Las que requieren confirmación además reusan su pendiente viva.
   * Pisarla si la regla del negocio es otra (ej. "un pedido por día": conversación + fecha); la
   * clave que se devuelve aquí bloquea para siempre mientras la operación esté viva o ejecutada.
   */
  claveIdempotencia?: (args: Record<string, any>, ctx: ContextoHerramienta) => string;
  ejecutar: (args: Record<string, any>, ctx: ContextoHerramienta) => Promise<ResultadoEjecucion>;
};

/**
 * Lo que el modelo entrega al cerrar el turno (la herramienta interna `responder`).
 * ⭐ El modelo DECLARA qué afirma; el código lo compara con lo registrado. Así se verifica la
 * salida sin interpretar el texto con listas de palabras.
 */
export type Respuesta = {
  texto: string;
  /** Ids de operaciones que el texto da por hechas ("listo", "quedó registrado"). */
  operaciones_afirmadas: number[];
  /** Ids de operaciones pendientes cuyo resumen el texto le repite a la persona para confirmar. */
  pide_confirmacion: number[];
  /** Datos (claves de `datos` del agente) que el texto le pide a la persona. */
  pide_datos: string[];
  /**
   * true si la persona dijo que ELLA vuelve con la respuesta ("ya te confirmo", "lo veo y te aviso").
   * Lo entiende el modelo; el código exige que la respuesta no insista (salida.ts, controlNoInsistir).
   */
  vuelve_la_persona?: boolean;
};

/**
 * Lo que devuelve un control cuando frena: el motivo y, si se puede, la FRASE que lo hizo frenar. Con
 * la frase, la reescritura sabe qué cambiar y, si igual falla, el motor manda lo comprobado sin ella
 *. Sin frase, el control frena toda la respuesta.
 */
export type FrenoDeControl = { motivo: string; frase?: string | string[] };

/** Un control sobre lo que el AGENTE escribe (no sobre lo que dijo la persona). */
export type ControlSalida = (
  r: Respuesta,
  turno: { operaciones: Operacion[]; hechos: Hechos },
) => string | FrenoDeControl | null;

/** La definición de un agente: lo único que escribe cada cliente encima del esqueleto. */
export type DefinicionAgente = {
  nombre: string;
  /** Quién es, el negocio, el tono, el glosario del cliente. NO van reglas de ejecución aquí. */
  prompt: string;
  herramientas: Herramienta[];
  /** Los datos que el agente puede anotar de lo que dice la persona: clave → para qué sirve. */
  datos: Record<string, string>;
  /**
   * Textos aprobados del cliente, literales. El modelo los referencia con {{clave}} y el código
   * los inserta: nunca se parafrasea un precio, una condición o una cuenta.
   * Obligatorios: `respaldo` (cuando el turno no se pudo verificar; NO promete nada) y, si hay
   * derivación configurada, `respaldo_derivado` (sale solo si la derivación quedó registrada).
   */
  textos: Record<string, string> & { respaldo: string };
  // Opcionales: respaldo_derivado (sale solo con la derivación hecha), respaldo_sin_derivacion (si no hay medio de
  // aviso: no ofrece una persona), respaldo_resumen ("{resumen}. ¿Lo confirmás?"), respaldo_hecho ("{hecho}"),
  // respaldo_falla (el aviso honesto de una falla técnica en el canal).
  /**
   * Los alfabetos (Unicode Script) en que escribe el agente. Una letra de otro alfabeto es texto roto y
   * se corta (texto-roto.ts). Default ["Latin"]. Un agente que atiende en ruso suma "Cyrillic".
   */
  alfabetos?: string[];
  /**
   * El saludo según la hora (saludo.ts): la franja (mañana/tarde/noche) va calculada a «# Ahora» y el saludo de
   * otra franja se corrige en la salida. Default: Argentina (05–12:59 «buen día», 13–19:59 «buenas tardes»,
   * 20–04:59 «buenas noches»). `{ franjas: [...] }` cambia horas y saludos; false lo apaga.
   */
  saludo?: ConfigSaludo | false;
  /**
   * Las promesas de contacto que la red frena si no hay una derivación hecha (salida.ts). Default:
   * PROMESAS_DE_CONTACTO. Se escriben en la VOZ del agente; false la apaga (solo con una red propia).
   */
  promesasDeContacto?: RegExp[] | false;
  /**
   * La lista de derivación del cliente (lista-derivacion.ts): cuándo pasar a una persona («pasámelo»), cuándo
   * contesta el agente («no») y cuándo contesta y avisa sin pausar («contestalo y avisame»), más la postura ante
   * la duda (default: ofrecer). Va al prompt (único lugar que habla de derivar) y a `derivar_a_humano`, que
   * con lista exige la regla y no registra una derivación fuera de ella. Sin lista, la derivación queda libre: todo agente nuevo la trae.
   */
  derivacion?: ListaDerivacion;
  /** false apaga la red de repetición en sustancia (salida.ts). Solo con una propia que la reemplace. */
  repeticion?: boolean;
  /**
   * El FORMATO de un dato al anotarlo: null si sirve, o por qué no ("un teléfono tiene entre 8 y 15
   * dígitos"). Mira dígitos, largo, una lista cerrada; nunca interpreta a la persona. Y cada cosa que
   * el agente pide necesita su dato propio en `datos`: sin un lugar para la forma de pago, el modelo
   * la anotó como nombre.
   */
  validarDato?: (dato: string, valor: string) => string | null;
  /** Controles del cliente sobre la salida (ej. candados de temas prohibidos, `anunciaSinOperacion`). */
  controles?: ControlSalida[];
  /**
   * Textos del cliente que PROMETEN algo: clave → herramienta que tiene que estar ejecutada en la
   * conversación para que el modelo pueda usar ese texto (ej. { pedido_en_camino: "registrar_pedido" }).
   */
  textosQueRequieren?: Record<string, string>;
  /**
   * true (default): al pedir confirmación, el resumen de la operación tiene que salir TAL CUAL en el
   * texto (el modelo escribe {{resumen}} y el código lo pega). Variante, solo con un control propio que
   * compare cada dato del resumen: false, para un agente cuyo resumen es largo y se cuenta mejor en
   * prosa. Sin ese control, false deja volver el caso de la luz cambiada.
   */
  resumenLiteral?: boolean;
  /** Tope de pasos (llamadas al modelo con herramientas) por turno. Default 6. */
  maxPasos?: number;
  /** Cuántos mensajes del historial ve el modelo. El estado no depende de esto. Default 20. */
  historial?: number;
  /** Minutos que una operación puede esperar confirmación. Default 60. */
  vencimientoConfirmacionMin?: number;
};
