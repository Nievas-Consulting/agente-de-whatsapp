-- ---------------------------------------------------------------------------
-- El estado del AGENTE ESTÁNDAR (la arquitectura estándar de un agente
-- conversacional). Idempotente: se puede correr dos veces.
--
-- Ids `serial` (int4) como en 003: el driver `pg` devuelve los bigint como texto.
-- Va junto con `lib/agente/estandar/`. Todas las tablas llevan el prefijo `ag_` para no
-- chocar con `mensajes` de 001_base.sql ni con `agente_entradas` de 003_webhook.sql: un
-- cliente puede tener las dos formas conviviendo mientras migra.
--
-- ⭐ POR QUÉ EL ESTADO VA EN LA BASE Y NO EN EL HISTORIAL DEL CHAT:
-- el modelo no puede ser la única memoria de un hecho crítico. Con los datos ya dichos por la
-- persona en la mano, una charla puede quedarse turnos re-preguntando sin
-- consultar nunca. Lo que se sabe, de dónde salió y lo que se ejecutó se guarda aquí, y el
-- motor se lo muestra al modelo en cada turno.
-- ---------------------------------------------------------------------------

-- Una charla con una persona por un canal. `contacto_ref` es lo que identifica a la
-- persona en ese canal (teléfono normalizado, id de suscriptor, id de sesión de la sala).
CREATE TABLE IF NOT EXISTS ag_conversaciones (
    id             serial PRIMARY KEY,
    canal          text        NOT NULL,                  -- whatsapp | instagram | web | sala
    contacto_ref   text        NOT NULL,
    -- activa | perdida | cerrada | humano. `perdida` y `humano` frenan los envíos
    -- programados: si no, se le escribe a gente que el equipo ya había movido.
    estado         text        NOT NULL DEFAULT 'activa',
    es_prueba      boolean     NOT NULL DEFAULT false,
    -- Candado del turno: dos turnos de la misma charla no corren a la vez (ver motor.ts).
    -- Con dueño: el que lo suelta tiene que ser el que lo tomó.
    ocupada_hasta  timestamptz,
    ocupada_por    text,
    creada_en      timestamptz NOT NULL DEFAULT now(),
    actualizada_en timestamptz NOT NULL DEFAULT now(),
    UNIQUE (canal, contacto_ref)
);

-- Cada turno del agente: lo que entró, lo que salió y el detrás de escena (herramientas,
-- verificación, consumo). Es lo que muestra la sala con ?detalle=1.
CREATE TABLE IF NOT EXISTS ag_turnos (
    id              serial PRIMARY KEY,
    conversacion_id integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    entrada         text        NOT NULL DEFAULT '',
    respuesta       text,
    fuente          text,                                  -- modelo | reescrita | respaldo
    detalle         jsonb       NOT NULL DEFAULT '{}'::jsonb,
    tokens_entrada  integer     NOT NULL DEFAULT 0,
    tokens_salida   integer     NOT NULL DEFAULT 0,
    costo_usd       numeric(12,6),
    creado_en       timestamptz NOT NULL DEFAULT now(),
    terminado_en    timestamptz
);
CREATE INDEX IF NOT EXISTS ag_turnos_conv_idx ON ag_turnos(conversacion_id, id);

CREATE TABLE IF NOT EXISTS ag_mensajes (
    id              serial PRIMARY KEY,
    conversacion_id integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    turno_id        integer     REFERENCES ag_turnos(id) ON DELETE SET NULL,
    direccion       text        NOT NULL CHECK (direccion IN ('entrante', 'saliente')),
    texto           text        NOT NULL,
    -- Para lo saliente: qué operaciones afirmó, si salió del respaldo, si fue un envío
    -- programado. Para lo entrante: los adjuntos que trajo.
    meta            jsonb       NOT NULL DEFAULT '{}'::jsonb,
    creado_en       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ag_mensajes_conv_idx ON ag_mensajes(conversacion_id, id);

-- Lo que se sabe. ⭐ Tres cosas que no son lo mismo: lo DIJO la persona, lo
-- VERIFICAMOS con una herramienta, lo EJECUTAMOS (eso va en ag_operaciones). "Dijo que
-- pagó" ≠ "pago acreditado".
-- Una corrección NO pisa: la fila vieja queda con vigente=false y la nueva apunta a ella.
CREATE TABLE IF NOT EXISTS ag_hechos (
    id              serial PRIMARY KEY,
    conversacion_id integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    turno_id        integer     REFERENCES ag_turnos(id) ON DELETE SET NULL,
    dato            text        NOT NULL,
    valor           jsonb       NOT NULL,
    origen          text        NOT NULL CHECK (origen IN ('dicho', 'verificado')),
    fuente          text,                                  -- qué herramienta lo verificó
    vigente         boolean     NOT NULL DEFAULT true,
    reemplaza_a     integer     REFERENCES ag_hechos(id),
    creado_en       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ag_hechos_conv_idx ON ag_hechos(conversacion_id, dato) WHERE vigente;

-- Lo que se ejecutó (o se intentó, o espera confirmación). Es la única fuente de verdad
-- para que la respuesta pueda decir "listo": sin fila `ejecutada`, no hay "listo".
CREATE TABLE IF NOT EXISTS ag_operaciones (
    id                   serial PRIMARY KEY,
    conversacion_id      integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    turno_id             integer     REFERENCES ag_turnos(id) ON DELETE SET NULL,
    herramienta          text        NOT NULL,
    tipo                 text        NOT NULL CHECK (tipo IN ('consulta', 'accion')),
    datos                jsonb       NOT NULL DEFAULT '{}'::jsonb,
    -- pendiente → ejecutando → ejecutada | fallida
    -- pendiente → cancelada | reemplazada | vencida
    estado               text        NOT NULL,
    requiere_confirmacion boolean    NOT NULL DEFAULT false,
    resumen              text,                             -- lo que se le repite a la persona
    -- Los hechos con los que se armó el resumen. Si cambian antes del "sí", el resumen ya no es
    -- lo que se va a ejecutar y hay que armar uno nuevo.
    contexto             jsonb,
    confirmada_turno_id  integer     REFERENCES ag_turnos(id) ON DELETE SET NULL,
    resultado            jsonb,
    evidencia            jsonb,                            -- el id del pedido, la fila creada
    error                text,
    clave_idempotencia   text,
    creada_en            timestamptz NOT NULL DEFAULT now(),
    ejecutada_en         timestamptz
);
CREATE INDEX IF NOT EXISTS ag_operaciones_conv_idx ON ag_operaciones(conversacion_id, id);
-- ⭐ La misma acción con los mismos datos no se registra dos veces mientras esté viva.
-- Las canceladas o fallidas no cuentan: se puede volver a intentar.
CREATE UNIQUE INDEX IF NOT EXISTS ag_operaciones_idem_idx ON ag_operaciones(clave_idempotencia)
    WHERE clave_idempotencia IS NOT NULL AND estado IN ('pendiente', 'ejecutando', 'ejecutada');

-- La entrada del canal: cada mensaje que llega, una fila. Sirve para tres cosas:
--   · descartar duplicados por id de evento (ManyChat y n8n REINTENTAN);
--   · juntar los mensajes seguidos de una persona en un solo turno (debounce en Postgres);
--   · no perder un mensaje si el proceso se reinicia durante la espera.
CREATE TABLE IF NOT EXISTS ag_entradas (
    id              serial PRIMARY KEY,
    id_evento       text        NOT NULL UNIQUE,
    conversacion_id integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    texto           text        NOT NULL DEFAULT '',
    adjuntos        jsonb       NOT NULL DEFAULT '[]'::jsonb,
    recibida_en     timestamptz NOT NULL DEFAULT now(),
    tomada_en       timestamptz,
    turno_id        integer     REFERENCES ag_turnos(id) ON DELETE SET NULL,
    -- Cuántas veces se intentó darle turno. Un turno que falla siempre igual no se reintenta
    -- sin fin (cada intento paga el modelo y puede repetir acciones): al tope queda con `error`.
    intentos        integer     NOT NULL DEFAULT 0,
    error           text
);
CREATE INDEX IF NOT EXISTS ag_entradas_pend_idx ON ag_entradas(conversacion_id, id) WHERE tomada_en IS NULL;

-- Envíos programados (aperturas, seguimientos, recordatorios). Las cuatro reglas
-- (sin ellas, la misma plantilla sale dos veces a la misma persona):
--   1. se RESERVA antes de mandar (estado enviando + reservado_hasta, update atómico);
--   2. idempotencia en el último paso (clave única + ventana por tipo);
--   3. se relee el estado justo antes de mandar;
--   4. se prueba con volumen y corridas superpuestas (tests/estandar-envios.mts).
CREATE TABLE IF NOT EXISTS ag_envios (
    id                 serial PRIMARY KEY,
    conversacion_id    integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    tipo               text        NOT NULL,               -- apertura | seguimiento_1 | recordatorio…
    texto              text,
    datos              jsonb       NOT NULL DEFAULT '{}'::jsonb,
    programado_para    timestamptz NOT NULL,
    -- programado → enviando → enviado | fallido ; programado|enviando → omitido | cancelado
    estado             text        NOT NULL DEFAULT 'programado',
    reservado_hasta    timestamptz,
    corrida            text,
    intentos           integer     NOT NULL DEFAULT 0,
    motivo             text,
    evidencia          jsonb,
    clave_idempotencia text        NOT NULL UNIQUE,
    creado_en          timestamptz NOT NULL DEFAULT now(),
    enviado_en         timestamptz
);
CREATE INDEX IF NOT EXISTS ag_envios_cola_idx ON ag_envios(programado_para)
    WHERE estado IN ('programado', 'enviando');
