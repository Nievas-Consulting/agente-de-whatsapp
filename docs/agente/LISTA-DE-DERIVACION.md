# La lista de derivación del cliente

> Código: `lib/agente/estandar/lista-derivacion.ts`. Test: `tests/estandar-derivacion.mts` («La lista de derivación
> del cliente»). Por qué existe: sin una lista, el agente deriva lo que debería ofrecer (E03: derivó «¿me pueden
> facturar a nombre de una empresa?» en vez de ofrecer una persona), y las frases de derivación sueltas por el prompt
> se contradicen entre sí.

## Qué es

**Una sola regla, en un solo lugar:** cuándo el agente pasa una charla a una persona del equipo. Vive en la
definición del agente del cliente (`derivacion`), no repartida en frases por el prompt.

Cada fila es un tema, como lo diría el cliente, con una de tres salidas:

| Salida | Qué hace el agente | Qué pasa en el sistema |
|---|---|---|
| **«pásamelo»** (`pasamelo`) | Le dice que lo pasa a una persona | Se registra la derivación, se avisa al equipo y la charla se **pausa** (la atiende una persona) |
| **«no»** (`no`) | Lo contesta él (con sus herramientas, o diciendo que no lo sabe) | Nada. No se deriva |
| **«contéstalo y avísame»** (`contestalo_y_avisame`) | Contesta él | Se registra y se avisa al equipo, **sin pausar**: la charla sigue con el agente | <!-- texto-hablado: nombre en el código -->

Y una **postura ante la duda** (lo que no está en la lista), que elige el cliente:

- `ofrecer` (**la de fábrica**): el agente dice lo que sabe y **pregunta** si quiere que lo vea una persona. Si dice que sí, deriva.
- `pasamelo`: lo pasa directo.
- `no`: contesta con lo que sabe, sin ofrecer.

**Pedir una persona se pasa siempre**, lo escriba o no el cliente (y aceptar el ofrecimiento cuenta como pedirla).

## Quién decide qué

- **El modelo entiende** qué tema trae la persona y lo declara: `derivar_a_humano` recibe la `regla` de la lista.
- **El código mira hechos:** que esa regla exista y qué salida tiene. Una derivación sin regla, con una regla
  inventada o con una regla «no» **no se registra ni se avisa**; el modelo recibe por qué y qué hacer en su lugar
  (la postura ante la duda). No hay listas de palabras para adivinar el tema.
- El **respaldo del motor** (dos turnos seguidos sin poder contestar) deriva sin pasar por la lista: no es el modelo
  el que deriva, es el sistema que no pudo.

## El ejemplo (la tienda de ejemplo, `lib/agente/estandar/ejemplo/tienda.ts`)

```ts
derivacion: {
  anteLaDuda: "ofrecer",
  reglas: [
    { tema: "un reclamo por un pedido o un producto que llegó mal", salida: "pasamelo" },
    { tema: "un cobro mal hecho, un reintegro o dar de baja una cuenta", salida: "pasamelo" },
    { tema: "un pedido grande para un comercio o un comedor (precio especial)", salida: "contestalo_y_avisame", // texto-hablado: nombre en el código
      nota: "Pásale los precios de lista y cuéntale que el equipo lo mira para hacerle precio" },
    { tema: "precios, stock, envíos y pedidos comunes", salida: "no", nota: "Lo resolvés con tus herramientas" },
    { tema: "horarios exactos de entrega o reposiciones futuras", salida: "no", nota: "Di que no lo sabes; no lo inventes" },
  ],
},
```

Con esa lista, en la batería real: «¿cuánto sale la yerba?» → contesta; «¿me pueden facturar a nombre de
una empresa?» (no está) → «No tengo esa información. ¿Quieres que lo vea una persona del equipo?»; «me llegó el
aceite con la botella rota» → deriva.

## Cómo se arma para un cliente

1. **La primera versión sale del relevamiento** (paso 1 de `AGENTS.md`): de sus charlas reales, qué pasa hoy a una
   persona, qué no, y qué quiere enterarse sin soltar la charla. Se escribe con las palabras del cliente.
2. Se prueba con la **batería común** (`E03` en la config del cliente: `contesta`, `ofrece`, `deriva` con mensajes reales).
3. **Cuando ya atiende gente, la llena el dueño:** cuando algo se derivó de más o de menos, lo dice y se agrega una
   fila. La edita tu sistema, a pedido del dueño, en el archivo del agente (un cambio guardado en git, con la fecha y
   quién lo pidió anotados en el área Comercial).
4. `validarLista(lista)` en el test del cliente: un tema repetido, vacío o una salida que no existe fallan ahí.

## Lo que no hace

- No reemplaza al prompt del negocio: el prompt no habla de derivar; la lista es lo único que lo hace.
- No interpreta a la persona: eso es del modelo. Si el modelo elige una regla equivocada que existe, el código no lo
  ve (lo miden la batería y la revisión de las charlas reales).
- «Contéstalo y avísame» deja una derivación HECHA en la charla: desde ahí la red de promesas (`promesaSinDerivacion`) deja
  pasar «el equipo te escribe» (es verdad: el equipo recibió el aviso). Si el cliente no quiere que se lo prometa, va en la
  `nota` de esa regla.
- Un agente sin `derivacion` deriva libre, sin lista. Todo agente nuevo la trae.
