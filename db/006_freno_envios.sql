-- ---------------------------------------------------------------------------
-- El FRENO FINAL DE ENVÍOS. Va después de 005 y es idempotente. No depende de
-- ninguna otra tabla del molde: sirve igual para un agente en n8n que para el servicio propio.
--
-- Por qué: un agente con un error en el reloj puede mandarle a una persona real el mismo mensaje una vez por
-- minuto, sin fin. Este freno lo corta en la única puerta de salida, venga de donde venga el error: códigos
-- únicos, nombres conocidos, los entrantes en la misma tabla e incierto = salió. Cómo se usa: db/FRENO-ENVIOS.md.
--
-- La ÚNICA puerta de salida al canal hace, por cada POST:
--   0. select ag_freno_habilitado(ARRAY[id_manychat, telefono])   -- NULL = sí; si no, apagado o modo prueba
--   1. select * from ag_freno_pedir(persona, tipo, plantilla, texto, nombres)
--        envio_id no nulo → puede salir (ya quedó reservado como 'pendiente')
--        envio_id nulo    → NO sale; `motivo` dice por qué; `avisar` = mandar la alerta
--   2. el POST al canal
--   3. select ag_freno_cerrar(envio_id, http_status)   -- 2xx enviado · 4xx fallo · otro/null incierto
-- Y la entrada del canal, por cada mensaje de la persona: select ag_freno_entrante(persona).
-- Falla cerrado: si el paso 1 no contesta (error, timeout), NO se manda.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ag_freno_envios (
    id          bigserial PRIMARY KEY,
    persona     text NOT NULL,                     -- subscriber_id / teléfono: la misma clave en entrantes y salientes
    direccion   text NOT NULL DEFAULT 'saliente',  -- 'saliente' | 'entrante' (sin los entrantes el freno no sabe si la persona escribió)
    tipo        text NOT NULL DEFAULT 'respuesta', -- 'respuesta' | 'programado' | 'plantilla' | 'interno' (aviso al humano del negocio)
    plantilla   text NOT NULL DEFAULT '',
    texto_norm  text NOT NULL DEFAULT '',
    -- pendiente (reservado, antes del POST) · enviado (2xx) · fallo (4xx: el canal dijo que no salió)
    -- · incierto (timeout/5xx/sin respuesta: PUDO salir, cuenta como enviado y no se reintenta) · bloqueado
    estado      text NOT NULL DEFAULT 'pendiente',
    motivo      text,
    http_status int,
    avisado     boolean NOT NULL DEFAULT false,
    creado_en   timestamptz NOT NULL DEFAULT now(),
    cerrado_en  timestamptz
);
CREATE INDEX IF NOT EXISTS ag_envios_persona_en ON ag_freno_envios (persona, creado_en DESC);

-- Los topes. Los valores de aquí son el punto de partida: SE CALIBRAN con los datos reales del
-- cliente (consulta de calibración en FRENO-ENVIOS.md) y se anota la decisión en log/decisiones.md.
CREATE TABLE IF NOT EXISTS ag_freno_config (clave text PRIMARY KEY, valor int NOT NULL);
INSERT INTO ag_freno_config (clave, valor) VALUES
    ('largo_cortesia', 30),        -- «De nada», «Perfecto»: pueden repetirse si la persona escribió después
    ('horas_mismo_texto', 24),
    ('seguidos', 4),               -- el N-ésimo seguido sin que la persona escriba (en `horas_seguidos`) no sale
    ('horas_seguidos', 72),
    ('seguidos_total', 8),         -- el N-ésimo seguido sin que escriba, en 30 días (un barrido lento, uno por día)
    ('por_hora', 30),              -- por persona
    ('por_hora_interno', 20),      -- al humano del negocio (nunca le escribe al asistente: no aplica «seguidos»)
    ('alertas_por_hora', 10)       -- en total: un bucle en muchas charlas no inunda el mail
ON CONFLICT (clave) DO NOTHING;

-- Los tres controles del dueño. Se cambian sin desplegar de nuevo, desde /api/agente/control.
--   envios_encendidos: el interruptor general. 0 = no sale NADA (respuestas, seguimientos, avisos).
--   modo_prueba: 1 = el agente solo le contesta a los contactos de `ag_freno_contactos_prueba`. Nace en 1:
--     hasta que el dueño diga «ábrelo a todos», nadie de afuera recibe un mensaje del agente.
--   tope_dia_total: cuántos envíos a clientes en 24 h, sumando todas las charlas. Al llegar, frena y avisa.
--     El punto de partida es 200; se calibra con la primera semana real (cerca del doble del día más cargado).
INSERT INTO ag_freno_config (clave, valor) VALUES
    ('envios_encendidos', 1),
    ('modo_prueba', 1),
    ('tope_dia_total', 200)
ON CONFLICT (clave) DO NOTHING;

-- Los contactos de prueba: teléfono (con o sin +, espacios o guiones) o el id de contacto de ManyChat.
CREATE TABLE IF NOT EXISTS ag_freno_contactos_prueba (
    contacto  text PRIMARY KEY,
    nota      text,
    creado_en timestamptz NOT NULL DEFAULT now()
);

-- ¿Puede salir algo hacia esta persona? NULL = sí; si no, el motivo: 'freno_apagado' o 'freno_modo_prueba'.
-- p_claves: todo lo que identifica a la persona (el id de ManyChat, su teléfono). Basta con que una coincida.
CREATE OR REPLACE FUNCTION ag_freno_habilitado(p_claves text[])
RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_encendidos int; v_prueba int;
BEGIN
    SELECT valor INTO v_encendidos FROM ag_freno_config WHERE clave = 'envios_encendidos';
    IF coalesce(v_encendidos, 1) = 0 THEN RETURN 'freno_apagado'; END IF;
    SELECT valor INTO v_prueba FROM ag_freno_config WHERE clave = 'modo_prueba';
    IF coalesce(v_prueba, 1) = 0 THEN RETURN NULL; END IF;
    IF EXISTS (SELECT 1 FROM ag_freno_contactos_prueba p, unnest(coalesce(p_claves, '{}')) k
                WHERE k IS NOT NULL AND k <> ''
                  AND (lower(p.contacto) = lower(k)
                       OR (length(regexp_replace(k, '\D', '', 'g')) >= 6
                           AND regexp_replace(p.contacto, '\D', '', 'g') = regexp_replace(k, '\D', '', 'g')))) THEN
        RETURN NULL;
    END IF;
    RETURN 'freno_modo_prueba';
END $f$;

-- El texto como se compara: sin los nombres conocidos de la persona, sin el saludo «Hola X,»,
-- sin códigos únicos (ABC-QWERT, cupones), sin mayúsculas, tildes, emojis, signos ni espacios.
-- ⚠️ No se saca «la primera palabra con coma» a ciegas: «Vacío, sí hay» ≠ «Entraña, sí hay».
CREATE OR REPLACE FUNCTION ag_freno_normalizar(p_texto text, p_nombres text[] DEFAULT '{}', p_sacar_codigos boolean DEFAULT true)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE
    t text := coalesce(p_texto, '');
    n text;
    p text;
BEGIN
    IF p_sacar_codigos THEN   -- códigos únicos, antes de bajar a minúsculas (forma ABC-123; otro formato del cliente: sumarlo acá)
        t := regexp_replace(t, '\m[A-Z]{2,}-[A-Z0-9]{3,}\M', ' ', 'g');
    END IF;
    t := lower(translate(t, 'ÁÉÍÓÚÜÀÈÌÒÙÂÊÎÔÛÄËÏÖáéíóúüàèìòùâêîôûäëïö', 'AEIOUUAEIOUAEIOUAEIOaeiouuaeiouaeiouaeio'));
    FOREACH n IN ARRAY coalesce(p_nombres, '{}') LOOP
        FOREACH p IN ARRAY regexp_split_to_array(lower(translate(coalesce(n, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')), '[^a-zñ'']+') LOOP
            IF length(p) >= 2 AND p NOT IN ('de','la','las','los','del','da','do','dos','di','du','le','van','der','den','von','y','e') THEN
                t := regexp_replace(t, '\m' || p || '\M', ' ', 'g');
            END IF;
        END LOOP;
    END LOOP;
    t := regexp_replace(t, '^[^a-z0-9ñ]+', '');
    -- «Hola Juan, …»: el saludo con un nombre que no conocemos
    t := regexp_replace(t, '^(hola|hi|hello|hey|buenas|buen dia|buenos dias|buenas tardes|buenas noches)\M\s*([a-zñ'']{2,20}\s*[,!])?', '');
    RETURN regexp_replace(t, '[^a-z0-9ñ]+', '', 'g');
END $f$;

CREATE OR REPLACE FUNCTION ag_freno_entrante(p_persona text, p_ahora timestamptz DEFAULT now())
RETURNS void LANGUAGE sql AS $f$
    INSERT INTO ag_freno_envios (persona, direccion, tipo, estado, creado_en) VALUES (p_persona, 'entrante', 'entrante', 'recibido', p_ahora);
$f$;

-- p_texto va crudo (la función lo normaliza); p_ahora existe para las pruebas de reproducción.
CREATE OR REPLACE FUNCTION ag_freno_pedir(p_persona text, p_tipo text, p_plantilla text, p_texto text,
    p_nombres text[] DEFAULT '{}', p_ahora timestamptz DEFAULT now())
RETURNS TABLE (envio_id bigint, motivo text, avisar boolean) LANGUAGE plpgsql AS $f$
DECLARE
    c jsonb; v_norm text; v_lead timestamptz; v_prev record; v_motivo text; v_id bigint; v_avisar boolean;
    vivos text[] := ARRAY['pendiente', 'enviado', 'incierto'];   -- lo que salió o PUDO salir
BEGIN
    -- dos disparos a la vez sobre la misma persona se ordenan aquí: el segundo ve la reserva del primero
    PERFORM pg_advisory_xact_lock(hashtext('ag_freno:' || p_persona));
    SELECT jsonb_object_agg(clave, valor) INTO c FROM ag_freno_config;
    -- al humano del negocio el código (LEAD-123) ES lo que distingue un aviso de otro: no se saca
    -- el tope del día es del negocio entero: dos personas distintas a la vez también se ordenan
    PERFORM pg_advisory_xact_lock(hashtext('ag_freno:total'));
    v_norm := ag_freno_normalizar(p_texto, p_nombres, p_tipo <> 'interno');
    SELECT coalesce(max(e.creado_en), 'epoch') INTO v_lead FROM ag_freno_envios e
     WHERE e.persona = p_persona AND e.direccion = 'entrante' AND e.creado_en <= p_ahora;

    -- 0. el interruptor general y el tope del día (los avisos al equipo, 'interno', no cuentan para el tope:
    --    si el tope frena, el equipo igual se entera de lo que pasa)
    IF coalesce((c->>'envios_encendidos')::int, 1) = 0 THEN
        v_motivo := 'freno_apagado';
    ELSIF p_tipo <> 'interno' AND (SELECT count(*) FROM ag_freno_envios e WHERE e.direccion = 'saliente' AND e.tipo <> 'interno'
         AND e.estado = ANY (vivos) AND e.creado_en > p_ahora - interval '24 hours' AND e.creado_en <= p_ahora)
         >= coalesce((c->>'tope_dia_total')::int, 200) THEN
        v_motivo := 'freno_tope_dia_total';
    END IF;
    -- 1. una plantilla, una vez por persona PARA SIEMPRE (un 4xx no salió: admite un reintento)
    IF v_motivo IS NULL AND p_tipo = 'plantilla' AND coalesce(p_plantilla, '') <> '' THEN
        IF EXISTS (SELECT 1 FROM ag_freno_envios e WHERE e.persona = p_persona AND e.direccion = 'saliente'
                     AND e.plantilla = p_plantilla AND e.estado = ANY (vivos)) THEN
            v_motivo := 'freno_plantilla_repetida';
        END IF;
    END IF;
    -- 2. el mismo texto en la ventana; si quedó la duda (pendiente/incierto) no se reintenta a ciegas (7 días)
    IF v_motivo IS NULL AND v_norm <> '' THEN
        SELECT e.creado_en, e.estado INTO v_prev FROM ag_freno_envios e
         WHERE e.persona = p_persona AND e.direccion = 'saliente' AND e.texto_norm = v_norm AND e.estado = ANY (vivos)
           AND e.creado_en > p_ahora - CASE WHEN e.estado = 'enviado' THEN make_interval(hours => (c->>'horas_mismo_texto')::int)
                                            ELSE interval '7 days' END
           AND e.creado_en <= p_ahora
         ORDER BY e.creado_en DESC LIMIT 1;
        IF FOUND AND NOT (v_prev.estado = 'enviado' AND v_lead > v_prev.creado_en AND length(v_norm) <= (c->>'largo_cortesia')::int) THEN
            -- ⚠️ Agregar aquí las excepciones que muestre la regresión con charlas reales del cliente
            -- (por ejemplo: el recordatorio de horarios si la persona pidió otros, o una respuesta larga a quien pide lo mismo).
            v_motivo := CASE WHEN v_prev.estado = 'enviado' THEN 'freno_texto_repetido' ELSE 'freno_envio_incierto' END;
        END IF;
    END IF;
    -- 2b. el bucle lento: el mismo texto sin que la persona haya escrito desde el anterior no sale (30 días), aunque el
    -- barrido dispare una vez por día. Lo que separa un bucle de una charla es si la persona escribió en el medio.
    IF v_motivo IS NULL AND v_norm <> '' AND EXISTS (SELECT 1 FROM ag_freno_envios e WHERE e.persona = p_persona
         AND e.direccion = 'saliente' AND e.texto_norm = v_norm AND e.estado = ANY (vivos) AND e.creado_en > v_lead
         AND e.creado_en > p_ahora - interval '30 days' AND e.creado_en <= p_ahora) THEN
        v_motivo := 'freno_texto_repetido';
    END IF;
    -- un 4xx admite UN reintento: el tercer intento del mismo envío en 24 h no sale
    IF v_motivo IS NULL AND (SELECT count(*) FROM ag_freno_envios e WHERE e.persona = p_persona AND e.direccion = 'saliente'
         AND e.estado = 'fallo' AND e.creado_en > p_ahora - interval '24 hours' AND e.creado_en <= p_ahora
         AND (e.texto_norm = v_norm OR (coalesce(p_plantilla, '') <> '' AND e.plantilla = p_plantilla))) >= 2 THEN
        v_motivo := 'freno_reintentos_agotados';
    END IF;
    -- 3. topes: seguidos sin que la persona escriba y por hora (el interno solo por hora: el humano no le escribe al asistente)
    IF v_motivo IS NULL AND p_tipo <> 'interno' AND (SELECT count(*) FROM ag_freno_envios e WHERE e.persona = p_persona
         AND e.direccion = 'saliente' AND e.tipo <> 'interno' AND e.estado = ANY (vivos) AND e.creado_en > v_lead
         AND e.creado_en > p_ahora - make_interval(hours => (c->>'horas_seguidos')::int) AND e.creado_en <= p_ahora)
         >= (c->>'seguidos')::int - 1 THEN
        v_motivo := 'freno_seguidos_sin_respuesta';
    END IF;
    IF v_motivo IS NULL AND p_tipo <> 'interno' AND (SELECT count(*) FROM ag_freno_envios e WHERE e.persona = p_persona
         AND e.direccion = 'saliente' AND e.tipo <> 'interno' AND e.estado = ANY (vivos) AND e.creado_en > v_lead
         AND e.creado_en > p_ahora - interval '30 days' AND e.creado_en <= p_ahora) >= (c->>'seguidos_total')::int - 1 THEN
        v_motivo := 'freno_seguidos_sin_respuesta';
    END IF;
    IF v_motivo IS NULL AND (SELECT count(*) FROM ag_freno_envios e WHERE e.persona = p_persona AND e.direccion = 'saliente'
         AND (e.tipo = 'interno') = (p_tipo = 'interno') AND e.estado = ANY (vivos)
         AND e.creado_en > p_ahora - interval '1 hour' AND e.creado_en <= p_ahora)
         >= (c->>CASE WHEN p_tipo = 'interno' THEN 'por_hora_interno' ELSE 'por_hora' END)::int THEN
        v_motivo := 'freno_tope_por_hora';
    END IF;

    IF v_motivo IS NULL THEN
        INSERT INTO ag_freno_envios (persona, tipo, plantilla, texto_norm, estado, creado_en)
        VALUES (p_persona, p_tipo, coalesce(p_plantilla, ''), v_norm, 'pendiente', p_ahora) RETURNING id INTO v_id;
        RETURN QUERY SELECT v_id, NULL::text, false;
    ELSE
        -- apagado a propósito: no se avisa. El tope del día: UNA alerta cada 24 h para todo el negocio.
        -- El resto: una alerta por persona cada 24 h y `alertas_por_hora` en total.
        IF v_motivo = 'freno_apagado' THEN
            v_avisar := false;
        ELSIF v_motivo = 'freno_tope_dia_total' THEN
            v_avisar := NOT EXISTS (SELECT 1 FROM ag_freno_envios e WHERE e.estado = 'bloqueado' AND e.avisado
                                      AND e.motivo = 'freno_tope_dia_total' AND e.creado_en > p_ahora - interval '24 hours');
        ELSE
        v_avisar := NOT EXISTS (SELECT 1 FROM ag_freno_envios e WHERE e.persona = p_persona AND e.estado = 'bloqueado' AND e.avisado
                                  AND e.creado_en > p_ahora - interval '24 hours')
                    AND (SELECT count(*) FROM ag_freno_envios e WHERE e.estado = 'bloqueado' AND e.avisado
                           AND e.creado_en > p_ahora - interval '1 hour') < (c->>'alertas_por_hora')::int;
        END IF;
        INSERT INTO ag_freno_envios (persona, tipo, plantilla, texto_norm, estado, motivo, avisado, creado_en)
        VALUES (p_persona, p_tipo, coalesce(p_plantilla, ''), v_norm, 'bloqueado', v_motivo, v_avisar, p_ahora);
        RETURN QUERY SELECT NULL::bigint, v_motivo, v_avisar;
    END IF;
END $f$;

-- 2xx → enviado · 4xx (incluye 429) → fallo: no salió, se puede reintentar UNA vez · cualquier otra cosa
-- (timeout, 5xx, sin respuesta = null) → incierto: PUDO salir, no se reintenta, va a revisar.
CREATE OR REPLACE FUNCTION ag_freno_cerrar(p_envio_id bigint, p_http_status int)
RETURNS text LANGUAGE sql AS $f$
    UPDATE ag_freno_envios SET http_status = p_http_status, cerrado_en = now(),
           estado = CASE WHEN p_http_status BETWEEN 200 AND 299 THEN 'enviado'
                         WHEN p_http_status BETWEEN 400 AND 499 THEN 'fallo'
                         ELSE 'incierto' END
     WHERE id = p_envio_id AND estado = 'pendiente'
    RETURNING estado;
$f$;
-- Un 'pendiente' que quedó colgado (el proceso murió entre la reserva y el POST) se trata como incierto:
-- ya bloquea el mismo texto 7 días. Se miran con la consulta «pendientes colgados» de FRENO-ENVIOS.md.
