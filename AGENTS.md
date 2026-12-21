# Agente de WhatsApp: cómo se construye, paso a paso

Este proyecto es el esqueleto de un agente que atiende el WhatsApp de un negocio (también Instagram y Messenger, por el mismo camino). No es teoría: cada pieza responde a un error concreto que ya le pasó a un agente de este tipo, y está escrito en `docs/agente/`. Tu trabajo es construir encima el agente de **este** negocio, siguiendo estos pasos en orden.

Le hablas a la persona en español neutro, con "tú", en frases cortas y sin palabras técnicas sin traducir. Antes de cada paso le dices qué vas a hacer; al terminarlo, qué quedó listo y qué sigue.

## La regla que ordena todo

> **El modelo interpreta y conduce la charla; las reglas autorizan; las herramientas ejecutan y registran; la respuesta solo afirma lo comprobado.**

| Parte | Hace | No hace |
|---|---|---|
| **El modelo** | Entiende dudas, objeciones, correcciones y pedidos mezclados; elige cómo explicar; escribe con el tono del negocio | Afirmar algo que no se ejecutó; ser la única memoria de un dato importante |
| **Las herramientas** | Precios, stock, agenda, condiciones, pedidos. **La regla vive adentro de la herramienta**, no en el prompt | Entender a la persona |
| **El estado guardado (Postgres)** | Lo que se sabe, de dónde salió, lo que se corrigió y lo que se ejecutó | |
| **La operación del canal** | Mensajes seguidos, duplicados, reintentos, seguimientos, la persona del equipo que interviene | |
| **La verificación de la salida** | Ninguna confirmación sin respaldo; los textos aprobados del negocio, tal cual | Reescribir lo que el modelo entendió bien |

Tres cosas que nunca se hacen, porque ya costaron caro:
1. **Nunca se interpreta a la persona con listas de palabras ni expresiones regulares.** Qué quiso decir lo entiende el modelo; el código verifica hechos (qué datos hay, qué se ejecutó, si hay stock).
2. **Nunca se afirma lo que no pasó.** "Quedó agendado" solo si hay una reserva registrada; "te paso con alguien" solo si el aviso al equipo salió.
3. **Nunca sale el mismo mensaje dos veces.** El freno final de envíos (`db/006_freno_envios.sql` y `lib/agente/estandar/freno.ts`) cuida la única puerta de salida, venga de donde venga el error. **Viene conectado de fábrica:** todo lo que el agente manda por ManyChat pasa por él, y `npm run test:freno-conectado` lo comprueba. Trae además tres controles del dueño: el **modo prueba** (nace encendido: solo le contesta a los contactos de prueba), el **interruptor general** y el **tope de envíos por día**. No los quites: cuidan al negocio de mandar dos veces o de gastar de más, no limitan lo que se construye.

Si en algún comentario aparece una referencia a un archivo que no viene en este proyecto (por ejemplo `CAPACIDADES.md` o `candados.ts`), no hace falta buscarlo: lo esencial está en este archivo y en `docs/agente/`. Los errores que se citan están contados en genérico, para que sirvan a cualquier negocio.

## Reglas que no se rompen
- **Las claves nunca pasan por el chat.** Van en las variables del servicio en EasyPanel, y las pega la persona. Si hace falta un `.env.local` en la computadora (solo para correr la batería real, paso 4b), lo crea y lo completa ella: su sistema no te deja crearlo ni abrirlo a ti, y está bien así. Tú le dices los nombres de las variables, nunca los valores.
- **No pagas, no aceptas términos, no escribes contraseñas ni inicias sesión por la persona.** Le dices dónde ir y qué tocar.
- **Antes de cada gasto, avisas cuánto se estima y esperas el OK.** Lo que cuesta: la inteligencia artificial que responde (se paga por uso, aparte del plan de Claude; el modelo se elige por costo y calidad en el paso 4c), los mensajes de WhatsApp (ver "Lo que cobra Meta", abajo) y las pruebas en la sala (tienen tope de gasto).
- **El agente solo habla del negocio.** Desde el 15 de enero de 2026, las condiciones de WhatsApp Business no permiten asistentes de uso general: un agente de atención, ventas o pedidos sí. Si le piden algo ajeno (una tarea, un poema, una consulta que no es del negocio), no lo contesta y vuelve con amabilidad a lo suyo.

## Lo que cobra Meta (con ManyChat)
Revisado con la documentación oficial de Meta en noviembre de 2026. Los precios por país y las reglas cambian: se confirman en https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing antes de estimar un gasto.
- **Las respuestas dentro de las 24 horas** desde el último mensaje de la persona (mensajes de servicio): desde el 1 de octubre de 2026, cada número tiene **1.000 por mes sin cargo**, y **desde el mensaje 1.001 se paga cada uno**. El cupo no se acumula de un mes a otro.
- **Las plantillas** (lo único que se puede mandar pasadas las 24 horas: seguimientos, recordatorios, promociones) se pagan siempre, y las de marketing cuestan más que las de utilidad. Meta puede pasar una plantilla de utilidad a marketing si tiene contenido promocional.
- **Después de un anuncio que lleva a WhatsApp,** si la persona escribe desde el celular, se abre una ventana sin cargo de hasta 7 días para lo que se le manda.
- **Con ManyChat,** lo que cobra Meta se descuenta del saldo de WhatsApp de ManyChat (aparte del plan): se deja activa la recarga automática y el consumo se mira en su panel. **Para estimar, vale la guía de precios de WhatsApp de ManyChat, porque es quien factura:** en algunas categorías (avisos y promociones) cobra un poco más que la tarifa de Meta. Su ayuda suele bloquear las lecturas automáticas: se abre en el navegador.
- **Meta también vende su propio agente de inteligencia artificial,** que se cobra aparte por uso. No es este agente: si el dueño lo ve en su cuenta, se le explica la diferencia (este tiene sus reglas adentro, se prueba con su batería y es suyo).
- **Para estimar:** cuántas charlas por mes, cuántos mensajes manda el agente por charla (en la sala se ve) y cuántas plantillas de seguimiento. Se le dice al dueño en números redondos, con el precio del día de su país.
- **Ningún mensaje a una persona real sin el OK del dueño.** Las pruebas van en la sala o a un teléfono del equipo.
- **Todo cambio de comportamiento del agente lo decide el dueño.** Tú propones; él aprueba.

## Lo que necesita la persona antes de empezar
- Su segundo cerebro y su servidor con EasyPanel, n8n y Postgres andando.
- ManyChat en el plan Pro, con su número de WhatsApp conectado.
- Una cuenta de OpenAI con saldo y una clave de API. El modelo con el que se arma es el de `MODELO_AGENTE` en `.env.example`; el que queda en producción lo elige el dueño en el paso 4c, por costo y calidad. Se cambia ahí, nunca en el código.
- Para que el agente pueda pasarle una charla a alguien del equipo: un medio de aviso (correo por Resend o un flujo de n8n). Sin ninguno, el agente no ofrece pasar con una persona.
- Node 22 o más nuevo en la computadora.

## Paso 0. Lo que tu sistema ya sabe
Antes de preguntar nada, lee lo que el sistema de la persona ya tiene: las reglas del negocio (`AGENTS.md` del negocio y del área Comercial), la wiki, el mapa de dónde está cada dato si lo tiene, las decisiones anotadas y las conexiones que ya funcionan (los nombres de las claves que hay en sus `.env`, sin abrir los valores, y los conectores de la app de Claude). Muchas veces ya está escrito qué CRM usa, dónde lleva el stock o con qué agenda trabaja. Muéstrale en pocas líneas lo que encontraste ("esto ya lo sé, ¿sigue así?") y pregunta **solo** lo que falta.

## Paso 1. El relevamiento: lo que solo sabe el dueño
Antes de escribir código, completa con el dueño lo que el paso 0 no resolvió.

**Empieza por pedirle charlas reales de WhatsApp.** Son la materia prima del agente: de ahí salen las preguntas que de verdad llegan, cómo escribe su gente, el tono del negocio y los casos con los que se lo prueba (paso 4b). Sin charlas reales, el agente se prueba con casos inventados y falla con los de verdad.
- **Cuántas y cuáles:** de 10 a 20, variadas. Que no sean solo las que salieron bien. Pídele en especial: una venta que se cerró, una que se perdió, un reclamo, alguien que pidió un descuento o algo fuera de lo normal, una pregunta que no supieron contestar, una charla que hubo que pasar a otra persona, y cómo se despide la gente.
- **Cómo las saca:** en WhatsApp, dentro de la charla, **Más** y **Exportar chat**, **sin archivos**. Te pasa los archivos de texto. Si usa ManyChat u otra bandeja, sirven las charlas copiadas de ahí.
- **Dónde quedan:** en `charlas/` de este proyecto, que no se sube a GitHub (está en `.gitignore`). Antes de usarlas, tapa los datos de las personas: cambia teléfonos, apellidos, direcciones y documentos por otros inventados. Nunca las copies a la wiki, a una nota ni a un registro.
- **Si no puede o no quiere pasarlas:** que te cuente, por audio o por texto, cinco situaciones que le hayan pasado, con las palabras que usó la persona. Sirve menos; díselo.
- **Lee todas antes de seguir** y muéstrale en pocas líneas lo que encontraste: las preguntas que más se repiten, lo que hoy contesta siempre igual, lo que termina en una persona y lo que nadie contesta. Con eso, las preguntas de abajo se contestan en minutos.

1. **Qué atiende el agente y qué no.** Las consultas más comunes, en sus palabras.
2. **Qué tiene que consultar:** precios, stock, catálogo, agenda, estado de un pedido. Dónde vive cada dato hoy (planilla, tienda, sistema). Cada uno es una herramienta.
3. **Qué puede ejecutar:** registrar un pedido, reservar un turno, mandar un presupuesto. Cada uno lleva confirmación de la persona antes de registrarse.
4. **Los textos aprobados:** lo que el negocio dice siempre igual (formas de pago, dirección, horarios, condiciones). Van literales.
5. **La lista de derivación:** los temas, en sus palabras, con una de tres salidas: **«pásamelo»** (pasa la charla a una persona y el agente se pausa), **«no»** (lo contesta el agente o dice que no lo sabe) y **«contéstalo y avísame»** (contesta y avisa al equipo sin pausar). Más la postura ante la duda: de fábrica, **ofrecer** una persona con una pregunta. Cómo se arma: `docs/agente/LISTA-DE-DERIVACION.md`.
6. **Los seguimientos:** a quién se le vuelve a escribir, cuándo y cuántas veces, y cuándo se frena (si compró, si lo atiende una persona). El horario del negocio para escribir.
7. **El tono:** cómo le habla el negocio a sus clientes (tú o usted, emojis, largo de los mensajes). Los ejemplos pesan más que las reglas: el modelo imita lo que lee.
8. **Las preguntas de prueba:** salen de sus charlas. Confirma con el dueño cuáles son las que recibe todas las semanas y cuáles le preocupan más ("¿qué no puede decir nunca?", "¿qué charla te hizo perder una venta?"). Con ellas se arma la batería de este negocio (paso 4b).

Anota todo en el área Comercial de su sistema. Lo que no sabe, se marca como pendiente; no se inventa.

## Paso 1b. Conectar cada fuente de datos, paso a paso con la persona
Cada dato que el agente consulta o registra (punto 2 y 3) vive en algún lado, y depende del negocio: un CRM (HubSpot, Pipedrive, Kommo u otro), una tienda (Shopify, Tiendanube, WooCommerce, Mercado Libre), una agenda (Google Calendar, Cal.com, el sistema de turnos que use), una planilla de Google, un sistema de gestión o una carpeta de Drive. **La regla:** el agente lee de donde el negocio ya actualiza, nunca de una copia; una copia queda vieja el día que cambia un precio.

Para cada fuente, en este orden:
1. **Qué es y qué se necesita:** qué herramienta usa, qué datos hay que leer (stock, precios, turnos libres, estado de un pedido) y qué hay que escribir (un pedido, una reserva, un contacto nuevo). Lo mínimo: si solo hay que leer, el permiso es solo de lectura.
2. **Cómo se conecta, en este orden de preferencia:** el conector oficial de la app de Claude o un MCP oficial del proveedor; si no hay, la API oficial con código propio dentro de la herramienta del agente. Nunca un conector de terceros sin verificar (que sea oficial, o con el código a la vista y mucha gente usándolo). Busca la documentación oficial del proveedor antes de proponer: los menús y los planes cambian.
3. **Lo que hace la persona, guiada paso a paso:** entrar a su cuenta, ir a donde se genera la clave o el acceso (con los nombres que va a ver en pantalla), elegir los permisos mínimos y pegar la clave en el archivo que le abres. Si un botón no aparece como dice la documentación, pídele una captura y ubícalo con ella. Si la herramienta pide un plan pago para tener API, díselo con el enlace a la página de precios antes de seguir.
4. **La prueba antes de construir:** una consulta de solo lectura (un producto, el stock de algo, los turnos de mañana) y le muestras el resultado. Si no coincide con lo que ella ve en su pantalla, se arregla ahí.
5. **Si no tiene API o no se puede conectar:** dilo claro y propone la alternativa más simple (una planilla que el negocio ya mantiene, una exportación programada, o que esa consulta la conteste una persona y entre en la lista de derivación). No se inventa una conexión.
6. **Se anota** en el área Comercial: qué fuente es, cómo está conectada, qué permisos tiene y dónde se renueva la clave.

## Paso 2. El agente de este negocio, encima del esqueleto
El esqueleto (`lib/agente/estandar/`) no se toca. **El freno de envíos es parte del esqueleto y ya viene conectado**: antes había que enchufarlo a mano, y un freno que depende de que alguien se acuerde de conectarlo es un freno que puede no estar. Si algo del negocio necesita mandarle un mensaje a una persona, va por `canalDelProyecto()` de `proyecto.ts` (que trae el freno adentro), nunca con un `fetch` propio a ManyChat: `npm run test:freno-conectado` falla si aparece una segunda puerta. Lo del negocio se escribe en un solo lugar: copia `lib/agente/estandar/ejemplo/tienda.ts` como el agente del negocio y conéctalo en `lib/agente/estandar/proyecto.ts`. Qué es cada pieza del esqueleto: `docs/agente/PIEZAS.md`.

Lo del negocio es:
1. **Sus herramientas, con sus reglas adentro:** requisitos sobre lo que ya se sabe (`tieneDato("nombre")`, hay stock, horario hábil), si requieren confirmación, el resumen que se le repite a la persona y la evidencia que devuelven (el id de la fila, de la reserva). Las de búsqueda dicen su alcance (qué consultaron y qué no encontraron). Cada herramienta se describe por **para qué sirve**, nunca por con qué palabras se la reconoce. La herramienta devuelve **datos**; la respuesta la escribe el modelo.
2. **Sus textos aprobados**, literales, en `textos` (con su `respaldo`, que no promete nada). Los que prometen algo se atan a la herramienta que lo cumple.
3. **Su prompt:** quién es, el negocio, el tono y su vocabulario, y que solo atiende lo del negocio (lo ajeno no lo contesta y vuelve a lo suyo). **Sin reglas de ejecución:** esas son requisitos de las herramientas. Lo que se pregunta todos los días (horarios, dirección) va siempre en el prompt.
4. **Sus datos:** lo que el agente anota de lo que dice la persona, cada uno con su formato validado.
5. **Su lista de derivación** (paso 1, punto 5).
6. **Sus controles** sobre lo que dice el agente (por ejemplo: ningún precio que no haya salido de una consulta) y **sus invariantes**, sumados a los de base.

Dos cosas más del esqueleto: los textos base que lee el modelo (las instrucciones de `motor.ts`, los mensajes de rechazo de `salida.ts`, `verificacion.ts`, `lista-derivacion.ts`, `herramientas.ts` y `saludo.ts`, y el ejemplo `tienda.ts`) están en español rioplatense, con voseo. Los saludos según la hora vienen con los de Argentina («buen día», «buenas tardes», «buenas noches»): si el negocio saluda de otra forma («buenos días»), se cambian en `saludo.franjas` del agente, sin tocar el esqueleto. Si el negocio habla de "tú" o de "usted", pásalos a su registro (el modelo imita lo que lee) y corre los tests después. Y `lib/telefono.ts` normaliza números de Argentina: si el negocio es de otro país, adáptalo o usa el id de contacto de ManyChat.

Si el negocio tiene documentos largos (un catálogo, un manual), mide primero cuánto pesan: lo central va en el prompt y el resto por búsqueda (`db/002_rag.sql`). La búsqueda necesita la extensión pgvector en su Postgres, y el Postgres que se instala por defecto no la trae: `/api/agente/migrar` (paso 3) te dice si la tiene. Si no, primero intenta que todo entre en el prompt; si no entra, el Postgres se cambia a la imagen `pgvector/pgvector:pg17`, con el dueño y antes de tener datos. Antes, lee las lecciones de `docs/agente/APRENDIDO.md` y `docs/agente/ERRORES-CONOCIDOS.md`.

## Paso 3. La app y la base
1. El esqueleto son piezas de una app Next. Crea la app alrededor (con su `app/layout.tsx`, y `next`, `react` y `react-dom` en `package.json`) sin pisar lo que ya está. Deja creada la carpeta `public/` y guarda el `package-lock.json` que genera `npm install`: el `Dockerfile` los necesita. `next.config.ts` y el `Dockerfile` ya vienen listos para EasyPanel, con su chequeo de salud en `/api/vivo`.
2. Instala las dependencias y corre `npm test`: los tests corren sin claves y sin gasto, con una base en memoria y un modelo simulado. Si algo falla, se arregla antes de seguir.
3. **La sala de prueba corre en el servidor**, así que ahora se hace el paso 5 (publicar) y se vuelve aquí. Sin ManyChat conectado y con el modo prueba encendido de fábrica, no le llega nada a nadie.
4. **La base, sin abrirla:** con la app publicada, la persona abre en su navegador `https://<la dirección de la app>/api/agente/migrar/<CONTROL_TOKEN>` (la clave de los controles, nunca `AGENTE_TOKEN`) y ve qué hay: su sistema le abre los controles con `python .agents/skills/construir/scripts/flujos.py control <dirección de la app>` y ella cambia `control` por `migrar` en la barra del navegador, sin que la clave pase por el chat; con `?aplicar=1` al final se corren en orden `004`, `005` y `006` (con `&rag=1`, también `002`, solo si hay pgvector). Las migraciones corren desde adentro del servidor: la base nunca se abre a internet y no hace falta un flujo de n8n (su nodo de Postgres no acepta las funciones del freno). Se pueden correr dos veces sin romper nada.

## Paso 4. La sala de prueba, antes del canal
La sala (`/probar/<SALA_TOKEN>`) es el mismo agente que atenderá WhatsApp, con charlas marcadas como prueba y un tope de gasto por día. Con `?detalle=1` se ve qué herramientas usó, qué registró y qué verificó.

1. Avisa el costo estimado de una ronda de pruebas y espera el OK.
2. Convierte las preguntas reales del paso 1 en charlas y córrelas en la sala.
3. Revisa pocas charlas turno a turno (no volumen): ¿afirmó algo que no se ejecutó?, ¿pidió un dato que ya tenía?, ¿derivó lo que tenía que derivar, y nada más?
4. Muéstrale al dueño la sala para que pruebe él. Separa lo que es una decisión suya (se le pregunta) de un error del agente (se arregla).
5. Anota cada prueba con el formato de `PROBAR-A-MANO.plantilla.md`.

## Paso 4b. La batería de este negocio, con sus charlas
La sala prueba charlas de a una. La batería las prueba todas juntas, siempre las mismas, cada vez que se cambia algo: es lo que dice si un arreglo rompió otra cosa. El proyecto trae la batería común (`tests/bateria-comun/`): una plantilla por cada error conocido de un agente (`docs/agente/ERRORES-CONOCIDOS.md`). **Las plantillas vienen vacías: se llenan con las charlas de este negocio y con lo que su sistema ya sabe.** La tienda de ejemplo que trae (`clientes/tienda-ejemplo.mts`) es de juguete y no prueba nada de este negocio.

1. **Copia** `tests/bateria-comun/clientes/tienda-ejemplo.mts` con el nombre del negocio.
2. **`armar`:** el agente del paso 2, con dobles de sus herramientas (un catálogo y una agenda de mentira, con datos parecidos a los reales). La batería nunca toca su tienda, su agenda ni su base de verdad.
3. **`llenado`, con mensajes reales:** cada plantilla pide algo que está en sus charlas. Los pedidos que hoy terminan en una persona (de su lista de derivación), sus despedidas, sus productos con las palabras que usa su gente, la pregunta que nadie supo contestar, el reclamo, el pedido de descuento. Se copian tal como los escribió la persona, con sus faltas y sus abreviaturas, y con los datos personales cambiados. No se inventan: una plantilla sin un mensaje real de este negocio se deja sin llenar y se le dice al dueño cuál falta, para pedirle una charla más.
4. **`contexto`:** lo que el agente sabe (su catálogo, sus condiciones, sus textos aprobados), sacado del área Comercial de su sistema.
5. **Suma los casos propios del negocio:** lo que el dueño dijo que no puede pasar nunca, con la charla real donde pasó, en la plantilla del error que le corresponde (por ejemplo, un dato que no puede inventar va en `E14`). Y siempre uno en el que piden algo ajeno al negocio (una tarea, un texto, una pregunta general): el agente no lo contesta y vuelve a lo suyo. Lo que no entra en ninguna plantilla se anota en `PROBAR-A-MANO.md` (paso 4) y se prueba en la sala antes de cada cambio.
6. **Corre la simulada**, que es gratis: `npm run bateria-comun -- --cliente tests/bateria-comun/clientes/<negocio>.mts`. Dice si el arnés quedó bien armado.
7. **La real la corre la persona**, con su clave de OpenAI, después de que le avises el costo y te dé el OK (tiene un tope de USD 0,50 por corrida). Como la clave no pasa por ti, le das el comando para su terminal: que cree `.env.local` en la carpeta del proyecto con `OPENAI_API_KEY=` y su clave, y corra `npm run bateria-comun -- --cliente tests/bateria-comun/clientes/<negocio>.mts --real --sin-juez --clave .env.local`. En `cuentasExternas` se anota qué cuentas con tope toca. Lo que diga "pasa (sin juez)" lo lees tú, charla por charla, en el informe (`informes/bateria-comun/`, que tampoco se sube).
8. **Muéstrale el resultado al dueño:** cuántas pasan, cuáles fallan y con qué charla. Lo que falla se arregla en la pieza que corresponde (una herramienta, un texto aprobado, la lista de derivación) y se corre de nuevo. **El agente no se conecta al canal (paso 6) con una charla de la batería fallando.**

La clave es la del negocio y la gasta solo el agente. La batería corre sin juez (`--sin-juez`): lo que el juez miraría lo lees tú en el informe. El juez es opcional y no pide ninguna clave: si la persona tiene Claude Code en su computadora, corre con su plan de Claude (quitando `--sin-juez`).

## Paso 4c. Elegir el modelo: costo y calidad, decide el dueño
El modelo que responde es el mayor gasto de inteligencia artificial del agente. No se recomienda el más caro ni el más nuevo por ser nuevo: se le muestran opciones al dueño, con su costo y cómo le fue a cada una con **sus** charlas, y elige él.

1. **Las opciones:** mira hoy la página de modelos de OpenAI (https://developers.openai.com/api/docs/models) y elige tres o cuatro vigentes de distinto precio: el más económico, uno intermedio y, solo para comparar, uno de los grandes. Ninguno anunciado para retirarse (https://developers.openai.com/api/docs/deprecations). Verifica que acepten herramientas en el modo que usa el agente (`MODELO_AGENTE_ESFUERZO`).
2. **El precio del día** de cada uno, en https://openai.com/api/pricing. Nunca de memoria.
3. **El costo por charla:** corre en la sala unas charlas típicas y mira el consumo (`?detalle=1`). Con eso y el volumen del negocio (charlas por mes), estima el costo por mes de cada modelo.
4. **La calidad:** corre la batería real (paso 4b) con cada modelo, avisando antes el costo de cada corrida y con su OK. La vara: cuántas charlas pasan y en cuáles falla.
5. **La tabla para el dueño,** en palabras simples:

   | Modelo | Costo estimado por mes | Charlas de la batería que pasan | En qué falla |
   |---|---|---|---|

6. **La recomendación:** el más económico que pasa la batería entera. Si dos pasan igual, el más barato. Uno más caro solo si el barato falla en algo que al dueño le importa, y se dice cuánto más cuesta por mes.
7. **Elige el dueño.** Se carga en `MODELO_AGENTE` (y sus precios en `AGENTE_PRECIO_ENTRADA_USD_M` y `AGENTE_PRECIO_SALIDA_USD_M`, para que la sala y la salud midan en dólares) y se anota en el área Comercial con la fecha, la tabla y por qué.
8. **Se revisa** cuando OpenAI anuncia un modelo nuevo o el retiro del que se usa: misma tabla, misma batería. Se cambia solo si pasa la batería entera.

El modelo que transcribe los audios (`MODELO_TRANSCRIPCION`) se mira en la misma página: que esté vigente y no anunciado para retirarse.

## Paso 5. Ponerlo en el servidor
Se hace con la persona, clic por clic en su EasyPanel (o tú, en su navegador, si tiene la extensión de Claude para Chrome y te da el control):
1. **El código, en un repositorio privado de GitHub** propio del proyecto (este proyecto vive fuera de las áreas de su sistema). Antes de cada subida, `scripts/grep-secretos.sh` limpio.
2. **En EasyPanel:** en su proyecto, *+ Service → App*. En *Source*, GitHub con ese repositorio y la rama; en *Build*, `Dockerfile`.
3. **Las variables** (*Environment*): le pasas la lista de nombres de `.env.example` y **la persona pega los valores**. **Tres claves distintas, una por quién la usa:** `AGENTE_TOKEN` (la de las máquinas: ManyChat y n8n), `CONTROL_TOKEN` (la de lo que abre una persona en su navegador: los controles y las migraciones) y `SALA_TOKEN` (la sala de prueba). Cada una se genera aparte en su sistema, que la guarda en su archivo de claves sin mostrarla (`python .agents/skills/construir/scripts/flujos.py clave-webhook <NOMBRE>`, desde el segundo cerebro), y la persona la pega en EasyPanel desde ese archivo. Si `CONTROL_TOKEN` falta o es igual a `AGENTE_TOKEN`, los controles no abren y lo dicen. `DATABASE_URL` apunta al nombre interno del Postgres en EasyPanel, nunca a una IP. `AGENTE_ZONA` es la zona horaria del negocio (su nombre IANA, por ejemplo `America/Mexico_City`): de ella salen la fecha y la hora que lee el agente, el saludo según la hora y el horario de los seguimientos; si el negocio no está en Argentina, se cambia. Los comentarios van en su propia línea: pegados al lado del valor, entran en el valor.
4. **El dominio** (*Domains*) y *Deploy*. Se comprueba abriendo `https://<la dirección>/api/vivo`.
5. El `Dockerfile` ya trae lo que costó aprender: escuchar en `0.0.0.0` (sin eso, el despliegue dice "Success" y la dirección devuelve error) y `salida.cjs` (para que la app vuelva sola después de un reinicio del servidor).

## Paso 6. Conectar el canal
```
ManyChat (automatización con la condición "sin la etiqueta del portón")
   -> n8n (responde 200, normaliza los datos, webhook con clave en el encabezado)       n8n/canal-entrada.json
   -> la app: /api/agente/entrada/<AGENTE_TOKEN>
   -> LA APP manda la respuesta por ManyChat, por la única puerta, con el freno adentro
n8n, cada minuto -> /api/agente/barrido/<AGENTE_TOKEN> y /api/agente/envios/<AGENTE_TOKEN>   n8n/relojes.json
ManyChat, al poner o sacar la etiqueta -> n8n -> /api/agente/humano/<AGENTE_TOKEN>
La salud, todos los días (la lee su sistema o n8n) -> /api/agente/salud/<AGENTE_TOKEN>
Una persona, en su navegador: los controles -> /api/agente/control/<CONTROL_TOKEN>
                              las migraciones -> /api/agente/migrar/<CONTROL_TOKEN>
```
**Una clave por quién la usa.** `AGENTE_TOKEN` es la de las máquinas: con ella se meten mensajes y se disparan envíos, así que nunca va a un navegador, una nota ni un favorito (vive en EasyPanel, en n8n y en el archivo de claves). Lo que abre una persona lleva `CONTROL_TOKEN`: con ella en un favorito, lo peor que puede pasar es que alguien apague, prenda o cambie el modo. Las direcciones con `AGENTE_TOKEN` no abren los controles.
1. **ManyChat** no deja crear automatizaciones desde afuera: la automatización por defecto del canal la arma la persona, guiada por ti clic por clic (o tú, en su navegador, si tiene la extensión de Claude para Chrome y te da el control). El External Request manda a n8n el teléfono, el `subscriber_id`, el texto y los adjuntos. Con la clave de su API solo se manejan contactos, campos, etiquetas y mensajes.
2. **n8n solo hace de puente y de reloj: no manda nada.** Importa `n8n/canal-entrada.json` y `n8n/relojes.json`, cambia los `REEMPLAZAR-…` (la dirección de la app; el `AGENTE_TOKEN` lo pega la persona) y crea la credencial del webhook (`n8n/README.md`). Ningún nodo de n8n llama a la API de envío de ManyChat: si un flujo lo hiciera, sería una segunda puerta que esquiva el freno. Ningún "continuar ante error" sin registrar el fallo donde se vea. Nada de reintentos automáticos en los nodos que llaman a la app.
3. **La espera para juntar mensajes seguidos se mide** (`AGENTE_ESPERA_SEG`), no se pone a ojo: la gente escribe en tres mensajes.
4. **Audios:** con la clave de OpenAI se transcriben desde el primer día.
5. **El freno ya está conectado; tú lo pruebas y lo explicas.** Todo lo que sale a una persona (respuestas, seguimientos, plantillas, avisos por ManyChat) pasa por `freno.ts`: no repite un mensaje, no manda seguidos sin respuesta, respeta un tope por hora por persona y un **tope por día del total** (`tope_dia_total`, 200 de fábrica). Cuando frena algo raro o llega al tope, **avisa al equipo** por el mismo medio que la derivación (correo o webhook, si están configurados: paso 7) y siempre lo muestra en `/api/agente/salud` y en `/api/agente/control`: nunca falla en silencio. Sin correo ni webhook, la única alerta es la salud: configúralos antes de abrirlo a todos. Cómo funciona y cómo se calibra: `db/FRENO-ENVIOS.md`.
6. **El modo prueba, antes del primer mensaje real.** Viene encendido: el agente solo le contesta a los contactos de prueba y al resto no le responde nada (ni gasta en el modelo). Con la persona, en su navegador:
   - `…/api/agente/control/<CONTROL_TOKEN>` muestra cómo está, en llano. A la persona responsable se lo abres en su navegador **una vez** (`python .agents/skills/construir/scripts/flujos.py control <dirección de la app>`) para que lo guarde en sus favoritos, y otra vez solo si lo pide. El link completo nunca lo escribes en un archivo, un commit, un chat ni un log;
   - `?prueba_agregar=5491112345678` (solo los números) suma un teléfono del equipo (o un id de contacto de ManyChat); `?prueba_quitar=…` lo saca.
7. **Prueba de punta a punta desde un teléfono del equipo** que esté en la lista de prueba, nunca a un cliente. Mira que la respuesta llegue una vez, que el mismo mensaje repetido no salga dos veces, y que desde otro teléfono no conteste.
8. **Abrirlo a todos lo decide el dueño.** Antes, le explicas en llano qué pasa: *"desde ese momento el agente le contesta a todas las personas que escriban al WhatsApp del negocio, y los seguimientos también les salen a todas; el interruptor y el tope del día siguen funcionando, y se puede volver al modo prueba cuando quieras"*. Con su OK, él abre `?modo_prueba=apagar`, lee la misma explicación y confirma con `&confirmo=si`.

## Paso 7. Pasar la charla a una persona
La derivación real son cuatro cosas, y el agente solo dice que derivó si las dos primeras quedaron hechas:
1. **El registro** de la derivación.
2. **El aviso** al equipo (correo por Resend, flujo de n8n o flujo de ManyChat), con evidencia de que salió.
3. **La pausa** del agente: no contesta esa charla y se cancelan sus seguimientos.
4. **El portón:** la etiqueta de ManyChat (`MANYCHAT_ETIQUETA_HUMANO`), condición de la automatización. Se pone después de que salió el mensaje del turno.

La persona del equipo contesta **desde la bandeja de ManyChat**, no desde la app de WhatsApp: desde la app, el agente no se entera y habla encima. Para devolverle la charla al agente, saca la etiqueta y deja una nota de lo que resolvió. Para tomar una charla que el agente no pasó, la persona le pone la misma etiqueta: la pausa de la automatización de ManyChat no frena los seguimientos, la etiqueta sí. Explícaselo al dueño y a su equipo antes de salir en vivo.

## Paso 8. Los seguimientos
Los seguimientos no se programan solos: los programa la herramienta del negocio que deja algo pendiente (la que registra un presupuesto, un pedido o una reserva), con `programarEnvio` de `envios.ts`, diciendo qué texto sale, cuándo, qué tiene que seguir siendo cierto (`datos.requiere`) y qué los cancela (`datos.no_si_ejecuto`). Defínelos con el dueño en el paso 1. Salen de `/api/agente/envios`, con el horario del negocio (`AGENTE_HORARIO`, `AGENTE_HORARIO_DIAS`, `AGENTE_ZONA`): lo que cae afuera se corre a la apertura. Nunca a quien ya compró (`ENVIOS_NO_SI_EJECUTO`), nunca a una charla que atiende una persona, nunca dos veces el mismo. Fuera de las 24 horas desde el último mensaje de la persona, WhatsApp solo deja escribir con una plantilla aprobada por Meta, y cada plantilla se paga (ver "Lo que cobra Meta"). Antes de definir cuántos seguimientos van, estímale al dueño cuánto cuestan por mes.

## Paso 8b. De qué anuncio vino cada charla, y avisarle la venta a Meta
Si el negocio pauta anuncios que llevan a WhatsApp, guía al dueño con `docs/agente/ANUNCIOS-Y-CONVERSIONES.md`: guardar de qué anuncio vino cada charla y, si quiere, avisarle a Meta quién compró (la API de conversiones), para que sus anuncios busquen compradores y no solo gente que escribe. Se hace con su OK, y después de que el agente ya funciona. El freno final (paso 6) frena el bucle aunque el error venga de otro lado: si dispara, se arregla la causa, no se sube el tope.

## Paso 9. Antes de salir en vivo
1. `CHECKLIST-ENTREGA.md` completo, cada ítem con su comando.
2. `scripts/grep-secretos.sh` y `scripts/secretos-reales.mjs` limpios antes de cada subida a GitHub.
3. `docs/SEGURIDAD.md`: el estándar, para leerlo antes y mostrárselo al dueño.
4. La lista de derivación revisada con el dueño.
5. El compromiso del dueño de mirar sus charlas las dos primeras semanas y decir cómo debería haber contestado. Sin eso, el agente no mejora.
6. **La ficha "cómo se apaga"**, en el área Comercial de su sistema, **sin ninguna clave**: la dirección con el lugar de la clave, `…/api/agente/control/<CONTROL_TOKEN, en el .env>`, y quién tiene el link completo en sus favoritos. Apagar todo es abrir ese favorito con `?envios=apagar` al final (no sale nada más, ni respuestas ni seguimientos, sin volver a publicar), y encender es `?envios=encender`. Pausar una sola charla es la etiqueta del portón (paso 7).
7. **El tope del día, calibrado** después de la primera semana real: cerca del doble del día más cargado, con `?tope_dia=<número>`. Se anota con la fecha.

## Paso 9b. Explicarle cómo quedó
Al terminar, explícale al dueño en pocas líneas, sin tecnicismos y sin entrar en detalle, cómo funciona lo que armaste y por qué cada cosa está donde está:
- **ManyChat** recibe los mensajes y tiene la bandeja donde su equipo interviene.
- **n8n** hace de puente entre ManyChat y el agente, y corre los relojes (los mensajes sin responder y los seguimientos), aunque su computadora esté apagada.
- **El agente es una aplicación en su servidor,** no un flujo de n8n, porque así sus reglas se prueban con tests antes de cada cambio y se mantiene mejor.
- **Postgres** guarda las charlas, lo que el agente sabe de cada persona y lo que ejecutó.
- **Qué mejora** respecto de cómo atendía antes, **qué hace solo** y **qué sigue pasando por una persona**.

Con eso, después sabe qué pide cuando quiere cambiar algo.

## Paso 10. Después: mejorarlo con lo real
**Cuando el agente ya atiende gente y algo sale mal, se corrige con el método de `docs/agente/CORREGIR.md`, no con una regla nueva por reclamo.** Léelo antes de la primera corrección: primero se busca qué recibió el modelo y si tenía con qué contestar bien, el arreglo va en uno de cuatro lugares (prompt, dato de una herramienta, control de hechos, texto aprobado), se cuentan las reglas y el caso entra a la batería con su contrario y dos variantes. Si le encargas la corrección a otra sesión, el pedido sale del molde que está al final de ese archivo: una sesión hace lo que dice el pedido, y un pedido que dice "arréglalo" pide un parche.
- Cada corrección del dueño es un renglón (en la lista de derivación, en un texto aprobado, en una herramienta), no un parche suelto.
- **Cada error que aparece en una charla real se suma a la batería** (paso 4b), con esa charla y los datos personales cambiados, antes de arreglarlo. Después del arreglo se corre la batería entera en la simulada (`npm test`): tiene que pasar el caso nuevo y todos los anteriores. La real, según el tipo de cambio (el carril de `docs/agente/CORREGIR.md`).
- Cada mes, pídele charlas nuevas (cinco alcanzan) y súmalas: lo que la gente pregunta cambia.
- Antes de corregir, ubica qué pieza falló: entender (modelo), decidir (regla), la herramienta o la redacción.
- Cuando el dueño marca un error de un tipo, se revisa ese tipo en todas las charlas reales.
- Lo aprendido se anota en `docs/agente/APRENDIDO.md` y en el área Comercial del sistema, con su porqué.
- **Una vez por mes, lo que preguntan los clientes va a Marketing:** un resumen corto de las preguntas, objeciones y palabras que más se repitieron en las charlas (sin datos personales). Si el sistema tiene el área de marketing, se le propone al dueño sumarlo a su contexto (`contexto.md`: los dolores con las palabras del cliente) y como preguntas frecuentes de su página. Con su OK, se puede armar en n8n para que llegue solo.
- Mira la salud todos los días las primeras dos semanas (`python .agents/skills/construir/scripts/flujos.py salud <dirección de la app>`, desde el segundo cerebro: lee `AGENTE_TOKEN` del archivo de claves sin mostrarla; nunca se abre en el navegador), y siempre que algo no cierra: cuenta fallas, mensajes sin responder, derivaciones sin aviso, envíos rechazados y lo del freno (si está apagado, si se llegó al tope del día y qué frenó).
