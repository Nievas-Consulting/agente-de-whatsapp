# Tu agente de WhatsApp

Un agente que atiende el WhatsApp de tu negocio: contesta las consultas con tus datos reales (precios, stock, turnos, condiciones), registra pedidos o reservas cuando la persona confirma, le pasa la charla a alguien de tu equipo cuando hace falta y escribe los seguimientos para que no se pierda ninguna venta.

No arranca de cero. Es un esqueleto probado, con lo que se aprende atendiendo charlas reales: que no prometa lo que no hizo, que no mande dos veces lo mismo, que entienda a quien escribe en tres mensajes seguidos o manda un audio, que avise de verdad cuando pasa una charla a una persona.

## Cómo se arma
No lo construyes tú. Lo construye la inteligencia artificial de tu sistema, guiada por `AGENTS.md`, y te va diciendo qué hacer en cada paso:

1. **Primero lee lo que tu sistema ya sabe** de tu negocio y te pregunta solo lo que falta.
2. **Te hace las preguntas que solo tú puedes contestar:** qué atiende, qué consulta, qué textos van siempre igual, qué te tiene que pasar a ti y cómo se hacen los seguimientos. **Te pide charlas reales de tu WhatsApp** (de 10 a 20, exportadas sin archivos): de ahí salen las preguntas que de verdad llegan, tu tono y los casos con los que se lo prueba. Quedan en tu computadora y no se suben a ningún lado.
3. **Te ayuda a conectar de dónde sale cada dato:** tu CRM, tu tienda, tu agenda, tu planilla o tu sistema de gestión. Te dice dónde ir y qué tocar, y prueba cada conexión antes de usarla.
4. **Arma tu agente** encima del esqueleto.
5. **Lo prueba en una sala de prueba,** antes de que hable con nadie. Ahí lo pruebas tú también. Y arma **la batería de tu negocio**: tus charlas reales, convertidas en pruebas que se corren todas juntas cada vez que se cambia algo. No se conecta a tu WhatsApp con una fallando.
6. **Lo pone en tu servidor y lo conecta a tu WhatsApp** por ManyChat y n8n.
7. **Sale en vivo** cuando tú lo apruebas, y lo mejoran juntos con tus correcciones de las dos primeras semanas.
8. **Si pautas anuncios que llevan a WhatsApp,** te ayuda a saber de qué anuncio vino cada charla y, si quieres, a avisarle a Meta quién compró (la API de conversiones), para que tus anuncios busquen compradores.

## Lo que necesitas
- Tu sistema con su servidor (EasyPanel, n8n y Postgres).
- ManyChat en el plan Pro, con tu número de WhatsApp conectado.
- Una cuenta de OpenAI con saldo: es la inteligencia artificial que responde.
- Para que te pase charlas: un correo de aviso (Resend) o un flujo de n8n.

## Cuánto cuesta usarlo
- **La inteligencia artificial que responde** se paga por uso, aparte del plan de Claude. Tú eliges el modelo: tu sistema te muestra opciones con lo que costaría cada una por mes y cómo le fue a cada una con tus charlas, y te recomienda la más económica que pasa todas las pruebas.
- **Los mensajes de WhatsApp:** cada número tiene 1.000 respuestas por mes sin cargo dentro de las 24 horas; desde la 1.001, Meta cobra cada una. Los seguimientos pasadas las 24 horas (plantillas) se pagan siempre. ManyChat lo descuenta de su saldo de WhatsApp: deja activa la recarga automática.
- **Las pruebas en la sala** tienen un tope de gasto por día.

Antes de cualquier gasto, tu sistema te dice cuánto estima y espera tu OK. Los precios de hoy, en la página de cada proveedor.

## Cómo empezar
Dile a tu sistema: **"armemos mi agente de WhatsApp"**. Copia este repositorio al lado de tus carpetas (`segundo-cerebro` y `negocio`), sin su historial, lo guarda en un repositorio privado tuyo y arranca por el paso 1.
