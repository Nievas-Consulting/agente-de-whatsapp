# Cómo se corrige el agente cuando ya atiende gente (el método, en una página)

> Para quien corrige el agente cuando ya habla con personas reales: la inteligencia artificial de tu sistema (Claude Code,
> Codex u otra), guiada por `AGENTS.md` (paso 10). Vale para cualquier canal: WhatsApp, Instagram, Messenger o web.
> Todo cambio de comportamiento lo decide el dueño: el método dice **cómo** se corrige, no **qué** se cambia.

## La idea en tres líneas

- **Un reclamo es un caso, no una regla nueva.** Cada regla que se suma para tapar un error choca con otra, y al tiempo el
  agente falla por los cruces entre reglas, no por lo que entiende.
- **Primero se busca la causa:** casi siempre el modelo no tenía con qué contestar bien (le faltaba un dato, una instrucción
  vieja lo empujaba o un control frenó lo correcto).
- **Se arregla una vez por causa.** Si tres reclamos tienen la misma causa, es una sola corrección.

## Por qué hace falta escribirlo

Cuando un agente se corrige todos los días, con apuro y con reclamos nuevos cada mañana, el método se cae solo, sin que
nadie decida dejarlo: sumar una regla por reclamo hace crecer el agente sin arreglarlo. Las reglas suben semana a semana, las
fallas reales no bajan, y muchas son variantes de errores ya «arreglados» (se tapa un camino y al otro día el mismo error sale
por otro). Pasa por cuatro grietas, y se abren en cualquier agente:

1. **El pedido pedía el parche.** «Reprodúcelo con un test sobre esa charla y arréglalo»: quien corrige hace lo que dice el
   pedido. Por eso todo pedido de corrección sale del molde de abajo.
2. **La puerta de atrás.** Se contaban las reglas de decisión, que casi no crecían; lo que crecía era código anotado como
   «control» que borraba, cambiaba o callaba lo que escribió el modelo según lo que decía. Eso también es decisión.
3. **La batería se dejó de alimentar.** Cada corrección armaba un test sobre la charla exacta, que pasa por construcción y
   no dice si el modelo, con el contexto bien dado, lo hacía solo.
4. **El contador se informaba pero no frenaba.** El total de reglas tiene que ser una vara, no un dato.

## Los pasos, por cada reclamo

1. **Mira qué recibió el modelo en ese turno:** el contexto, qué devolvió cada herramienta, qué escribió y qué frenó el
   control (en la sala, con `?detalle=1`; en producción, en el registro de la charla en Postgres). Responde: **¿tenía con
   qué decir lo correcto?** Si lo tenía y eligió otra cosa, la causa está en cómo le das las instrucciones o las herramientas.
2. **¿Ya lo viste?** Búscalo en la batería de este negocio (`tests/bateria-comun/clientes/<negocio>.mts`) y en
   `docs/agente/ERRORES-CONOCIDOS.md`, la lista de errores conocidos que trae el proyecto (cada uno con su código, E01 a E26).
   Si es una variante de algo «arreglado», el arreglo anterior fue un parche: se corrige la causa y se saca el parche.
   **Si la batería del negocio todavía no existe** (el proyecto trae solo `tienda-ejemplo.mts`, que es de juguete), se arma
   ahora, antes de corregir: se copia `tests/bateria-comun/clientes/tienda-ejemplo.mts` con el nombre del negocio y se
   completan `cliente`, `armar` (el agente del negocio con dobles de sus herramientas, nunca su tienda ni su base real),
   `llenado` (mensajes reales de sus charlas, con los datos personales cambiados), `contexto` y `cuentasExternas`. El detalle,
   en `AGENTS.md`, paso 4b. `simulado` y `esperadoSimulado` conviene dejarlos tal como vienen: si se borran, la simulada marca «falla» en casi todo y deja de decir si el arnés quedó bien armado. Se comprueba con la
   simulada, que es gratis: `npm run bateria-comun -- --cliente tests/bateria-comun/clientes/<negocio>.mts`. En la simulada
   el modelo hace los errores a propósito, así que es normal que algunas plantillas digan «falla»: lo que importa es que
   corra entera; lo que vale es la corrida real (paso 6).
   Dos causas que se repiten y conviene mirar aquí: **dos piezas que leen el mismo turno con definiciones distintas** (una
   decide que el mensaje cierra la charla y otra que trae una pregunta) se contradicen hasta que comparten una sola
   definición; y **cuando el dueño cambia una regla, se saca lo que empujaba a la vieja en todas las rutas** (el prompt, los
   textos aprobados, los ejemplos, los controles), no solo donde apareció el reclamo.
3. **Elige dónde va el arreglo.** Hay cuatro lugares, en este orden de preferencia:
   1. el prompt del negocio (una regla dicha como intención, no como «si dice X, contesta Y»);
   2. el dato que devuelve una herramienta (que traiga lo que el modelo necesitaba);
   3. un control de **hechos** en código (montos, la cuenta, un texto aprobado, una promesa sin su registro);
   4. un texto aprobado por el dueño.
   **Nunca** listas de palabras para entender a la persona, ni filtros que borran o cambian lo que escribió el modelo por
   lo que dice.
4. **Cuenta lo que agregas.** Cada regla en código del agente del negocio (sus controles, invariantes y requisitos de
   herramientas) es HECHO (verifica un dato contra su fuente), DECISIÓN (decide qué hacer o qué decir) u OPERACIÓN (tiempos,
   reintentos, topes). **Lo que borra, reescribe o calla la salida del modelo por su contenido es DECISIÓN**, aunque viva
   en código. Una corrección que sube el total saca otra regla o escribe por qué no puede ir al prompt o al dato.
5. **Suma el caso a la batería del negocio:** la charla real (con los datos personales cambiados), **su contrario** (lo que
   no tiene que cambiar) y **dos variantes** del mismo tipo de error dichas de otra forma. Van en el `llenado` de la plantilla
   del error que corresponde (por ejemplo, un dato inventado en `E14`, una derivación de más en `E03`, con su contrario en
   `contesta`; un freno que corta de más, en los pares de `E22`). Si el error no entra en ninguna plantilla, la batería no
   tiene lugar para él: la charla, su contrario y las variantes se anotan en tu registro de pruebas a mano
   (`PROBAR-A-MANO.plantilla.md`) y se corren en la sala antes de cada cambio. Un test sobre la charla exacta puede sumarse,
   pero no alcanza: pasa por construcción.
6. **Prueba primero lo que no gasta** (`npm test` y la batería simulada) y después el modelo real **solo en lo tocado**,
   con 3 corridas por caso y el OK del dueño para el gasto. La real la corre la persona en su terminal, con su clave en
   `.env.local` (como en el paso 4b de `AGENTS.md`):
   `npm run bateria-comun -- --cliente tests/bateria-comun/clientes/<negocio>.mts --real --sin-juez --clave .env.local --solo E14,E03`
   (con los códigos de las plantillas que tocaste). Una mejora vista en
   una sola corrida no cuenta. Al final, una vez, lo que pide el carril de abajo para ese tipo de cambio: `npm test` con la
   batería simulada entera siempre (tiene que pasar el caso nuevo y todos los anteriores), y la batería real entera solo si
   tocaste el esqueleto, el control de hechos entero o el prompt general.
7. **Que lo revise otro.** Una sesión que no hizo el cambio lo revisa **contra este archivo**, no solo contra el pedido:
   ¿se buscó la causa?, ¿el arreglo está en el lugar correcto?, ¿el caso y sus variantes entraron?, ¿subió el total de
   reglas? Clasifica cada hallazgo en grave o menor; solo un grave vuelve a trabajo.

## Cuando el agente tiene respuestas armadas

Una respuesta armada es un texto fijo, un pase a una persona o una orden al modelo que se dispara sola cuando el agente
lee algo en el mensaje (un texto aprobado, el resumen, el respaldo, una ruta fija). Cada una da por hecho algo de la
charla. Si nadie escribe qué da por hecho, la misma regla junta un parche detrás de otro sin arreglarse nunca.

1. **Antes de decidir que algo es un error, lee las reglas del negocio** (sus textos aprobados, su lista de derivación,
   lo que tiene cargado en sus herramientas). Lo que parece dudoso suele ser una regla del negocio que no se cumplió.
2. **Cuenta cuántas correcciones ya tocaron la misma regla.** Con 3 o más, no va otro parche: se reescribe lo que la
   regla da por hecho.
3. **Todo arreglo nombra la condición que se rompió** («no había propuesta», «no nombró un lugar»). Después se buscan,
   entre todas las respuestas armadas, las otras que tampoco la comprueban. La condición se escribe una vez, sobre datos
   del turno, y se comprueba en un solo punto. Si no se cumple, la respuesta armada no sale y el modelo recibe el hecho
   en claro.
4. **Mide en la base antes y después:** por cada respuesta armada, cuántas veces salió sin su condición. Es una consulta
   a Postgres: no gasta modelo. Antes de corregir dice cuánto pesa; después, si bajó, y queda como chequeo periódico.

## Cuando una capa decide alrededor del modelo

**La regla:** toda capa que decide alrededor del modelo (un control, la búsqueda de un producto o de una zona, el armado
del resumen, una ruta fija, un texto armado, el respaldo) recibe lo que dijo la persona en ESE turno y el estado de la
charla, o no decide.

**Por qué:** muchas veces el modelo tenía con qué contestar bien y lo decidió una capa que veía solo un pedazo. Por
ejemplo: un control que frena un dato (un día, una cantidad) que la persona dio en ese mismo mensaje; un control que
frena lo que otra capa le pidió al modelo (confirmar una dirección); una cuenta que se traba con una opción que el
producto no tiene; una búsqueda que lee mal una dirección. Es pariente de las respuestas armadas (arriba): las dos dan
por hecho algo de la charla que nunca comprueban.

**Cómo se audita:**
1. **Una tabla de las capas del agente:** qué puede hacer cada una (frenar, reemplazar, completar), con qué datos
   decide, si ve el mensaje de la persona de ese turno y el estado de la charla, y qué da por hecho.
2. **En la base:** cuántas veces cada capa frenó o reemplazó algo que la persona dijo en ese turno, y cuántas de esas
   terminaron en el respaldo.
3. **El arreglo le da a la capa el dato que le falta**, no otra excepción. Si no puede tenerlo, no decide: le pasa el
   hecho al modelo.
4. **Todo motivo de freno trae una salida verdadera.** Un motivo que el modelo no puede cumplir («resuélvelo con la
   persona» cuando no hay nada que resolver) termina en el respaldo en el segundo intento.
5. **La revisión comprueba que el caso pase por la línea cambiada:** un arreglo puede «andar» en las corridas solo porque
   el modelo varía.

## El ritmo

- **Los reclamos del día se juntan** y se agrupan por causa antes de corregir. No es más lento: leer el registro de un turno
  lleva minutos, y una causa común ahorra varias correcciones.
- **Los menores** (tono, una palabra) van juntos en una tanda corta, con la prueba acotada a lo que tocan.
- **Dos números por semana:** fallas graves cada 10 charlas y total de reglas. Si los dos suben juntos, se para de corregir
  caso por caso y se busca la causa común (o se rediseña la parte que más reglas acumula).
- **Lo aprendido** se anota en `docs/agente/APRENDIDO.md` y en el área Comercial del sistema, con su porqué.

## Qué pruebas lleva cada corrección (el carril)

Cada tipo de cambio lleva sus pruebas, ni más ni menos. Un pedido que no lo dice hace que la sesión pruebe de más o de
menos: un cambio de una pantalla que corre la batería entera del agente, y encima la revisión la repite, tarda horas y
gasta sin necesidad. **La sesión hace lo que dice el pedido: si el pedido no dice qué pruebas van, o dice de más, el
carril no sirve.**

| El cambio toca… | Pruebas | Revisión |
|---|---|---|
| **Algo que no es el agente** (una pantalla, la sala, los controles, un texto que el modelo no lee) | los tests de lo que tocaste + que compile (`npm run build`) + verlo andando en el celular y en la computadora. **Nada del agente:** ni batería ni modelo real. Meta: 30 minutos o menos | una pasada: las mismas pruebas y la pantalla andando |
| **Una corrección puntual del agente** (un caso real que falló) | caso + contrario + dos variantes (paso 5); mientras trabajas, solo los tests del archivo tocado; al final, **una** corrida de `npm test` (trae la batería simulada entera) y el modelo real **solo en lo tocado** (`--solo <códigos>`), con tope de gasto | una pasada corta contra lo real; si marca un grave, la segunda mira **solo eso** |
| **El esqueleto (`lib/agente/estandar/`), el control de hechos entero o el prompt general** | ahí sí la batería real completa, **una vez**, la corre quien hizo el cambio | no la repite: corre lo tocado y vuelve a la completa solo si sospecha algo concreto |

Dos reglas que valen siempre: **la batería real completa la corre una sola sesión**, nunca quien corrige y quien revisa
las dos; y **el pedido dice en qué fila está el cambio** (la última línea del molde de abajo). Si un cambio de una fila
chica toca algo de una fila más grande, se sube de fila diciéndolo.

Si tu proyecto escribió su propio carril (en su `CLAUDE.md` o `AGENTS.md`), **ese manda en cuánto se corre** (qué
pruebas, cuántas llamadas, qué tope). **No manda en qué entra a la batería:** eso es siempre el caso, su contrario y dos
variantes (paso 5). Un carril que dice «caso + una variante» se lee así: eso es lo que se CORRE en la tanda; a la
batería entran los cuatro.

## El molde del pedido (para encargarle la corrección a una sesión)

Cópialo y complétalo. El pedido es la mitad del método: una sesión hace lo que dice el pedido.

```
Corrección del agente de <negocio> · reclamos del <fecha>
Sigue docs/agente/CORREGIR.md. Por cada punto:
- Qué pasó: <charla, turno, lo que dijo la persona, lo que contestó el agente, lo que tenía que pasar>.
- Antes de tocar nada: qué recibió el modelo y si tenía con qué contestar bien. Escríbelo.
- ¿Es variante de algo ya arreglado (batería del negocio o ERRORES-CONOCIDOS.md)? Si sí, corrige la causa y saca el parche viejo.
- Dónde va el arreglo (prompt, dato de una herramienta, control de hechos, texto aprobado) y por qué ahí.
- Caso + contrario + dos variantes a la batería del negocio.
Si dos puntos tienen la misma causa, es una sola corrección.
Al cerrar: reglas antes y después por tipo (si sube, cuál sacaste o por qué no se pudo), npm test y la batería simulada,
el modelo real solo en lo tocado (3 corridas), y una revisión de otra sesión contra CORREGIR.md.
Tiempo: <meta>. Gasto: <tope en USD>. Lo que no se toca: <lo que decidió el dueño>.
Carril: <no es el agente | corrección puntual | esqueleto o prompt general> → pruebas: <las de esa fila de CORREGIR.md, nombradas>.
```
