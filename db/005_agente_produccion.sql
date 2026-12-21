-- ---------------------------------------------------------------------------
-- Los pisos de PRODUCCIÓN del agente estándar. Va después de 004 y es
-- idempotente. Sale de lo que los agentes aprendieron atendiendo gente
-- (docs/agente/APRENDIDO.md): la derivación real, la pausa mientras atiende una persona y
-- la falla técnica que se cuenta.
-- ---------------------------------------------------------------------------

-- El id de la persona en el proveedor del canal (subscriber_id de ManyChat). Hace falta para
-- poner la etiqueta del portón, mandar el flujo del aviso y releer antes de un toque. Si se
-- guarda solo en modo prueba, el aviso por ManyChat no tiene a quién apuntar.
ALTER TABLE ag_conversaciones ADD COLUMN IF NOT EXISTS suscriptor_ref text;
-- Desde cuándo la atiende una persona (estado = 'humano'). Lo pone la derivación y lo saca la
-- reanudación (o el equipo, al sacar la etiqueta en ManyChat: /api/agente/humano).
ALTER TABLE ag_conversaciones ADD COLUMN IF NOT EXISTS humano_desde timestamptz;

-- Cada derivación: el REGISTRO. "Le paso con una persona" sale solo si esta fila quedó con el
-- aviso hecho (estado = 'avisada'). Un aviso que no salió queda 'sin_aviso', a la vista de
-- /salud, y el barrido lo reintenta.
CREATE TABLE IF NOT EXISTS ag_derivaciones (
    id              serial PRIMARY KEY,
    conversacion_id integer     NOT NULL REFERENCES ag_conversaciones(id) ON DELETE CASCADE,
    motivo          text        NOT NULL,
    -- Si es una actualización de otra derivación de la misma charla (otro motivo en la ventana):
    -- el aviso dice "Actualización" y el motivo anterior (sin mails dobles).
    actualiza_a     integer     REFERENCES ag_derivaciones(id),
    -- registrada → avisada | sin_aviso ; avisada → atendida
    estado          text        NOT NULL DEFAULT 'registrada',
    aviso_por       text,
    aviso_evidencia jsonb,
    aviso_error     text,
    intentos        integer     NOT NULL DEFAULT 0,
    -- La etiqueta del portón (ManyChat) se pone DESPUÉS de que salió el mensaje del turno: puesta
    -- antes, el portón se come el "te paso con la persona". pendiente | puesto | fallo | no_aplica
    porton          text        NOT NULL DEFAULT 'no_aplica',
    porton_intentos integer     NOT NULL DEFAULT 0,
    porton_error    text,
    es_prueba       boolean     NOT NULL DEFAULT false,
    creada_en       timestamptz NOT NULL DEFAULT now(),
    avisada_en      timestamptz,
    atendida_en     timestamptz
);
CREATE INDEX IF NOT EXISTS ag_derivaciones_conv_idx ON ag_derivaciones(conversacion_id, id);
CREATE INDEX IF NOT EXISTS ag_derivaciones_pend_idx ON ag_derivaciones(id)
    WHERE estado = 'sin_aviso' OR porton = 'pendiente';
