# n8n: el puente y los relojes del agente

n8n **no manda mensajes**: las respuestas y los seguimientos los manda la app, por la única puerta, con el freno de envíos
adentro (`lib/agente/estandar/freno.ts`). Si un flujo de n8n llamara a la API de envío de ManyChat, sería una segunda
puerta que esquiva el freno: `node scripts/revisar-flujos.mjs` la marca como `SEGUNDA PUERTA`.

| Archivo | Qué hace |
|---|---|
| `canal-entrada.json` | Recibe a ManyChat (webhook con clave), contesta 200 al toque y le pasa el mensaje a `/api/agente/entrada` |
| `relojes.json` | Cada minuto llama a `/api/agente/barrido` (mensajes sin responder) y a `/api/agente/envios` (seguimientos) |
| `webhook-con-header-auth.snippet.json` | El nodo Webhook tal como tiene que nacer, para cualquier flujo nuevo |

**Al importarlos:** cambia los `REEMPLAZAR-…`: la dirección de la app, dos identificadores nuevos por nodo (UUID v4) y el id
de la credencial. El `AGENTE_TOKEN` de las direcciones lo pega la persona en el nodo: no pasa por ti. Los nodos que llaman
a la app van **sin reintentos automáticos**: la app ya se encarga de no repetir.

**La clave del webhook.** Todo webhook nace con `authentication: "headerAuth"` y una credencial `Header Auth` (en n8n:
*Credentials → Add credential → Header Auth*, nombre del encabezado `X-Webhook-Token`). El valor lo genera tu sistema
(`flujos.py clave-webhook <NOMBRE>`, que lo guarda sin mostrarlo) y la persona lo pega en la credencial. Sin clave,
cualquiera con la dirección dispara el flujo y gasta la cuenta del negocio.

**Mandarla desde quien llama.** ManyChat: el encabezado `X-Webhook-Token` en el paso External Request (se configura en
su pantalla). Otro flujo de n8n: un nodo HTTP Request con la misma credencial.

**Si el webhook ya tiene tráfico**, el orden es: primero quien llama manda el encabezado, se comprueba en una ejecución
real, y recién ahí se le exige la clave. Al revés se corta el servicio. Procedimiento completo en `docs/SEGURIDAD.md`, sección 4.
