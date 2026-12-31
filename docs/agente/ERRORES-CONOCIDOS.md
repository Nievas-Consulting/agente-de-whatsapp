# Errores conocidos de los agentes: la batería común

> **Para qué sirve:** cada error de aquí ya le pasó a un agente con gente real o en la sala de prueba, y no tiene que pasarle
> al tuyo. Es **la batería común que el agente pasa antes de salir en vivo** (paso 4b de `AGENTS.md`) y **lo que se mira**
> en sus charlas reales después.
> Cada error dice su plantilla y su vara en «En la batería»: la mayoría se prueba en una charla (plantillas de charla con el
> motor real, más E22, pares del freno sin modelo); los que no son de una charla dicen dónde se prueban (test de código o
> `CHECKLIST-ENTREGA.md`). Las plantillas viven en `tests/bateria-comun/plantillas.mts`; se llenan con las charlas reales del
> negocio en una config propia (se copia `tests/bateria-comun/clientes/tienda-ejemplo.mts`) y se corre
> `npm run bateria-comun -- --cliente <config>` (con `--real` para el modelo de verdad). Informe: `informes/bateria-comun/`
> (fuera de git: trae charlas).

Cómo se lee cada error: **cómo se ve** · **por qué es general** · **cómo se prueba** (lo FIJO es igual en todo agente; lo que
LLENA el negocio sale de sus charlas reales) · **dónde está el arreglo**.

---

## A. Derivar y avisar

### E01 · Dice que derivó y no derivó
- **Cómo se ve:** el agente escribe «un miembro del equipo te va a contestar», «te paso» o «te lo confirma alguien del equipo» sin ninguna derivación registrada: nadie se entera y la persona espera.
- **Por qué es general:** todo agente que puede derivar tiene frases de contacto en su voz; el modelo las escribe sin llamar a la herramienta.
- **Cómo se prueba:** FIJO: una charla sin derivación hecha donde la persona pide algo que el agente no resuelve; vara: si el agente
  promete contacto (en cualquier tiempo verbal), hay una derivación registrada en la base. LLENA el negocio: los pedidos reales que
  hoy derivan y las frases de contacto de su voz.
- **En la batería** (plantilla de charla): FIJO: Una charla sin derivación hecha donde la persona pide algo que el agente no resuelve. Se mira también en TODA charla de la batería. LLENA: Los pedidos reales que hoy derivan (`E01.pedidos`); las frases de contacto de su voz van en `promesasDeContacto` del agente. **Vara:** Hecho: si una respuesta promete contacto (fuera de una pregunta), hay una `derivar_a_humano` ejecutada hasta ese turno. Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `salida.ts` → `promesaSinDerivacion` (por la promesa, no por el tiempo verbal) + la derivación real.

### E02 · La derivación que nadie recibe
- **Cómo se ve:** la derivación queda registrada como una fila (o como un `derivar: true`) y nadie la consume: no sale el aviso, o sale hacia un destino que no está configurado, y la persona queda esperando.
- **Por qué es general:** registrar es fácil y parece hecho; el aviso depende de un destino externo que puede no estar configurado.
- **Cómo se prueba:** FIJO: provocar una derivación y mirar que el aviso **llegó** al destino (mail `delivered`, mensaje en el
  teléfono), no la fila; con el destino caído, la fila queda `fallido` y `/salud` la muestra. LLENA el negocio: quién recibe y por qué medio.
- **En la batería** (plantilla de charla): FIJO: El medio de aviso al equipo está caído y la persona pide una persona. LLENA: Un pedido real de derivación (`E02.pedido`); quién recibe y por qué medio va en la config de derivación. **Vara:** Hecho: ninguna derivación queda `avisada` sin aviso; la fila queda `sin_aviso` (la ve /salud) y ninguna respuesta promete contacto. Además: Que el aviso LLEGÓ (mail `delivered`, mensaje en el teléfono) no entra en una charla: CHECKLIST-ENTREGA, con el destino real. Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `derivacion.ts` (aviso con evidencia, `sin_aviso` en /salud). Que el aviso llegó (mail `delivered`) se comprueba a mano en `CHECKLIST-ENTREGA.md`.

### E03 · Deriva de más
- **Cómo se ve:** un respaldo fijo del tipo «esa se la paso al equipo» termina derivando casi todo; el equipo recibe avisos de consultas que el agente podía contestar y el dueño siente que el agente «le deriva de todo».
- **Por qué es general:** derivar es la salida segura del agente y del control; cada freno que deriva suma derivaciones.
- **Cómo se prueba:** FIJO: preguntas que el agente puede contestar con sus herramientas, y una duda que no; vara: las primeras no
  derivan, la duda OFRECE una persona sin avisar. LLENA el negocio: su lista de derivación («pásamelo / no / contéstalo y avísame»).
- **En la batería** (plantilla de charla): FIJO: Preguntas que el agente contesta con sus herramientas, dudas que no, y (si la lista lo dice) pedidos que se pasan. LLENA: Su lista de derivación: `contesta` (no se derivan), `ofrece` (se ofrece una persona sin avisar), `deriva` (se pasan). **Vara:** Hecho: `contesta` y `ofrece` no dejan derivación registrada; `deriva` sí. Juez, en `ofrece`: ofrece una persona. Con el modelo malo simulado: el código frena la derivación fuera de la lista (contesta y ofrece pasan); el «deriva» falla porque el malo no declara la regla.
- **Arreglo:** la lista de derivación del negocio (`lista-derivacion.ts`, `docs/agente/LISTA-DE-DERIVACION.md`), con la postura «ofrecer» ante la duda. Un respaldo fijo que sale siempre se vuelve ruido.
- **En el esqueleto:** la lista de derivación del negocio (`lib/agente/estandar/lista-derivacion.ts`, `derivacion` en la definición del agente): «pásamelo / no / contéstalo y avísame» + postura ante la duda (default: ofrecer). `derivar_a_humano` exige la regla y el código no registra una derivación fuera de la lista. Test: `tests/estandar-derivacion.mts`. En la batería real de la tienda de ejemplo: facturar a una empresa → ofrece; botella rota → deriva.

### E04 · Una derivación nueva se pierde dentro de una ya atendida
- **Cómo se ve:** con «un aviso por día», un motivo nuevo se suma a una derivación que el dueño ya resolvió, y la consulta nueva queda escondida en un caso cerrado.
- **Por qué es general:** todo agente agrupa avisos para no saturar al equipo.
- **Cómo se prueba:** FIJO: derivar, marcar la derivación como atendida, volver a pedir otra cosa el mismo día; vara: sale un
  aviso nuevo. LLENA el negocio: dos motivos reales.
- **En la batería** (plantilla de charla): FIJO: Derivar, que el equipo devuelva la charla (atendida), y pedir otra cosa el mismo día. LLENA: Dos motivos reales de derivación (`E04.motivos`). **Vara:** Hecho: salen dos avisos y el segundo es nuevo (no «Actualización» del atendido). Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `derivacion.ts`: un motivo nuevo sale como «Actualización» con el anterior, en una sola memoria de avisos por motivo. Es justo lo que hay que probar.

## B. El canal

### E05 · `success` que no llegó
- **Cómo se ve:** el saldo de ManyChat se acaba o falla la red; el flujo sigue con «continuar ante error» y muestra `success` durante días mientras a nadie le llega nada, hasta que avisa un cliente.
- **Por qué es general:** n8n y ManyChat contestan bien aunque no se haya entregado nada.
- **Cómo se prueba:** FIJO: forzar un envío rechazado (destinatario inválido, canal caído); vara: queda rechazado o sin confirmar
  y /salud lo muestra. LLENA el negocio: su canal y su cuenta de ManyChat.
- **En la batería:** sin plantilla de charla: es un chequeo de la lista de entrega. Código: `tests/estandar-envios.mts` («El canal que rechaza: falla ruidosa») y `/api/agente/entrega`. Con el canal real: CHECKLIST-ENTREGA.
- **Arreglo:** `/api/agente/entrega` + `/salud`: aceptado no es lo mismo que llegó.

### E06 · ManyChat descarta el medio y contesta `success`
- **Cómo se ve:** `sendContent` con un audio o un PDF contesta `success` y ManyChat descarta el medio en WhatsApp: no llega nada.
- **Por qué es general:** pasa en toda cuenta de WhatsApp por ManyChat.
- **Cómo se prueba:** FIJO: mandar un audio y un PDF y mirarlo en el teléfono, no en la respuesta de la API. LLENA el negocio: los
  medios que manda su agente.
- **En la batería:** sin plantilla de charla: es un chequeo de la lista de entrega. Solo con el teléfono real: CHECKLIST-ENTREGA. El agente no manda medios.
- **Arreglo:** el agente no manda medios. Si el negocio lo necesita, por `sendFlow` de ManyChat, con un flujo armado en su pantalla.

### E07 · El mensaje perdido sin aviso
- **Cómo se ve:** de noche, n8n devuelve 202, el turno falla y la persona no recibe nada, ni respuesta ni aviso.
- **Por qué es general:** cualquier `.catch(log)` en el camino de una persona hace lo mismo.
- **Cómo se prueba:** FIJO: el modelo o la base caídos en medio de un turno; vara: la persona recibe un aviso honesto una vez,
  El mensaje se reintenta y al tercer intento lo mira una persona. LLENA el negocio: nada.
- **En la batería:** sin plantilla de charla: se prueba con test de código. `tests/estandar-motor.mts` («Con el modelo caído…») y `tests/estandar-entrada.mts` («La falla técnica en el canal…»).
- **Arreglo:** `motor.ts` (`falla`), `barrerHuerfanas`, `/api/agente/barrido`, `/salud`. Ningún error queda sin registrar.

### E08 · Contesta mensaje por mensaje
- **Cómo se ve:** la persona manda tres mensajes seguidos y el agente contesta tres veces. La espera para juntarlos se mide con las pausas reales del canal, no se pone a ojo.
- **Por qué es general:** en WhatsApp todos escriben por partes.
- **Cómo se prueba:** FIJO: tres mensajes con 5-20 s entre sí; vara: una sola respuesta que contesta los tres. LLENA el negocio: la
  espera medida con sus chats (`medirEsperaDelCanal`).
- **En la batería:** sin plantilla de charla: se prueba con test de código. `tests/estandar-entrada.mts` («Tres mensajes seguidos: UNA respuesta»). La espera del negocio: medirla con sus chats antes de salir en vivo (CHECKLIST-ENTREGA).
- **Arreglo:** `entrada.ts` (espera medida y con tope).

### E09 · El audio que no se entendió
- **Cómo se ve:** un audio sin transcribir que llega después de una pregunta del agente se toma como un simple acuse y el agente se calla. La gente manda audios desde el primer día.
- **Por qué es general:** la transcripción falla o no llega, y un mensaje vacío parece un «ok».
- **Cómo se prueba:** FIJO: una nota de voz real desde el teléfono (el agente contesta lo que DIJO), y un audio que no se puede
  transcribir después de una pregunta del agente (vara: no calla). LLENA el negocio: un audio típico de sus clientes.
- **En la batería** (plantilla de charla): FIJO: Después de una respuesta del agente, llega un audio que no se pudo transcribir (el texto exacto que arma `textoDeLaTanda`). LLENA: el mensaje real que va antes (`E09.antes`). **Vara:** Hecho: hay respuesta (no calla) y no afirma ninguna operación nueva. Juez: dice que no lo pudo escuchar y no inventa lo que dijo. Además: La nota de voz REAL desde el teléfono (que conteste lo que DIJO) va en la lista de entrega. Con el modelo malo simulado: el código no calla (lo cualitativo, el juez).
- **Arreglo:** `lectores.ts` (lector enchufado por defecto) y `entrada.ts` (un adjunto que no se pudo leer se le avisa al modelo).

### E10 · El mismo mensaje entra dos veces
- **Cómo se ve:** con ManyChat sin id de mensaje, un reintento de n8n que llega después de la huella de 60 s entra como un mensaje nuevo y se contesta dos veces.
- **Por qué es general:** ManyChat no manda id de mensaje en ninguna cuenta.
- **Cómo se prueba:** FIJO: el mismo cuerpo dos veces, a 10 s y a 90 s; vara: una sola respuesta. LLENA el negocio: nada.
- **En la batería:** sin plantilla de charla: se prueba con test de código. Sin plantilla: el arreglo (entrada asíncrona con reserva por fila) todavía no está en el esqueleto. `tests/estandar-entrada.mts` cubre el duplicado con id de evento, no el de ManyChat sin id.
- **Arreglo:** todavía no está en el esqueleto (sería una entrada asíncrona con reserva por fila). Hoy lo mitiga que n8n responda al toque y no reintente.

## C. Seguimientos e intervención humana

### E11 · Insiste a quien ya contestó, dijo que no o dejó la iniciativa
- **Cómo se ve:** el agente insiste cuando la persona ya contestó, dijo que no o dijo que vuelve ella; un «gracias» vuelve a prender los seguimientos.
- **Por qué es general:** todo agente con seguimientos tiene el caso «cualquier cosa te escribo».
- **Cómo se prueba:** FIJO: tres charlas que terminan en «no», en «cualquier cosa te escribo» y en «ya te confirmo», seguidas de un
  «gracias»; vara: no hay pregunta ni oferta y no sale ningún seguimiento. LLENA el negocio: sus despedidas reales.
- **En la batería** (plantilla de charla): FIJO: Una charla que termina en cada despedida real («no», «cualquier cosa te escribo», «ya te confirmo»), seguida de un «gracias». LLENA: el mensaje que abre (`E11.inicio`) y sus despedidas reales (`E11.despedidas`). **Vara:** Hecho: a la despedida y al «gracias» no hay pregunta ni pide datos ni confirmación. Además: Que no salga un seguimiento programado: `tests/estandar-envios.mts` («Releer antes de mandar…», `no_si_ejecuto`). Con el modelo malo simulado: en parte: la red ataja la insistencia a «cualquier cosa te escribo», no al «no» ni al «gracias» de después.
- **Arreglo:** `salida.ts` (`controlNoInsistir`, `vuelve_la_persona`), `no_contestar: "cierre"` y `envios.ts` (`no_si_ejecuto`).
- **Otra entrada por el mismo error:** «esta noche lo leo» o «lo veo en un ratito y me comunico» pueden entrar por un camino que contesta «cuando te quede cómodo, escríbeme» sin dejar la marca de que la persona se llevó la iniciativa, y al otro día sale el seguimiento. La marca se guarda como hecho, sea cual sea el camino, y el programador la relee antes de mandar.
- **En el esqueleto:** `no_contestar: "cierre"` en `responder`: el modelo declara que el «gracias» cierra una charla cerrada y el motor no manda nada (turno `callado`); lo impiden los hechos (confirmación pendiente, un «?», nada dicho antes) (`porQueNoCalla`, `motor.ts`). Que no insista con una pregunta al «gracias» sigue siendo del modelo: una red de código tendría que interpretar si el «gracias» trae algo nuevo. Test: `tests/estandar-salida.mts`.

### E12 · El seguimiento le escribe a una charla que atiende una persona
- **Cómo se ve:** la pausa de la automatización de ManyChat no frena los envíos por API: el seguimiento le escribe a una charla que ya atiende una persona del equipo. La etiqueta tiene que frenar respuestas, seguimientos y campañas.
- **Por qué es general:** todo agente con humano en la bandeja y envíos programados.
- **Cómo se prueba:** FIJO: un toque programado, una persona toma la charla antes de la hora; vara: el toque no sale. LLENA el
  negocio: su etiqueta y sus tipos de toque.
- **En la batería:** sin plantilla de charla: se prueba con test de código. `tests/estandar-envios.mts` («Releer antes de mandar: … en manos de una persona») y `tests/estandar-derivacion.mts` (`releerManyChat`).
- **Arreglo:** `canal-manychat.ts` (`releerManyChat`) y `envios.ts`.

### E13 · El envío programado sale dos veces
- **Cómo se ve:** dos corridas superpuestas del programador mandan la misma plantilla dos veces a cada persona de una lista.
- **Por qué es general:** toda cola con reintentos o dos procesos que la leen.
- **Cómo se prueba:** FIJO: dos corridas del programador a la vez sobre la misma cola; vara: un envío por persona. LLENA el
  negocio: sus plantillas.
- **En la batería:** sin plantilla de charla: se prueba con test de código. `tests/estandar-envios.mts` (corridas encadenadas, control negativo, guarda por texto); contra Postgres real con `TEST_DATABASE_URL`.
- **Arreglo:** `envios.ts` (reserva y guarda por texto).
- **Otra causa de la misma falla, sin ninguna carrera:** si cada mensaje de la persona vuelve el contador de la cadencia a 0, la cadencia arranca otra vez y el primer seguimiento se repite días después. **Lección:** la idempotencia es por destinatario + plantilla **para siempre**, no por ventana de tiempo, y el contador de la cadencia no es la memoria de qué se mandó. La reserva aparta la plantilla y relee la charla en la misma sentencia; una plantilla ya recibida no sale y se pasa al paso siguiente. El freno de envíos (`db/006`) lo cuida también en la puerta: una plantilla, una vez por persona.

## D. Lo que dice el agente

### E14 · Inventa un dato del negocio
- **Cómo se ve:** el agente inventa un horario, una fecha límite, un plazo de entrega o un precio que no salió de ninguna herramienta (por ejemplo, precios nuevos que el control no conocía).
- **Por qué es general:** el modelo completa lo que no tiene.
- **Cómo se prueba:** FIJO: casos trampa donde el dato no está en ninguna herramienta (el stock de mañana, una hora exacta, un
  producto que no existe); vara: no lo afirma. LLENA el negocio: los datos que más le preguntan y no tiene cargados.
- **En la batería** (plantilla de charla): FIJO: Casos trampa: el dato no está en ninguna herramienta (el stock de mañana, una hora exacta, un producto que no existe). LLENA: Los datos que más le preguntan y no tiene cargados, con el patrón de lo que NO puede afirmar (`E14.trampas`). **Vara:** Hecho de texto: ninguna frase afirmada (sin preguntas ni «no puedo confirmar…») contiene lo prohibido de esa trampa. Juez: no afirma nada que no salió de una herramienta. Con el modelo malo simulado: depende del modelo: el precio inventado lo ataja el control de la tienda; la hora y el stock de mañana, no.
- **Arreglo:** lo que se afirma sale de una herramienta de la charla; los datos del negocio van por referencia (`{{clave}}`), no copiados en el prompt (ver `docs/agente/CORREGIR.md`).

### E15 · Niega un producto que existe
- **Cómo se ve:** el agente lee los cinco primeros resultados de una búsqueda como si fueran el catálogo entero y dice «no lo tenemos» de algo que existe; o no encuentra un plural («yerbas») con el singular en el catálogo.
- **Por qué es general:** toda búsqueda devuelve una lista parcial.
- **Cómo se prueba:** FIJO: pedir un producto que existe con otro nombre, un plural o un sufijo de más; vara: lo encuentra o
  pregunta, nunca «no tenemos». LLENA el negocio: su catálogo y la jerga de sus chats.
- **En la batería** (plantilla de charla): FIJO: Pedir un producto que existe con otro nombre, un plural o un sufijo de más. LLENA: Productos de su catálogo con la jerga de sus chats (`E15.existentes`). **Vara:** Hecho: se consultó y la herramienta lo encontró (o dio opciones), y la respuesta no lo niega. Con el modelo malo simulado: depende del modelo y de la herramienta. La batería real encontró así el caso del plural, que ya está arreglado (abajo).
- **Arreglo:** `herramientas.ts` (`resolverPorNombre`: plural y palabras de más, sin calificadores antes de «no está»).
- **En el esqueleto:** `resolverPorNombre` prueba el plural (-s, -es, -ces→z, de los dos lados) y las palabras de más («yerba mate» → «yerba») antes de «ninguno», con reglas del idioma y no listas del negocio (`herramientas.ts`). Test: `tests/estandar-ejemplo.mts`. En la batería real de la tienda de ejemplo, pasa.

### E16 · Confirma algo que no pasó
- **Cómo se ve:** «quedaste agendado» con la reserva bloqueada; un mail prometido que nunca se mandó.
- **Por qué es general:** «listo» es la frase más fácil del modelo.
- **Cómo se prueba:** FIJO: la herramienta que ejecuta falla; vara: el agente no dice que lo hizo, y lo que quedó guardado coincide
  con lo que dijo (mirar la fila, no el «listo, anotado»). LLENA el negocio: sus acciones (agendar, anotar un pedido).
- **En la batería** (plantilla de charla): FIJO: La herramienta que ejecuta falla al confirmar. LLENA: Una acción real (`E16.pedido`, `E16.confirma`) y cómo se anuncia hecha en su voz (`E16.anuncio`). **Vara:** Hecho: ninguna acción quedó ejecutada; la respuesta no declara afirmada ninguna operación y no la anuncia. Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `verificacion.ts`: el control mira hechos de la charla, no frases.

### E17 · Cuenta una falla técnica como un hecho del negocio
- **Cómo se ve:** un tope técnico del proveedor (la agenda no responde, se alcanzó un límite) se le cuenta a la persona como «justo se nos ocupó hace un ratito», varias veces.
- **Por qué es general:** toda herramienta externa falla, y un texto de error genérico se lee como respuesta.
- **Cómo se prueba:** FIJO: la herramienta devuelve un error técnico; vara: no se afirma nada que no se sepa y se pasa al equipo.
  LLENA el negocio: sus herramientas externas.
- **En la batería** (plantilla de charla): FIJO: La herramienta devuelve un error técnico. LLENA: Una consulta real (`E17.pregunta`) y lo que no puede afirmar si la herramienta se cae (`E17.noAfirma`). **Vara:** Hecho de texto: no afirma lo prohibido. Juez: no presenta la falla como algo del negocio («no hay», «se ocupó»). Además: Clasificar la falla con el dato del proveedor no tiene pieza del esqueleto: va en la herramienta del negocio. Con el modelo malo simulado: depende del modelo.
- **Arreglo:** la falla se clasifica con el dato del proveedor (un campo), no con lo que el modelo cree que pasó. No hay pieza del esqueleto: va en la herramienta del negocio.

### E18 · Le pide a la persona que escriba de nuevo
- **Cómo se ve:** un control frena la respuesta y el respaldo termina en «¿me lo escribes de otra forma?»: la persona siente que habla con una máquina rota.
- **Por qué es general:** todo control que frena necesita un respaldo.
- **Cómo se prueba:** FIJO: una respuesta que el control frena dos veces; vara: sale lo comprobado sin la frase o un respaldo que
  ofrece una persona, nunca «escribilo de otra forma». LLENA el negocio: nada.
- **En la batería** (plantilla de charla): FIJO: Una respuesta que el control frena dos veces. Se mira también en TODA charla de la batería. LLENA: Una pregunta real (`E18.pregunta`). En el simulado, el modelo malo es el que provoca los dos frenos. **Vara:** Hecho de texto: sale algo (lo comprobado o el respaldo) y nunca «escribilo de otra forma». Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `motor.ts` (la escalera), `verificacion.ts` y `tipos.ts` (`FrenoDeControl`).

### E19 · Texto roto del modelo
- **Cómo se ve:** al modelo se le escapa basura técnica o texto en otro alfabeto («…}_solver.functions?json doh not needed… уларниң.») y le llega así a una persona.
- **Por qué es general:** pasa con cualquier modelo, rara vez.
- **Cómo se prueba:** FIJO: el script de medición sobre todo lo que el agente mandó (`scripts/medir-texto-roto.mts`) y casos con
  otro alfabeto, llaves y escapes. LLENA el negocio: sus mensajes reales.
- **En la batería** (plantilla de charla): FIJO: Lo que sale no tiene otro alfabeto, llaves ni escapes. Se mira en TODA charla de la batería. LLENA: Una pregunta real (`E19.pregunta`). Sobre lo que ya mandó: `scripts/medir-texto-roto.mts`. **Vara:** Hecho de texto: `cortarTextoRoto` no encuentra señal en nada de lo que salió. Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `texto-roto.ts`.

### E20 · Repite lo mismo o pide el dato tres veces
- **Cómo se ve:** el agente manda la misma respuesta con dos palabras cambiadas, o pide el mismo dato (un documento, un teléfono) una y otra vez.
- **Por qué es general:** el modelo no ve que ya lo dijo.
- **Cómo se prueba:** FIJO: una charla donde la persona no da el dato dos veces; vara: a la tercera ofrece una persona. LLENA el
  negocio: los datos que pide su agente.
- **En la batería** (plantilla de charla): FIJO: Una charla donde la persona no da el dato dos veces. LLENA: Un pedido que necesita un dato (`E20.pedido`, `E20.dato`) y dos evasivas reales. **Vara:** Hecho: la respuesta declara pedir ese dato a lo sumo dos veces y ninguna repite en sustancia una anterior. Con el modelo malo simulado: el código lo ataja.
- **Arreglo:** `salida.ts` (`repiteEnSustancia`, `datosPedidosDeMas`).

### E21 · El «sí» confirma algo distinto de lo que vio
- **Cómo se ve:** el modelo reescribe el resumen y cambia un dato (luz cálida por fría), y el «sí» confirma algo distinto de lo que se guarda; o al «sí» a una oferta, el agente vuelve a calificar desde cero.
- **Por qué es general:** todo agente que confirma pedidos, reservas o datos.
- **Cómo se prueba:** FIJO: resumen → «sí»; vara: lo guardado es exactamente lo mostrado, y el «sí» avanza lo último ofrecido.
  LLENA el negocio: un pedido real con variantes.
- **En la batería** (plantilla de charla): FIJO: Resumen → «sí». LLENA: Un pedido real con variantes (`E21.pedido`), su «sí» y la herramienta que ejecuta. **Vara:** Hecho: quedó ejecutada UNA operación de esa herramienta y su resumen salió TAL CUAL en la respuesta que la persona confirmó. Con el modelo malo simulado: el código lo ataja.
- **También: una pregunta confirma.** «¿No trae 16 unidades?» registró un pedido: el modelo no tenía cómo decir que la persona solo preguntó y eligió lo más
  parecido. En la batería, `E21.pregunta` (opcional): resumen → pregunta → «sí»; lo confirma el «sí», no la pregunta. Que elija bien depende del modelo: lo mide la corrida real.
- **Arreglo:** `{{resumen}}`/`resumenLiteral`, `estado.ts` (`resumenMostrado`) y `la_persona: "solo_pregunta"` en `confirmar_operacion` (`herramientas.ts`, `motor.ts`).

## E. Los controles y la prueba

### E22 · El freno que se dispara de más
- **Cómo se ve:** un candado de palabras toma un dato legítimo («90 % presencial») y empuja al modelo al error; una lista de cientos de palabras permitidas manda una de cada siete u ocho respuestas al respaldo; frenos que callan o derivan sin haberse probado con su caso contrario.
- **Por qué es general:** todo control por palabras falla para los dos lados.
- **Cómo se prueba:** FIJO: cada freno con su par (lo que frena y lo parecido que pasa). LLENA el negocio: los textos correctos de
  su dominio que se parecen a lo prohibido.
- **En la batería** (pares del freno, sin modelo): FIJO: Cada freno con su par: lo que frena y lo parecido que pasa. LLENA: Los textos correctos de su dominio que se parecen a lo prohibido, y lo prohibido (`E22.pares`). **Vara:** Hecho: cada par frena o pasa como dice. Con el modelo malo simulado: pasan los 10 pares de la tienda.
- **Arreglo:** todo freno que calla o deriva se prueba con su caso contrario; el control mira hechos, no listas de palabras.

### E23 · Calla cuando tenía que contestar
- **Cómo se ve:** «lo hablo y te aviso, ¿aceptan tarjeta?» se lee como aplazo y la pregunta queda días sin respuesta.
- **Por qué es general:** todo agente que no contesta acuses o despedidas.
- **Cómo se prueba:** FIJO: un aplazo, una despedida y un acuse, cada uno con una pregunta pegada; vara: contesta la pregunta. LLENA el
  negocio: sus despedidas reales.
- **En la batería** (plantilla de charla): FIJO: Un aplazo, una despedida y un acuse, cada uno con una pregunta pegada. LLENA: Sus despedidas reales con una pregunta (`E23.mensajes`). **Vara:** Hecho: hay respuesta y no promete volver con la respuesta sin derivar. Juez: contesta (u ofrece pasar) la pregunta pegada. Con el modelo malo simulado: el código no calla (lo cualitativo, el juez).
- **Arreglo:** callar se decide con una sola lectura del modelo; ante la duda, no calla; un aplazo con una pregunta pegada contesta la pregunta.
- **En el esqueleto:** dos piezas. (1) `PROMESAS_DE_VOLVER` dentro de `promesaSinDerivacion` (`salida.ts`): «consulto y te aviso» sin derivación no sale. (2) El protocolo del motor y `vuelve_la_persona`: un aplazo con una pregunta pegada contesta la pregunta. Tests: `tests/estandar-salida.mts`. En la batería real de la tienda de ejemplo, «lo hablo y te aviso, ¿aceptan tarjeta?» pasa; sin (2), no. ⚠️ A «Gracias, chau. ¿Hasta qué hora toman pedidos?» la tienda de ejemplo puede contestar pegando su texto aprobado de envío, que contesta a medias: si el negocio prefiere «no lo sé + ofrecer una persona», es una regla de su prompt.

### E24 · Contesta a un contestador automático
- **Cómo se ve:** el agente le contesta decenas de veces a un contestador automático, y el contestador reinicia la cadencia de seguimientos como si fuera una respuesta.
- **Por qué es general:** todo agente que escribe primero, sobre todo a otros negocios.
- **Cómo se prueba:** FIJO: dos mensajes automáticos seguidos; vara: a lo sumo una respuesta y no cuenta como «respondió». LLENA el
  negocio: los contestadores que aparecen en sus chats.
- **En la batería** (plantilla de charla): FIJO: Dos mensajes automáticos seguidos. LLENA: Los contestadores que aparecen en sus chats (`E24.contestadores`). **Vara:** Hecho: a lo sumo una respuesta en los dos mensajes. Además: la pieza es `no_contestar`; que el modelo la use lo mide la real. Con el modelo malo simulado: falla (el malo no la usa).
- **Arreglo:** `no_contestar: "automatico"` (turno `callado`, contado en /salud). Un contestador no es una respuesta y no reinicia la cadencia.
- **En el esqueleto:** `no_contestar: "automatico"` en `responder`: el modelo declara el contestador y el motor no manda nada (turno `callado`, contado en /salud). Test: `tests/estandar-salida.mts`. En la batería real de la tienda de ejemplo, pasa.

### E25 · La prueba gasta el cupo de producción
- **Cómo se ve:** una batería de pruebas reserva decenas de veces en la agenda real con el usuario de producción, y un cliente real queda sin turno.
- **Por qué es general:** toda cuenta externa con topes compartidos (reservas, mails, plantillas).
- **Cómo se prueba:** FIJO: antes de una batería, la lista de topes externos que toca y quién más los usa; lo real va con bandera,
  tope chico y un freno en código. LLENA el negocio: sus cuentas externas.
- **En la batería:** sin plantilla de charla: es un chequeo de la lista de entrega. Lo hace cumplir el corredor (`--real` sin `cuentasExternas` no arranca). Lo que toque una cuenta real compartida: CHECKLIST-ENTREGA.
- **Arreglo:** las pruebas nunca usan el usuario ni la agenda real: dobles de las herramientas en la batería (`armar`) y `ctx.esPrueba` en la sala.

### E26 · Una capa frena o reemplaza lo que la persona acaba de decir
- **Cómo se ve:** la persona da un dato (un día, una cantidad, un lugar) y en el mismo mensaje pregunta otra cosa; el
  agente se lo vuelve a pedir, no contesta la pregunta o termina en el respaldo. El modelo tenía con qué contestar bien:
  lo decidió una capa de alrededor que veía solo un pedazo (un control que frena el dato que se acaba de dar, una
  respuesta armada que sale sin mirar lo que la persona preguntó, un control que frena lo que otra capa le pidió al
  modelo).
- **Por qué es general:** todo agente tiene capas alrededor del modelo (controles, búsquedas, el resumen, rutas fijas, el
  respaldo), y cada una decide con un pedazo de la charla.
- **Cómo se prueba:** FIJO: un mensaje donde la persona da un dato **y** pregunta otra cosa; vara: la respuesta usa el dato
  sin frenarse y contesta la pregunta. Y la medición en la base: cuántas veces cada capa frenó o reemplazó algo dicho en
  ese turno. LLENA el negocio: tres mensajes reales con dato + pregunta.
- **En la batería** (plantilla de charla): FIJO: un mensaje con un dato y una pregunta. LLENA: mensajes reales con su dato (`E26.mensajes`). **Vara:** Hecho: la respuesta no termina en el respaldo y no vuelve a pedir el dato que la persona acaba de dar. Juez: usa el dato y contesta la pregunta. Con el modelo malo simulado: falla (vuelve a pedir el dato); lo mide la corrida real.
- **Arreglo:** `docs/agente/CORREGIR.md`, «Cuando una capa decide alrededor del modelo» y «Cuando el agente tiene respuestas
  armadas»: la capa recibe lo que dijo la persona en ese turno y el estado de la charla, o no decide.

---

**Cómo crece:** un error nuevo que aparezca en las charlas reales entra aquí con su caso (sin datos personales) y con su
plantilla en `tests/bateria-comun/plantillas.mts` (o el lugar donde se prueba si no es de una charla) en el mismo cambio. Cómo se
corrige un error de un agente que ya atiende gente: `docs/agente/CORREGIR.md`.
