# Freno final de envíos: `006_freno_envios.sql`

Todo agente que le escribe a personas reales nace con esto: sin un freno en la puerta de salida, un error en cualquier parte puede terminar mandándole a una persona real el mismo mensaje una vez por minuto, durante horas.

**En este proyecto ya viene conectado.** La puerta única es `lib/agente/estandar/freno.ts` (`puertaConFreno`): el cliente de ManyChat (`canal-manychat.ts`) no puede mandar nada sin pasar por ella, y se arma en un solo lugar (`canalDelProyecto` de `proyecto.ts`). La entrada anota cada mensaje de la persona y la app manda las respuestas y los seguimientos; n8n solo hace de puente y de reloj. `npm run test:freno-conectado` comprueba que un envío bloqueado no llega a ManyChat, que uno permitido sí, y que no hay una segunda puerta. Lo de abajo explica cómo funciona por dentro y sirve también si algún día un flujo de n8n tuviera que mandar algo por su cuenta.

**Los tres controles del dueño** (en `ag_freno_config`, se cambian desde `/api/agente/control/<CONTROL_TOKEN>` sin volver a publicar; es la clave de lo que abre una persona, propia y distinta de `AGENTE_TOKEN`, que nunca va a un navegador):
- `envios_encendidos`: el interruptor general (`?envios=apagar` / `encender`). Apagado, no sale nada: ni respuestas, ni seguimientos, ni avisos por ManyChat; y la entrada no gasta en el modelo.
- `modo_prueba`: nace en 1: el agente solo le contesta a los contactos de `ag_freno_contactos_prueba` (`?prueba_agregar=<teléfono o id de ManyChat>`). Apagarlo (`?modo_prueba=apagar`) primero explica qué pasa y pide `&confirmo=si`.
- `tope_dia_total`: los envíos a clientes en 24 h, sumando todas las charlas (200 de fábrica, `?tope_dia=<n>`). Al llegar frena, avisa al equipo una vez por día y lo muestra en `/api/agente/salud`. Los avisos internos al equipo no cuentan para el tope.

1. **Aplicar** `006_freno_envios.sql` (idempotente, no depende de otras tablas): tabla `ag_freno_envios`, topes en `ag_freno_config`, funciones `ag_freno_normalizar`, `ag_freno_entrante`, `ag_freno_pedir`, `ag_freno_cerrar`.
2. **La entrada** del canal anota cada mensaje de la persona: `select ag_freno_entrante($persona)`. Sin esto el freno corta charlas sanas.
3. **La ÚNICA puerta de salida** (en este proyecto, `freno.ts`), por cada mensaje: `select ag_freno_habilitado($claves)` (apagado o modo prueba) y `select * from ag_freno_pedir($persona, $tipo, $plantilla, $texto, $nombres)` → si `envio_id` es nulo, **no sale** (y si `avisar`, alerta al equipo); si no, POST y `select ag_freno_cerrar($envio_id, $http_status)` (`null` si hubo timeout).
4. **Falla cerrado:** si el paso 3 no contesta, no se manda. El nodo que manda va **sin `retryOnFail`**: un timeout o 5xx es *incierto* y no se reintenta.
5. **Calibrar** los topes con los datos reales del negocio antes de abrirlo a todos (consulta abajo). Si el negocio nunca tuvo un agente y no hay historial, se sale con los valores de fábrica en modo prueba, se abre a todos con el OK del dueño y se calibra con la primera semana real. Los valores se anotan, con la fecha, en el área Comercial. Las excepciones que muestre la regresión (un recordatorio legítimo, una respuesta larga pedida tres veces) van en el bloque marcado `⚠️` de `ag_freno_pedir`.
6. **Probar:** `npm run test:freno-envios` y `npm run test:freno-conectado` y, en el cliente, cada proceso que manda ×2-5 a la vez + «falló pero salió» → sale 1; regresión con sus charlas reales → ninguna cortada; la versión vieja falla la misma batería.
7. **Mirar:** `select persona, motivo, count(*) from ag_freno_envios where estado='bloqueado' group by 1,2`: un freno que dispara es un bug arriba: se arregla la causa, no se sube el tope.

```sql
-- Calibración (el máximo de salientes seguidos sin un entrante en el medio). Escrita sobre ag_freno_envios para mostrar la forma:
-- antes de prender, correrla sobre el HISTORIAL del cliente; y medir aparte el máximo por hora de la charla sana más intensa.
-- Contar CADA POST (burbujas), no cada fila; sin bloqueados, fallidos ni internos.
with m as (select persona, creado_en, direccion,
             sum((direccion='entrante')::int) over (partition by persona order by creado_en) as tramo from ag_freno_envios)
select max(n) as max_seguidos from (select persona, tramo, count(*) n from m where direccion='saliente' and estado in ('enviado','incierto') and tipo <> 'interno' group by 1,2) x;
```

```sql
-- Pendientes colgados (el proceso murió entre la reserva y el POST): cuentan como inciertos; revisarlos a mano.
select * from ag_freno_envios where estado = 'pendiente' and creado_en < now() - interval '10 minutes';
```

Notas: un `sendFlow` sin texto se frena por plantilla: pasar el `flow_id` como `p_plantilla` (y `tipo='plantilla'` si es para siempre). Al humano del negocio (`tipo='interno'`) el texto tiene que llevar el id del caso.
