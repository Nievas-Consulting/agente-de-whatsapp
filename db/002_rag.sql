-- ---------------------------------------------------------------------------
-- Base de conocimiento (RAG) para que el agente conteste con documentación del cliente.
-- Idempotente.
--
-- ⚠️ DECIDIR ANTES DE INGERIR: la dimensión del vector.
-- 1536 = text-embedding-3-small (el default sensato: barato y suficiente).
-- Si se elige `text-embedding-3-large` (3072) hay que recrear la columna y reindexar todo:
-- la dimensión de un `vector` no se cambia en caliente. Cambiarla después de haber
-- ingerido significa volver a pagar la ingesta entera.
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- documentos: un archivo de la fuente del cliente (Drive, S3, subida manual).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documentos (
    id            serial PRIMARY KEY,
    -- id del archivo en la fuente. UNIQUE para que re-ingerir actualice en vez de duplicar.
    fuente_id     text        NOT NULL UNIQUE,
    nombre        text        NOT NULL,
    mime          text        NOT NULL DEFAULT '',
    -- checksum del contenido: si no cambió, no se vuelve a embeddear. La ingesta cuesta
    -- plata de API, y sin esto cada corrida de la rutina la paga de nuevo entera.
    hash          text        NOT NULL DEFAULT '',
    modificado_en timestamptz,

    -- ⭐ EL FILTRO DE PRIVACIDAD, y por qué el default es FALSE.
    --
    -- Lo que alguien sube a una carpeta compartida NO es automáticamente publicable a los
    -- clientes finales. En el primer proyecto que usó esto, a la misma carpeta entraban
    -- tanto material pensado para compartir como documentación interna y sensible. Si el
    -- default fuera `true`, el primer documento privado que subieran salía citado por
    -- WhatsApp a un tercero, y nadie se enteraba hasta que fuera tarde.
    --
    -- Con `false` por defecto, el peor caso es que el agente no encuentre algo y lo diga.
    -- Con `true`, el peor caso es una filtración. La asimetría decide el default.
    publico       boolean     NOT NULL DEFAULT false,

    ingerido_en   timestamptz,
    error         text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- fragmentos: los trozos con su embedding. Es lo que busca el agente.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fragmentos (
    id           bigserial PRIMARY KEY,
    documento_id int          NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
    orden        int          NOT NULL,
    texto        text         NOT NULL,
    tokens       int,
    embedding    vector(1536),
    created_at   timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (documento_id, orden)
);

-- ⭐ HNSW y NO ivfflat, a propósito.
--
-- `ivfflat` se "entrena" en el momento de crearse: agrupa los vectores existentes en
-- centroides. Como esta migración corre ANTES de que exista un solo documento, un índice
-- ivfflat quedaría construido sobre una tabla vacía, sin centroides útiles, y podría
-- devolver MENOS filas de las que corresponden: un fallo silencioso, del peor tipo: la
-- búsqueda anda, solo que a veces no encuentra lo que sí está.
--
-- HNSW no tiene ese problema y da mejor recall. Cuesta más al insertar, y eso es
-- irrelevante para el volumen de documentación de un cliente chico.
CREATE INDEX IF NOT EXISTS fragmentos_embedding_idx
    ON fragmentos USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS fragmentos_doc_idx ON fragmentos(documento_id);

-- ---------------------------------------------------------------------------
-- Búsqueda semántica.
--
-- El filtro `d.publico` está DENTRO de la función y no en quien la llama. Es deliberado:
-- si el filtro viviera en el código que consulta, alcanzaría con que una sola ruta se
-- olvidara de ponerlo para filtrar documentación interna. Aquí no hay forma de pedir los
-- privados sin reescribir la función, que es un cambio visible en una revisión.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION buscar_conocimiento(
    consulta vector(1536),
    limite   int DEFAULT 5,
    minimo   float DEFAULT 0.0
)
RETURNS TABLE (
    fragmento_id bigint,
    documento    text,
    texto        text,
    similitud    float
)
LANGUAGE sql STABLE AS $$
    SELECT f.id,
           d.nombre,
           f.texto,
           1 - (f.embedding <=> consulta) AS similitud
      FROM fragmentos f
      JOIN documentos d ON d.id = f.documento_id
     WHERE d.publico
       AND f.embedding IS NOT NULL
       AND 1 - (f.embedding <=> consulta) >= minimo
     ORDER BY f.embedding <=> consulta
     LIMIT limite;
$$;
