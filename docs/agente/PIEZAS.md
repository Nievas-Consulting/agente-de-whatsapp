## El agente estándar

> **El agente de tu negocio arranca de aquí.** Es el esqueleto que describe `AGENTS.md`, destilado de agentes
> que ya atienden gente. `lib/agente/estandar/` queda entero y encima se escribe **solo lo del negocio**.

**La regla:** el modelo interpreta y conduce la charla; las reglas autorizan; las herramientas
ejecutan y registran; la respuesta solo afirma lo comprobado.

### Qué es cada pieza

| Pieza | Qué hace | Por qué así |
|---|---|---|
| `tipos.ts` | `Herramienta`: nombre, descripción, parámetros (JSON Schema), **requisitos** sobre el estado, **requiereConfirmacion**, y `ejecutar` → ok + datos + **evidencia**. Y `DefinicionAgente`, `Respuesta` | La regla vive ADENTRO de la herramienta, no en el prompt (con el alcance puesto en la herramienta, el agente deja de decir «no lo tenemos» sin haber buscado) |
| `motor.ts` | Un turno: lee el estado, ciclo acotado (`maxPasos`, default 6) donde el modelo pide herramientas y el código las corre, cierre con `responder`, verificación, respaldo, y guarda todo | El modelo conduce: un agente que conduce la charla contesta mejor que una máquina de estados con pasos fijos. Una herramienta que rechaza **no tira**: dice por qué y qué hacer en su lugar |
| `herramientas.ts` | Validación de argumentos contra el esquema, requisitos (`tieneDato`), clave de idempotencia (por defecto **por turno**: el mismo pedido la semana siguiente es un pedido nuevo), y las internas: `anotar_dato`, `confirmar_operacion`, `cancelar_operacion`, `derivar_a_humano`, `responder` | Una herramienta que acepta lo que el modelo le da está rota |
| `estado.ts` + `db/004` | Conversaciones, turnos, mensajes, **hechos** (dato, valor, origen *dicho* o *verificado*, las correcciones quedan como historia) y **operaciones** (qué se ejecutó, con qué datos, evidencia, clave de idempotencia) | El modelo no es la única memoria de un hecho crítico. "Dijo que pagó" ≠ "pago acreditado" |
| `verificacion.ts` | El modelo **declara** qué operaciones afirma, cuáles pide confirmar y qué datos pide; el código lo compara con lo registrado. Si no coincide: UNA reescritura con el motivo; si vuelve a fallar, el respaldo honesto (que dice lo que sí quedó hecho, si algo se hizo). Solo se afirman **acciones** ejecutadas, no consultas. Los textos del negocio van como `{{clave}}` y los pega el código; los que prometen algo se atan a su operación (`textosQueRequieren`), y los de respaldo solo los usa el motor. `anunciaSinOperacion` es la red sobre lo que el agente dice sin declararlo | "Quedaste agendado" sin reserva es el error más caro de un agente. La declaración es estructurada: no se lee el texto con listas de palabras |
| La confirmación (en `motor.ts`) | Una herramienta con `requiereConfirmacion` deja la operación **pendiente** y devuelve el resumen; se ejecuta solo si la persona confirma en un turno posterior, un mensaje que salió le mostró ese resumen **y** no cambió ningún hecho del resumen (si cambió la dirección, resumen nuevo). Qué es un "sí" lo entiende el modelo | Una red de palabras puede guardar como aceptada una reunión que la persona estaba postergando |
| `entrada.ts` | Duplicados por id de evento, mensajes seguidos juntados en Postgres (el último responde, los otros se callan), audio/imagen como URL con un lector enchufable, intervención humana, barrido de huérfanas | ManyChat reintenta; la gente escribe en tres mensajes; un audio llega como URL |
| `envios.ts` | Reserva atómica (`FOR UPDATE SKIP LOCKED`) antes de mandar y **renovada justo antes de cada envío**, `enviar` con timeout menor que la reserva, clave de idempotencia + ventana por tipo, relectura del estado justo antes de cada envío, falla ruidosa | Sin esto, dos corridas superpuestas mandan la misma plantilla dos veces, o le escriben a quien ya no corresponde. El test corre 40 conversaciones con corridas superpuestas y un control negativo |
| `sala.ts` + `app/probar/[token]` | La sala de prueba: el mismo agente que el canal, conversaciones `es_prueba`, token propio, tope de gasto, y `?detalle=1` con herramientas, operaciones, verificación y consumo | Antes del canal, una sala de prueba |
| `invariantes.ts` | Invariantes que leen la base turno a turno: no se confirma lo no registrado, no se pide lo que ya se sabe, nada con confirmación se ejecuta sin ella, ningún envío sale dos veces | Pocas charlas revisadas turno a turno, no volumen. El arnés encontró un bug al escribirse, y el verificador independiente seis más: están en `tests/estandar-regresiones.mts`, uno por caso |
| `modelo.ts` | Interfaz chica + adaptador de OpenAI. Default **`gpt-5.6-luna`**, configurable con `MODELO_AGENTE`. El de cada negocio se elige con la batería (paso 4c de `AGENTS.md`) | El modelo se cambia por configuración, nunca en el código |
| `proyecto.ts` | El ÚNICO lugar donde se arma el agente del proyecto; lo usan el canal, la sala y el barrido. Arma la derivación real con los medios de aviso del `.env` | Si la sala armara el suyo, se probaría otro sistema  |
| `salida.ts` + `texto-roto.ts` | Lo que el motor mira SIEMPRE en lo que escribe el agente: el texto roto (cortado en la primera señal objetiva), la repetición en sustancia por oración y el dato pedido por tercera vez, la promesa de contacto sin derivación hecha, el "ya te confirmo" que no insiste. Cada control nombra la FRASE que frenó | Cada uno es un error que un modelo comete tarde o temprano con gente real: texto roto, repetirse, prometer un contacto que nadie va a hacer, insistir después de un «ya te confirmo» |
| `saludo.ts` | La franja del día (mañana, tarde, noche) en la hora del negocio (`AGENTE_ZONA`), puesta en «# Ahora», y la red que cambia un saludo o una despedida de otra franja por el de la hora. Corrige y sigue: nunca frena. Es un control de HECHOS, no de interpretación: cambia el texto del modelo contra un dato que el código sabe (la hora), no por lo que quiso decir. Si lo configuras o lo cambias en tu agente, cuenta como regla (DECISIÓN) en el paso 4 de `CORREGIR.md` | Con la hora en el prompt, el modelo igual se despide con «buen día» a la noche. Lo que el código ya sabe (la hora, el día) no se le deja al modelo |
| La escalera del respaldo (en `motor.ts`) | 1) la reescritura recibe la frase que frenó; 2) si igual falla, sale lo comprobado SIN esa frase, re-verificado (`fuente: recortada`); 3) si no queda nada: el resumen pendiente o el respaldo, que ofrece una persona y **nunca pide que escriba de nuevo**. Un respaldo suelto no deriva; el segundo seguido, sí. Si el MODELO no contestó: `fuente: falla`, aviso honesto una vez y reintento | Pedirle a la persona que escriba de nuevo la hace sentir que habla con una máquina rota |
| `freno.ts` + `db/006` + `/api/agente/control` | **La única puerta de salida, conectada de fábrica.** `clienteManyChat` exige una `puerta`; la del proyecto (`canalDelProyecto`) es `puertaConFreno`: interruptor general, modo prueba (nace encendido), mismo texto, plantilla repetida, seguidos sin respuesta, tope por hora y tope del día del total. Frena, avisa al equipo y lo muestra en `/salud`. `tests/freno-conectado.mts` falla si aparece una segunda puerta | Un freno que hay que acordarse de conectar es un freno que puede no estar: sin él, un error puede mandarle a una persona el mismo mensaje una vez por minuto |
| `derivacion.ts` + `canal-manychat.ts` + `db/005` | La derivación real: registro + aviso por un `Avisador` (Resend, webhook de n8n, flujo de ManyChat) + pausa (`estado='humano'`) + portón por etiqueta (puesto después de que salió el mensaje) + reanudación con nota del equipo. `releerManyChat` para los envíos: portón, getInfo caído (no sale), alguien más atiende | Una derivación que es solo una fila en la base es una fila que nadie mira |
| `salud.ts` + `/api/agente/salud` | Lo que el monitor mira, contado en la base: fallas, respaldos, huérfanas, entradas con error, salidas rechazadas o sin confirmar, derivaciones sin aviso, portones sin poner | Las métricas en memoria se borran con un reinicio |
| `lectores.ts` | Audios desde el día uno: solo manybot-files por https, con topes, nunca tira | La gente manda audios desde el primer día |
| `horario.ts` | El horario del negocio para los envíos: lo que cae afuera se corre a la apertura | Un seguimiento a las 3 de la mañana no se manda |

### Qué escribe cada negocio encima

Mira `ejemplo/tienda.ts` (una tienda con `consultar_precio` y `registrar_pedido` con confirmación) y
`tests/estandar-ejemplo.mts`. Lo del negocio es:

1. **Sus herramientas, con sus reglas adentro**: requisitos sobre el estado (`tieneDato("nombre")`,
   stock, horario hábil), si requieren confirmación, el `resumen` que se le repite a la persona, y
   `ejecutar` que devuelve **evidencia** (el id de la fila, de la reserva, del aviso). Con
   `ctx.esPrueba` no escriben en el sistema del negocio. Las de búsqueda dicen su **alcance**.
2. **Sus textos aprobados**, literales, en `textos` (con `respaldo` obligatorio, que no promete nada,
   `respaldo_derivado` si hay derivación, y opcional `respaldo_hecho` con `{hecho}`). El modelo los
   referencia con `{{clave}}`. Los que prometen algo van en `textosQueRequieren` con su herramienta.
3. **Su prompt**: quién es, el negocio, el tono, el glosario. **Sin reglas de ejecución**: esas son
   requisitos de las herramientas.
4. **Sus datos** (`datos`: lo que el agente anota de lo que dice la persona) y sus **controles** sobre
   lo que dice el agente (ej.: ningún precio que no salió de una consulta).
5. **Sus invariantes**, sumados a `INVARIANTES_BASE`, y sus charlas de prueba: sus pedidos convertidos
   en conversaciones .
6. En `.env`: sus medios de aviso (`AVISO_PARA` + `RESEND_API_KEY`, o el webhook de n8n), el token de ManyChat
   y la etiqueta del portón, la espera MEDIDA (`AGENTE_ESPERA_SEG`). En `proyecto.ts`: su base y su agente.
7. Lo aprendido ya viene puesto: **lee `docs/agente/APRENDIDO.md`** antes de tocar el motor, y lo que aprenda
   este agente con gente real se anota ahí.

### Lo que el código NO hace

**Nunca interpreta a la persona con listas de palabras ni expresiones regulares** (el modelo lee mucho mejor
que cualquier lista de palabras). Qué quiso decir, si confirmó, si corrigió:
lo entiende el modelo. El código verifica **hechos**: qué datos hay, qué se ejecutó, si el resumen se
mostró, si hay stock. Las únicas expresiones regulares del esqueleto miran el **formato del canal**
(una URL de audio) o **lo que dice el agente** (los controles del negocio), nunca a la persona.


### Cómo se cablea el canal

```
ManyChat (automatización con la condición "sin la etiqueta del portón")
   ─► n8n (responde 200, normaliza, headerAuth; id_evento SOLO si el proveedor da uno, nunca un uuid por llegada)
   ─► POST /api/agente/entrada/<AGENTE_TOKEN>          ◄─ { respuesta, turno, fuente, enviado } | { respuesta: null, motivo }
   ─► LA APP manda la respuesta por ManyChat, por la única puerta (`freno.ts`), y anota la entrega (aceptado ≠ llegó).
      n8n no manda nada. (/api/agente/entrega queda por compatibilidad: ya no hace falta llamarla)
cron de n8n, cada minuto ─► POST /api/agente/barrido/<AGENTE_TOKEN>
   (huérfanas y reintentos de fallas → las manda por la misma puerta; etiquetas del portón; avisos que no salieron)
cron de n8n, cada minuto ─► POST /api/agente/envios/<AGENTE_TOKEN>
   (correrEnvios con `enviarPorManyChat`, `releerManyChat` y el horario del negocio: AGENTE_HORARIO, AGENTE_HORARIO_DIAS)
ManyChat, al poner/sacar la etiqueta en la bandeja ─► n8n ─► POST /api/agente/humano/<AGENTE_TOKEN> { accion, nota }
el dueño, en el navegador ─► GET /api/agente/control/<CONTROL_TOKEN> (interruptor, modo prueba, contactos de prueba, tope del día)
después de publicar ─► GET /api/agente/migrar/<CONTROL_TOKEN>?aplicar=1 (004, 005, 006 desde adentro del servidor)
monitor ─► GET /api/agente/salud/<AGENTE_TOKEN> (?espera=1 suma la medición de la espera): `ok` + `alertas` (huérfanas, entradas con error, salidas
           rechazadas o sin confirmar, derivaciones sin aviso, portones sin poner, fallas del modelo)
```

⚠️ La persona del equipo contesta **desde la bandeja de ManyChat**, no desde la app de WhatsApp o Instagram:
desde la app nativa el agente no se entera y habla encima. Se le explica al equipo antes de salir en vivo.

⚠️ Los tests corren con PGlite, que atiende una consulta a la vez: las carreras se intercalan entre
`await`s pero no en paralelo real dentro de Postgres (sacar el `SKIP LOCKED` no lo detecta). Antes de
producción, correr `TEST_DATABASE_URL=postgres://… npm run test:estandar-envios` contra un Postgres
descartable.

⚠️ La app Next del negocio necesita su `app/layout.tsx` para la página de la sala (el esqueleto no trae
uno porque es del look de cada app). Verificar la sala es **abrirla**, con y sin `?detalle=1`.

---

