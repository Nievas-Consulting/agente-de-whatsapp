# Lo aprendido: qué trae el esqueleto, por qué y dónde vive

> Acompaña a `lib/agente/estandar/`. No se lee de corrido: se consulta antes de tocar el motor y cuando algo falla. Cada pieza
> está aquí porque un agente de este tipo, sin ella, falló con gente real del otro lado. Los errores, uno por uno y con su
> prueba, están en `docs/agente/ERRORES-CONOCIDOS.md`.
>
> **Es también el lugar donde anotas lo que aprende tu agente** (sección "Lo que aprendió este agente", al final), con su
> porqué.

Criterio de lo que entra al esqueleto: **primero el piso de seguridad, después lo más simple que sirva a la mayoría de los
negocios.** Lo que sirve a uno solo entra como **variante** (un parámetro, con su regla de cuándo se usa) o no entra (abajo,
con el motivo).

## Lo que trae el esqueleto

| Pieza | La lección | Dónde vive | El test que la prueba |
|---|---|---|---|
| **La derivación real**: registro (`ag_derivaciones`) + aviso por un `Avisador` con adaptadores (Resend, webhook de n8n, flujo de ManyChat; gana el primero con evidencia) + pausa (`estado='humano'`, se cancelan los envíos) + portón por etiqueta puesto DESPUÉS de que salió el mensaje + reanudación con nota del equipo. Sin aviso, `derivar_a_humano` no queda ejecutada y "te paso con una persona" no sale | Una derivación que es solo una fila en la base no la mira nadie. El portón tiene que fallar cerrado, ponerse al final del turno y avisar una vez por motivo | `derivacion.ts`, `canal-manychat.ts`, `db/005`, `/api/agente/humano` | `tests/estandar-derivacion.mts` |
| **La promesa de contacto sin derivación no sale**: una red sobre lo que dice el agente, armada por la PROMESA (no por el tiempo verbal) y en su voz ("te contactamos") | Un agente que promete que alguien va a escribir, sin que nadie se entere, deja a la persona esperando | `salida.ts` (`promesaSinDerivacion`) | `tests/estandar-salida.mts` |
| **La falla técnica, honesta**: el turno queda `falla`, la persona recibe un aviso UNA vez cada 10 min (sin pedir que reescriba), el mensaje se reintenta por el barrido y al tercer intento se avisa a una persona; `/salud` cuenta todo en la base | Un mensaje que entra de noche y falla se pierde sin que nadie lo sepa. Ningún error se registra solo en un log que nadie lee | `motor.ts`, `entrada.ts` (`fallaDelTurno`, `barrerHuerfanas`), `salud.ts`, `/api/agente/barrido`, `/api/agente/salud` | `tests/estandar-motor.mts`, `tests/estandar-entrada.mts`, `tests/estandar-derivacion.mts` |
| **`success` no es entregado**: el puente informa la entrega (`/api/agente/entrega`); un mensaje rechazado no cuenta como visto y `/salud` muestra lo rechazado y lo sin confirmar | Que el canal acepte un mensaje no prueba que llegó. Un estado escrito antes de la acción no prueba la acción | `estado.ts` (`marcarEntrega`, `resumenMostrado`) | `tests/estandar-confirmacion.mts` |
| **El respaldo nunca pide que escriba de nuevo**: la reescritura nombra la FRASE que frenó; si no alcanza, sale lo comprobado sin ella (re-verificado); si no queda nada, el resumen pendiente o el respaldo que ofrece una persona. Un respaldo suelto no deriva; el segundo seguido, sí | "¿Me lo repites?" después de un error del sistema hace que la persona se vaya | `motor.ts` (la escalera), `verificacion.ts` (`FrenoDeControl`), `salida.ts` (`sinLasFrases`) | `tests/estandar-salida.mts`, `tests/estandar-ejemplo.mts` |
| **El texto roto del modelo se frena**: invisibles barridos; corte en la primera señal objetiva (otro alfabeto, llaves, backticks, escapes); si no queda una oración, se reescribe. Script para medirlo contra los mensajes reales antes de prenderlo | Pasa poco, pero cuando pasa la persona recibe basura. Se mide con los mensajes reales antes de prender el freno, para que no corte de más | `texto-roto.ts`, `scripts/medir-texto-roto.mts` | `tests/estandar-salida.mts` |
| **La repetición en sustancia, conectada al motor**: por oración contra lo ya dicho (raíces, datos con dígitos y negación aparte); el dato pedido por tercera vez; la consigna ofrece una persona con una pregunta | La misma respuesta con dos palabras cambiadas no la ve una comparación literal | `salida.ts` (`repiteEnSustancia`, `datosPedidosDeMas`) | `tests/estandar-salida.mts` |
| **La entrada**: el lector de audios enchufado por defecto (solo los archivos del canal, topes, nunca tira); el sticker y el eco (el mismo cuerpo del mensaje anterior) no se contestan salvo que haya una pregunta nuestra esperando; el `id_evento` estable (nunca un uuid por llegada); el `subscriber_id` en la charla; la espera MEDIDA (`medirEsperaDelCanal`) y con tope | Desde el primer día llegan audios. Un sticker puede llegar como el texto anterior. La gente escribe en tres mensajes seguidos: la espera se mide, no se pone a ojo | `entrada.ts`, `lectores.ts` | `tests/estandar-entrada.mts` |
| **El modelo nombra y el código resuelve**: `resolverPorNombre` (palabra entera manda; varios → se pregunta; antes de "no está", sin calificadores); las herramientas reciben el nombre, nunca un id copiado | Un id copiado por el modelo se equivoca de producto en silencio | `herramientas.ts`, `ejemplo/tienda.ts` | `tests/estandar-ejemplo.mts` |
| **El resumen sale tal cual**: lo arma el código (puede ser async) y el modelo lo pide con `{{resumen}}`; si lo reescribe, no sale | Un modelo que reescribe el resumen puede cambiar un dato (luz cálida por fría) y la persona confirma lo que no pidió | `verificacion.ts`, `motor.ts` | `tests/estandar-confirmacion.mts` |
| **El "sí" confirma lo ÚLTIMO que vio** (también tras un respaldo que mostró el resumen) | Lo que se le ofreció a la persona es estado, no memoria del modelo | `estado.ts` (`resumenMostrado`) | `tests/estandar-confirmacion.mts`, `tests/invariantes.mts` |
| **Una pregunta no confirma**: en `confirmar_operacion` el modelo declara `la_persona`; con `solo_pregunta` se contesta y la operación sigue esperando | Un modelo que no puede decir "solo preguntó" elige lo más parecido, que es confirmar, y registra un pedido que nadie aceptó | `herramientas.ts`, `motor.ts` | `tests/estandar-confirmacion.mts` |
| **"Ya te confirmo"**: el modelo declara `vuelve_la_persona`; la respuesta no pregunta, no pide datos ni repite el resumen | Insistirle a quien dijo que vuelve lo espanta | `salida.ts` (`controlNoInsistir`), `herramientas.ts` | `tests/estandar-salida.mts` |
| **`validarDato`**: el formato del valor al anotarlo | Un dato mal anotado se arrastra a todo lo que sigue | `motor.ts`, `tipos.ts` | `tests/estandar-regresiones.mts` |
| **La consulta declarada como afirmada se ignora** (no se manda a reescribir) | Mandar a reescribir por eso rompía turnos que estaban bien | `verificacion.ts` | `tests/estandar-regresiones.mts` |
| **El tope de la sala en USD** (tokens como red alta) y la variable temporal para un día de rondas | Las pruebas también gastan: sin tope, una ronda larga cuesta más de lo esperado | `sala.ts` | `tests/estandar-sala.mts` |
| **Los toques**: validados contra la charla al salir (`datos.requiere`, contra lo que SALIÓ; fail-closed); no a quien ya compró (`no_si_ejecuto`); horario con corrimiento a la apertura; no se manda tarde (`venceHoras`); la guarda cuenta el texto; `validarAlSalir` propio; el reloj se avanza hasta que sale; `releerManyChat` (portón, consulta caída, alguien más atiende) | Un seguimiento que afirma algo que la charla no dice, o que le llega a quien ya compró o a quien atiende una persona, quema la confianza | `envios.ts`, `horario.ts`, `canal-manychat.ts` | `tests/estandar-envios.mts`, `tests/estandar-derivacion.mts` |
| **El plural y las palabras de más** en `resolverPorNombre` («yerbas», «aceites», «yerba mate»), con reglas del idioma | Un plural no es un sinónimo: es una regla. Sin ella, el agente niega un producto que existe | `herramientas.ts` | `tests/estandar-ejemplo.mts` |
| **«Consulto y te aviso» es promesa**: `PROMESAS_DE_VOLVER`, dentro de `promesaSinDerivacion` (otra consigna: contesta ahora u ofrece una persona) | El agente no puede "consultar": o contesta o pasa la charla | `salida.ts` | `tests/estandar-salida.mts` |
| **El aplazo con una pregunta pegada contesta la pregunta** (protocolo y `vuelve_la_persona`) | "Lo hablo y te aviso, ¿aceptan tarjeta?" tiene una pregunta que contestar | `motor.ts`, `herramientas.ts` | batería real (E23) |
| **La lista de derivación del negocio** («pásamelo / no / contéstalo y avísame» + postura ante la duda): en el prompt y en `derivar_a_humano`, que exige la regla; fuera de la lista no se registra; «contéstalo y avísame» avisa sin pausar | Frases de derivación sueltas en el prompt hacen derivar de más o de menos. Una sola regla, en un solo lugar | `lista-derivacion.ts`, `motor.ts`, `derivacion.ts`, `ejemplo/tienda.ts`; doc `LISTA-DE-DERIVACION.md` | `tests/estandar-derivacion.mts` |
| **No contestar**: el modelo declara `no_contestar` («cierre» o «automatico») con el texto vacío; lo impiden los hechos (confirmación pendiente, un «?» en un cierre, nada dicho antes); turno `callado`, contado en /salud | Contestarle a un contestador automático, o a un "gracias" de cierre con otra pregunta, arma charlas sin fin | `motor.ts` (`porQueNoCalla`), `herramientas.ts`, `salud.ts` | `tests/estandar-salida.mts` |
| **El freno final de envíos**, conectado en la única puerta de salida, con modo prueba, interruptor y tope por día | Un error en cualquier parte (un reloj, un reintento) puede mandarle el mismo mensaje a una persona una vez por minuto. El freno lo para venga de donde venga | `freno.ts`, `db/006`, `/api/agente/control`; doc `db/FRENO-ENVIOS.md` | `tests/freno-envios.mts`, `tests/freno-conectado.mts` |
| **El saludo según la hora lo decide el código**: la franja del día (mañana, tarde, noche) se calcula con la zona horaria del negocio (`AGENTE_ZONA`) y llega a «# Ahora» ya traducida («jueves, 10 de diciembre de 2026, 19:15 · es de tarde: si saludás o te despedís, «buenas tardes»»). Una red sobre el texto del agente cambia el saludo o la despedida de otra franja por el de la hora (conserva mayúsculas y signos; «que tengas (un) buen día» pasa a «que tengas una buena tarde»; «el martes es buen día para retirar» no se toca). Corrige y sigue, nunca frena: queda anotado en `detalle.saludo` | Con la hora exacta en el prompt y una regla escrita, el modelo igual se despide con «buen día» a la tarde o a la noche: no cruza una cosa con la otra. **Lo que depende de un dato que el código ya sabe (la hora, el día) no se le deja al modelo** | `saludo.ts`, `motor.ts` («# Ahora» y la salida, antes de verificar), `tipos.ts` (`saludo`), `proyecto.ts` (`zonaDelProyecto`: la zona de `AGENTE_ZONA`; mal escrita, alerta en `/salud`) | `tests/estandar-saludo.mts` (también con otra zona en el servidor: `TZ=Pacific/Kiritimati npx tsx tests/estandar-saludo.mts`; en PowerShell, `$env:TZ="Pacific/Kiritimati"` antes) |

**Casos borde que también tienen su test** (`tests/estandar-regresiones-1103.mts`): volver a derivar después de reanudar
tiene que avisar; el eco no reescribe un "sí" real; un envío vencido no sale tarde aunque caiga fuera de horario; el portón
no se pone antes del "te paso"; la repetición no marca una oración que suma información; la falla no promete un reintento
en la sala, donde nadie reintenta; el aviso de falla no tapa el resumen; el texto roto no corta «µm» ni rompe los emojis
compuestos.

**Si tu agente NO corre este motor (por ejemplo, un flujo de n8n), hace lo mismo en dos pasos:** (1) **antes de llamar al
modelo**, la franja calculada con la zona horaria del negocio, la misma de `AGENTE_ZONA` (en n8n, lo más seguro es poner
esa zona en la configuración del flujo, *Settings → Timezone*, y usar `$now.hour`; si usas `$env.AGENTE_ZONA`, la variable
tiene que estar también en el servicio de n8n y n8n tiene que dejar leer `$env`, porque si no, sale vacía y n8n usa su zona
sin avisar; nunca la hora del contenedor, que suele estar en UTC), puesta en la línea de la hora del prompt como «· es de tarde: si saludás o te despedís, «buenas
tardes»»; (2) **antes de mandar**, el reemplazo sobre el texto del agente (en n8n, un nodo Code justo antes del envío que
copia `corregirSaludo` de `saludo.ts`: es una función pura, sin dependencias). Una regla más en el prompt no alcanza: es
justo lo que falla.

## Las variantes (un parámetro, con su regla)

| Variante | Default | Cuándo se cambia |
|---|---|---|
| `resumenLiteral: false` | true | Solo si el resumen es largo y se cuenta mejor en prosa, **y** escribes un control que compare cada dato del resumen. Sin ese control vuelve el caso del dato cambiado |
| `DERIVAR_PAUSA=0` (`pausar: false`) | pausa | Un negocio donde el agente sigue atendiendo lo demás mientras una persona resuelve una parte (consultas puntuales que no callan al agente) |
| Portón `modo: "presente_habla"` | `presente_calla` (`atiende_persona`) | Si la cuenta ya usa la etiqueta al revés: presente = la tiene el agente |
| `reanudarVencidas(horas)` | apagado | Solo si el dueño lo pide: el agente vuelve sin saber qué pasó en el medio. Lo contrario también es válido (sin etiqueta por un tiempo = la tomó el equipo) |
| `entreEnviosHoras` | 0 | Un agente que hace seguimientos con cadencia (por ejemplo, uno por día). No en uno con recordatorios del mismo día |
| `venceHoras` | 24 | Más corto si el toque pierde sentido rápido |
| `alfabetos` | `["Latin"]` | Un agente que atiende en otro alfabeto |
| `promesasDeContacto` | `PROMESAS_DE_CONTACTO` | Se SUMAN las de la voz del agente; `false` solo con una red propia que la reemplace |
| `saludo` | 05:00 a 12:59 «buen día», 13:00 a 19:59 «buenas tardes», 20:00 a 04:59 «buenas noches», en la hora del negocio | `{ franjas: [{ nombre, desde, saludo, deseo, variantes? }] }` si el negocio usa otras horas u otros saludos (por ejemplo, «buenos días»); `false` solo si el agente no saluda nunca. La zona no va aquí: es la del negocio, `AGENTE_ZONA` |
| `repeticion: false` | prendida | Solo con una red propia que la reemplace |
| `avisarEnPruebas` | false | Para probar el aviso real desde la sala, a mano y con el destinatario de prueba |
| `AGENTE_ESPERA_SEG` / `AGENTE_ESPERA_TOPE_SEG` | 20 / 120 | Siempre: se mide con `medirEsperaDelCanal` o con las charlas del negocio. Según cómo escribe su gente, puede ir de unos pocos segundos a más de un minuto |

## Lo que el esqueleto NO trae, y por qué

- **Entender a la persona con listas de palabras** (por ejemplo, decidir que un "ok" pelado no se contesta y un "gracias"
  sí). El esqueleto no interpreta a la persona con listas: lo decide el modelo. Lo que sí trae es lo objetivo, el sticker y
  el eco, que se reconocen por el formato del canal.
- **Leer cantidades o productos del texto de la persona antes del modelo.** Es interpretar con reglas, y es de cada
  negocio. El esqueleto pone la restricción en los requisitos de la herramienta ANTES del resumen; si hace falta, el negocio
  suma una consulta que el modelo llama antes de pedir los datos.
- **Reglas que dependen del CRM de cada negocio** (a quién no tocar, releer otros negocios del CRM antes de un envío). El
  esqueleto da el lugar (`releer`, `validarAlSalir`); la regla la escribe cada negocio.
- **Mandar audios y PDF por ManyChat.** El esqueleto manda texto.
- **Ganchos para formatear la respuesta o sumar contexto al turno.** Los usaría un solo negocio; el esqueleto ya tiene
  `respaldo_hecho` y los textos del negocio.

## Lo que el esqueleto todavía no hace (para que lo sepas)

- **Un control genérico de fechas** ("toda fecha del texto salió de una herramienta"), como el de precios del ejemplo.
  Si tu agente da fechas, escribe ese control en el agente del negocio.
- **Confirmar que llegó un aviso por correo**: `entregaDeResend` existe, pero el barrido no lo consulta ni lo muestra en
  `/salud`.
- **Entrada asíncrona.** El esqueleto contesta en el mismo pedido y descarta duplicados por huella durante 60 s: si n8n
  reintentara después de ese tiempo, podría duplicar. Por eso el flujo de n8n responde al toque, espera la respuesta y no
  reintenta (paso 6 de `AGENTS.md`).
- **El costo de la sala con tokens cacheados**: `costoDelUso` (`modelo.ts`) cobra toda la entrada al precio lleno, así que
  el tope de `sala.ts` puede cortar antes de tiempo cuando buena parte de la entrada viene de la caché.
- **Un adjunto que no se pudo leer**: el lector devuelve `null` y se le avisa al modelo (`entrada.ts`), pero falta un test de
  que un audio sin transcribir, después de una pregunta nuestra, no termina en silencio.
- **Lo que ensayas por la puerta del canal queda como charla real.** Un ensayo que entra por `/api/agente/entrada` (y no
  por la sala) crea charlas, turnos y avisos que `/salud` y los números de la semana cuentan como reales. **Los teléfonos
  de prueba también:** el modo prueba decide a quién se le contesta, pero esas charlas no quedan marcadas de prueba. Ensaya
  en la sala (sus charlas nacen de prueba) y, cuando tengas que ensayar por el canal, cuenta aparte esas charlas al leer los
  números. Para separarlas solas, la entrada tendría que marcar de prueba las charlas de los contactos de la lista de prueba
  (código nuevo: todavía no lo hace).
- **Todo estado que calla al agente lleva su invariante y su salida por tiempo.** Una charla derivada queda en
  `estado = 'humano'` (`derivacion.ts`) y solo vuelve cuando el equipo saca la etiqueta o con `reanudarVencidas`. Todavía no
  hay una red que encuentre una charla callada sin una derivación abierta que la explique. La regla, para cualquier estado
  que calle al agente: «callada ⇒ hay algo abierto que la calla», revisada en el barrido o en la salud, con una salida por
  tiempo si no se cumple.
- **Un texto que tiene que decir algo exacto lo escribe el código, no una regla al modelo.** Pedirle al modelo que no
  diga una palabra (por ejemplo, «reservado» antes de que la reserva exista) lo hace cambiar por otra que dice lo mismo
  («apartado», «ya es tuyo»). Si un
  cierre tiene que decir algo fijo, va como texto aprobado (`{{clave}}`) o lo arma una herramienta, como `{{resumen}}`.
- **Un parámetro obligatorio que la persona todavía no decidió obliga al modelo a inventarlo.** Si una herramienta exige,
  por ejemplo, el color o el horario de entrega y la persona todavía no lo eligió, el modelo pone uno para poder llamarla.
  El esqueleto todavía no tiene un parámetro «sin elegir»: en las herramientas de tu negocio, deja opcional lo que la
  persona puede no haber decidido y que el resumen lo diga así («horario de entrega: sin elegir»).
- **Lo que el modelo leyó y no pasó a una herramienta, el estado del turno no lo sabe.** Pedirle que lo declare en un campo
  extra de `responder` (el día, la cantidad que leyó) no alcanzó: con el modelo real casi nunca lo declaró. Si lo pruebas,
  mide con el modelo real cuántos turnos lo declaran antes de que una capa dependa de eso.
- **`/salud` en verde dice que el servicio contesta, no qué versión corre.** Si tu agente lee archivos mientras atiende (una
  guía en `.md`, un catálogo), revisa que el `Dockerfile` los copie a la imagen y que un `.dockerignore` no los excluya: si
  falta uno, el servicio arranca igual, con lo viejo o sin eso, y la salud no lo ve. Lo seguro es un test que lea cada
  archivo que el servicio abre en ejecución contra el `Dockerfile`.
- **El freno se prende mirando un envío real, y conviene probarlo en sombra.** Un freno mal enchufado puede cortar todos
  los envíos sin que la prueba del doble disparo lo vea: el despliegue se cierra cuando un mensaje real llegó al teléfono de
  prueba (paso 6 de `AGENTS.md`), no solo cuando el freno decide bien. `freno.ts` cierra cada envío con lo que contestó el
  canal, y las tres salidas son a propósito: 2xx salió; 4xx no salió (admite un reintento); sin respuesta o 5xx queda
  incierto (pudo haber salido) y el mismo texto no se repite por 7 días. Si cambias la puerta, que siga así: un envío que no salió y
  queda como pendiente bloquea el reintento legítimo, y uno incierto que se reintenta puede llegar dos veces. `freno.ts`
  todavía no tiene un modo
  «en sombra» (anotar qué habría frenado, sin frenar), que sirve para ver los falsos positivos con tráfico real antes de
  frenar de verdad.
- **Dos cortes de día todavía no usan la hora del negocio.** El aviso del freno al equipo cuenta «un aviso por día» con el
  día en UTC (`proyecto.ts`, `puertaDelProyecto`), y el tope de gasto por día de la sala corta el día con la zona de
  Postgres (`sala.ts`). Lo que ve la persona (la fecha y la hora del agente, el saludo y el horario de los envíos) sí usa
  `AGENTE_ZONA`. Si el negocio está lejos de UTC, esos dos cortes caen a otra hora que su medianoche.
- **Abrirlo a todos de golpe es un salto grande.** El esqueleto tiene dos escalones: el modo prueba (solo los teléfonos de
  prueba) y abierto a todos. Falta el del medio: abrirlo a una parte de los contactos nuevos antes que a todos (en ManyChat,
  con un aleatorizador sobre los contactos que se suscribieron después de la fecha de salida), mirar esas charlas y recién
  después abrirlo entero.

## Lo que aprendió este agente

> Aquí anotas cada lección de tu agente que no es solo un caso de la batería: qué pasó (sin datos personales), la causa,
> dónde quedó el arreglo (prompt, dato de una herramienta, control de hechos o texto aprobado) y el caso de la batería que
> lo prueba. El método para llegar ahí está en `docs/agente/CORREGIR.md`.

| Fecha | Qué pasó | La causa | Dónde quedó el arreglo | El caso que lo prueba |
|---|---|---|---|---|
| | | | | |
