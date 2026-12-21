# Seguridad: el estándar del agente, en lenguaje claro

> Este documento existe porque los mismos tres errores aparecen una y otra vez en proyectos como este:
> **webhooks de n8n sin autenticación**, **Postgres abierto a internet** (con superusuario y sin TLS) y
> **secretos vivos guardados en git** que una búsqueda por nombre de archivo no encuentra. Ninguno hace
> ruido el día que se comete: se nota el día que alguien lo aprovecha.
>
> Está escrito para que lo entienda alguien que no es experto, porque el que entrega un proyecto
> no siempre es el que lo construyó, y porque el dueño del negocio **pregunta** qué se hace en seguridad.
> El control de entrega es `CHECKLIST-ENTREGA.md`, en la raíz: cada ítem con su comando.

---

## 1. Las tres cosas que hay que entender

### Qué es un webhook

Una URL que espera que alguien le mande datos. ManyChat le manda el mensaje de WhatsApp a
`https://<tu-n8n>/webhook/recibir-mensaje`, n8n lo procesa, el agente contesta. Es una
puerta: **cualquiera que conozca la dirección puede tocar el timbre**, no solo ManyChat.

**Qué pasa si alguien la aprovecha.** Manda un `curl` con un mensaje inventado y un
`contacto_ref` inventado. El agente lo procesa igual: gasta la clave de OpenAI del negocio, lee su
base, puede reservar turnos, puede pedir datos de un número que no es suyo. El tope de mensajes
por número **no lo frena**, porque el número lo elige él en cada pedido. Y si además el webhook
devuelve la respuesta al que llama, es un chat gratis con la base del negocio atrás.

### Qué es un token / header auth

Un secreto largo que el que llama manda en cada pedido dentro de un encabezado HTTP (por
ejemplo `X-Webhook-Token: <TOKEN>`), y que el que recibe compara antes de hacer nada. Si no
coincide, responde 403 y no ejecuta el flujo. Es la cerradura de la puerta de arriba.

En n8n eso es el campo **Authentication → Header Auth** del nodo Webhook, con una credencial de
tipo `httpHeaderAuth` que guarda el nombre del header y el valor.

**Lo que NO es una cerradura:** un path largo y raro (`/webhook/3fd23a0e-...`) solo esconde la
puerta, no la cierra: la URL viaja en registros, en capturas de pantalla, en el JSON exportado al
repo. `allowedOrigins` (CORS) frena a un **navegador**, no a un `curl`. Y un "secreto" escrito en
el JavaScript de un chat web es público por definición: lo lee cualquiera con F12.

### Qué es un puerto expuesto

Postgres escucha en el puerto 5432 **dentro** del servidor. Si EasyPanel lo "expone"
(`exposedPort: 5432`), ese puerto queda abierto a **todo internet**, no solo a tu computadora.
Lo mismo con Redis (6379), si lo usas.

**Qué pasa si alguien lo aprovecha.** Con el puerto abierto, lo único que protege los datos es la
contraseña del usuario `postgres`, que es **superusuario**, y la conexión va **sin TLS** (la
contraseña viaja en claro cada vez que alguien se conecta desde afuera). Un barrido automático de
internet encuentra puertos 5432 abiertos en minutos y prueba contraseñas todo el día. Si entra,
tiene la base entera del negocio: contactos, conversaciones, citas.

---

**Una clave por quién la usa: la de las máquinas (`AGENTE_TOKEN`) nunca va a un navegador, una nota ni un favorito; lo que abre una persona (los controles y las migraciones) lleva su clave propia (`CONTROL_TOKEN`).**

## 2. El modelo: quién es el borde

**Regla:** el primer componente propio que recibe tráfico de afuera es **el borde**, y lleva
candado. Aunque el de atrás también valide.

Parece obvio y se rompe así: la **app** valida su token (`AGENTE_TOKEN`, en la ruta
`/api/agente/entrada/<AGENTE_TOKEN>`). Delante de la app se pone n8n: ManyChat llama al webhook de
n8n, n8n llama a la app. La app sigue validando su token... **que le manda n8n**, correctamente,
siempre. Pero el webhook de n8n, que es la nueva puerta de calle, queda anónimo. **Cada capa asume
que la otra autentica.**

Cómo decidir en cada proyecto:

```
¿Quién recibe el primer pedido que viene de afuera de tu servidor?
   → ManyChat → n8n → app      : el borde es el WEBHOOK DE n8n. Header auth ahí.   (el camino de este proyecto)
   → ManyChat → app            : el borde es la APP. Su AGENTE_TOKEN.
   → Retell/ElevenLabs → n8n   : el borde es el WEBHOOK DE n8n (o la firma, según la tabla).
   → navegador → app (chat web): el borde es PÚBLICO por naturaleza. Cupo por IP.
```

Lo de atrás **también** valida (defensa en profundidad), pero eso no exime al borde.

---

## 3. Tabla: quién llama → qué mecanismo

No todos los que llaman pueden mandar un header propio. Antes de elegir, mira quién es el llamador,
y confirma en la documentación del proveedor que sigue siendo así: los productos cambian.

| Llamador | Mecanismo | Nota |
|---|---|---|
| **ManyChat** (External Request) | Header propio `X-Webhook-Token` en el paso External Request | El interior del flujo solo se ve en la pantalla de ManyChat: no hay forma automática de revisar que el header siga puesto. Se comprueba en una ejecución real de n8n (paso 4 de abajo) |
| **ElevenLabs** ConvAI tools | `api_schema.request_headers` en la tool (valor literal o secreto del workspace) | |
| **Retell** custom tools | campo `headers` (objeto) en la tool del LLM | |
| **Retell** post-call webhook del agente | NO acepta headers. Firma con `x-retell-signature`; el path UUID es el secreto, y se verifica la firma en un nodo Code | |
| **Slack** (eventos / interactividad) | NO acepta headers. Se verifica `x-slack-signature` (HMAC con el signing secret) en un nodo Code | |
| **Monday.com** webhooks | NO acepta headers. El secreto va en el path o en el query del webhook | |
| **n8n → n8n** interno (sub-workflows por HTTP) | Header en el nodo HTTP Request, con la misma credencial | |
| **Navegador / chat web** | **Ninguno que valga**: es público. Lo que protege es un cupo por IP (un contador con vencimiento, en la base o en Redis) y un tope de gasto | |

---

## 4. Procedimiento: ponerle header auth a un webhook de n8n que YA tiene tráfico

El orden importa. Si activas el candado primero, cortas el servicio hasta que el llamador mande el
header. Si el llamador manda el header primero, el receptor lo ignora y **el riesgo es cero**.

**0. Respaldo.**
```bash
curl -s "$N8N_URL/api/v1/workflows/$WF_ID" -H "X-N8N-API-KEY: $N8N_KEY" \
  -o .secrets/backup-wf-$WF_ID-$(date +%F).json
```
Va a `.secrets/` (fuera de git) porque el JSON de un workflow puede traer valores que no van al repo.

**1. Generar el token y guardarlo en un lugar fuera de git** (por ejemplo `.secrets/credenciales.md`).
```bash
openssl rand -hex 32
```

**2. Crear la credencial `httpHeaderAuth` en n8n.** Por pantalla: *Credentials → Add → Header Auth*,
Name `X-Webhook-Token`, Value el token. Por API:
```bash
curl -s -X POST "$N8N_URL/api/v1/credentials" -H "X-N8N-API-KEY: $N8N_KEY" \
  -H "Content-Type: application/json" \
  -d '{"name":"Webhook token <negocio>","type":"httpHeaderAuth","data":{"name":"X-Webhook-Token","value":"<TOKEN>"}}'
```
Anota el `id` que devuelve.

**3. Que el llamador mande el header** (ManyChat, la tool de Retell/ElevenLabs, el HTTP Request del
otro workflow). El webhook todavía no lo exige: no cambia nada para el usuario final.

**4. Verificar en una ejecución REAL que el header llega.** Manda un mensaje de prueba por el canal
y abre la ejecución: en la salida del nodo Webhook tiene que aparecer `headers["x-webhook-token"]`
(n8n lo pone en minúsculas). Si no aparece, el paso 3 no quedó bien. **No sigas.**

**5. Activar el candado en el nodo.** En el nodo Webhook: `authentication: "headerAuth"` y la
credencial asignada. Por API es un `PUT /api/v1/workflows/$WF_ID` con el body completo
(`name`, `nodes`, `connections`, `settings`); `active`, `id` y `tags` son de solo lectura y no van.
El snippet del nodo está en `n8n/webhook-con-header-auth.snippet.json`.

**6. Probar desde afuera, las dos caras.**
```bash
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$WEBHOOK_URL" -d '{}'                              # → 403
curl -s -o /dev/null -w "%{http_code}\n" -X POST "$WEBHOOK_URL" -H "X-Webhook-Token: <TOKEN>" -d '{}'  # → 200
```
Y un mensaje real por el canal, que tiene que contestar como siempre.

**7. Vuelta atrás, escrita antes de tocar:**
```bash
curl -s -X PUT "$N8N_URL/api/v1/workflows/$WF_ID" -H "X-N8N-API-KEY: $N8N_KEY" \
  -H "Content-Type: application/json" \
  -d "$(jq '{name,nodes,connections,settings}' .secrets/backup-wf-$WF_ID-<fecha>.json)"
```

**8. Se anota** en el área Comercial del sistema: la fecha, el workflow y dónde vive el token.

---

## 5. Procedimiento: cerrar el puerto de Postgres

**0. Confirmar que nada en uso depende del puerto externo.** n8n y la app tienen que conectarse
por el host interno de Docker, `<proyecto>_postgres:5432`. Revisa las credenciales de Postgres en
n8n (pantalla → Credentials) y el `DATABASE_URL` de la app. Si alguna apunta a la IP pública,
cámbiala primero al host interno y verifica que sigue andando.

**1. Cerrar.** En EasyPanel, en el servicio de Postgres, se quita el puerto expuesto. Si se hace por
la API de EasyPanel, el procedimiento que aplica el puerto es `services.postgres.exposeService`
(`updateAdvanced` acepta el valor, devuelve 200 y **no lo aplica**):
```
services.postgres.exposeService  { "projectName": "<proyecto>", "serviceName": "postgres", "exposedPort": 0 }
```
Lo mismo para Redis con `services.redis.exposeService`, si lo usas.

**2. Verificar contra el puerto real, no contra el panel.** La API sigue informando el puerto viejo
un rato. La prueba es intentar conectarse desde afuera y que **falle por timeout**:
```powershell
Test-NetConnection <IP-del-servidor> -Port 5432    # TcpTestSucceeded : False
```
```bash
nc -zv -w 5 <IP-del-servidor> 5432                  # timed out
```
Y que la app y n8n sigan vivos por el host interno (un mensaje real por el canal).

**3. Borrar la conexión externa guardada en tu computadora.** La que estaba en `.env.local` u otro
archivo con la IP pública. Un secreto que ya no sirve sigue siendo un secreto, y la próxima vez que
alguien lo use "para probar rápido" va a reabrir el puerto.

**4. Si hay que dejarlo abierto un tiempo**, se escribe **la condición de cierre** en el área
Comercial: *"abierto mientras la base esté vacía, se cierra antes del primer dato real"*. Y el
script que lo abre lo cierra en un `finally`. Este proyecto no lo necesita: las migraciones corren
desde adentro del servidor (`/api/agente/migrar`).

---

## 6. Las otras reglas del piso

- **El administrador de n8n se crea en la misma sesión en que se instala.** Entre que n8n arranca y
  alguien crea la cuenta de administrador, **cualquiera que llegue a la URL reclama el admin**
  (`showSetupOnFirstLoad: true`). Verificación:
  `curl -s https://<n8n>/rest/settings | jq .data.userManagement.showSetupOnFirstLoad` → `false`.
- **Panel EasyPanel siempre por HTTPS.** `http://<IP>:3000` manda el token de admin **en claro**
  en cada pedido; ese token puede destruir el proyecto entero. Se opera por el dominio con TLS.
- **Ningún secreto en git, y se busca por CONTENIDO.** `scripts/grep-secretos.sh` antes de cada
  subida (o como pre-commit hook). Una búsqueda por nombre de archivo no atrapa una clave real
  guardada en un `.env.example` ni un token en un `.json` de respaldo.
- 🔴 **`.secrets/` NO SE LEE CON `cat`, `sed`, `grep` NI `head`.** Todo el estándar de arriba protege
  el archivo **de git** y no dice nada de la otra salida: **la pantalla**. Una sesión de trabajo que
  busca un token imprimiendo el archivo entero vuelca al registro de la conversación todas las
  demás credenciales (la clave de OpenAI, las contraseñas de la base). No entran al repo, pero
  quedan en un registro que después se comparte, se pega en un chat o se sube a una nube.

  **Y una máscara por longitud no alcanza:** enmascarar "40 caracteres o más" deja pasar limpias
  las contraseñas de 20. El filtro por forma siempre tiene un borde.

  **Cómo se hace:** el valor se extrae **dentro** del mismo comando que lo usa, sin pasar por la
  salida. Nunca se imprime el archivo para "ver qué hay adentro".
  ```bash
  # MAL: vuelca todo el archivo, incluidas las credenciales que no buscabas
  cat .secrets/accesos.md | grep -A2 Calendly

  # BIEN: el valor se usa, no se muestra
  TOK=$(awk '/^## Calendly/{f=1} f && /^eyJ/{print; exit}' .secrets/accesos.md)
  curl -s -H "Authorization: Bearer $TOK" https://api.calendly.com/users/me
  ```
  Si hace falta confirmar que se leyó el valor correcto, se imprime **el largo o los primeros
  caracteres**, nunca el valor: `echo "${TOK:0:8}… (${#TOK} chars)"`.
- **Ningún modo de depuración prendido en el servidor.** Una variable de depuración que deja hacer
  cosas sin dejar registro, con el token en la mano, sirve para recorrer números y extraer datos
  sin dejar una fila.
- **Tableros con sesión del lado del servidor.** Cookie httpOnly firmada, validada en el servidor.
  Nunca comparar la contraseña en el navegador.

## 7. Lo que es teatro y no se hace

- `allowedOrigins` / CORS como "protección": frena navegadores, no `curl`.
- Esconder el path del webhook y llamarlo seguro.
- Poner un "secreto" en el JavaScript de un chat web público.
- Un tope por número de teléfono como protección del webhook: el número lo elige quien llama.
- Confiar en que el panel dice `exposedPort: 0` sin probar el puerto.

---

## 8. Cómo se cuelan estos errores, y por qué hay dos pasadas de secretos

**El webhook anónimo.** Un nodo Webhook de n8n nace con `authentication: none`. Si la plantilla de
la que se parte no trae el candado y la lista de revisión antes de publicar pide "un path único"
pero no pide autenticación, el webhook anónimo se copia a cada flujo nuevo. Por eso el candado va
en la plantilla (`n8n/canal-entrada.json` ya lo trae) y en `CHECKLIST-ENTREGA.md`.

**El secreto en un archivo que no se llama "secreto".** Una clave real en un `.env.example`, un
token en un respaldo `.json` cuyo README dice *"los tokens están tapados"*. Un repo privado igual se
comparte, se clona en otras computadoras, se sube a un servicio. Una búsqueda por nombre no los
encuentra: ninguno de esos archivos se llama `secret`. Por eso `scripts/grep-secretos.sh` busca por
contenido.

**Y por eso hay una segunda pasada.** `scripts/secretos-reales.mjs` hace lo contrario: toma los
valores **reales** que el proyecto tiene en `.mcp.json`, `.env*` y `.secrets/`, y busca esos
valores exactos en todo lo versionado. La diferencia no es teórica: una búsqueda por patrones puede
dar un repo por limpio y la segunda pasada encontrar contraseñas de la base en un `.py` o en un
`.md`, claves de API en scripts viejos, un token dentro de una URL de un workflow, o un token que el
servidor acepta hoy escondido en un `.env.example`, un archivo que por nombre es plantilla.

**Los secretos que viven fuera del repo también se contrastan.** Los de un servidor de pruebas (en
`~/.ssh`, por ejemplo) no están en `.mcp.json` ni en `.env*`, así que la segunda pasada no los ve.
Se le pasan con `--secretos <archivo>` (se puede repetir): se leen como un `.env` y sus valores se
buscan igual en lo versionado. Un archivo que no existe la hace salir con 2, nunca con "limpio".

> **Buscar patrones encuentra lo que PARECE un secreto. Comparar contra los valores reales encuentra lo que ES un secreto.** Ninguna de las dos reemplaza a la otra.

Las dos están pensadas para poder quedar en verde: si un detector ladra siempre, se ignora, y el día
que acierta ya nadie lo mira. Por eso saltean lo que demostrablemente no es credencial (nombres de
imagen, ids de Notion y de columnas de Monday, colores CSS de un HTML minificado, documentación de
terceros, valores que dicen `REEMPLAZAR`) y aceptan un `grep-secretos:ignorar` al final de una línea
concreta.

**El puerto abierto que nadie cierra.** Postgres se abre "un rato" para construir desde la
computadora y queda abierto semanas, con superusuario y `sslmode=disable`. Lo que lo cierra no es
saber la regla: es que la condición de cierre esté escrita y que el control de entrega la pruebe
con una conexión real, no mirando el panel.
