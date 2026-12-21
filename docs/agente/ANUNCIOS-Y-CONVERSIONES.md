# De qué anuncio vino cada charla, y avisarle la venta a Meta

Guía para tu sistema. Sirve cuando el negocio pauta anuncios que llevan a WhatsApp ("enviar mensaje") y atiende con ManyChat. Revisada con la documentación oficial de Meta en noviembre de 2026: los menús y lo que permite cada herramienta cambian, así que cada paso se confirma en la documentación de ese día antes de guiar al dueño.

## Para qué sirve
- **Saber de qué anuncio vino cada charla,** y cuál trajo ventas de verdad, no solo mensajes.
- **Avisarle a Meta quién compró** (la API de conversiones): Meta aprende a buscar gente parecida a los que compran, en vez de gente que solo escribe. Así cada peso de pauta rinde más.

Si el sistema tiene el área de marketing con la capacidad de publicidad, esta guía va de la mano con su guía "Medir WhatsApp hasta la venta": lo que se mide aquí alimenta su informe y "Lo que ya probé".

## Lo que se necesita saber antes
- **El código del clic** (`ctwa_clid`): cuando alguien escribe desde un anuncio, Meta manda con el primer mensaje un código único de ese clic. Para avisar una venta por la API de conversiones de mensajería, ese código es obligatorio.
- **La compra lleva moneda y monto.** Y se avisa **una sola vez**: Meta no frena los duplicados en esta conexión.
- **El código del clic es un dato personal:** se guarda solo para esto.

## Paso 1. De qué anuncio vino (siempre, aunque no se avise la venta)
Con ManyChat, se guía al dueño así:
1. **Un punto de entrada por anuncio:** en ManyChat, cada anuncio que lleva a WhatsApp puede tener su propio inicio (un flujo o una etiqueta por anuncio o por campaña). Se confirma en la ayuda de ManyChat de hoy cómo se llama y dónde está.
2. **Que el dato llegue al agente:** el origen (la etiqueta o un campo del contacto con el nombre del anuncio y su ángulo) viaja en lo que n8n le pasa al agente, y se guarda en la charla.
3. **Se prueba:** alguien del equipo hace clic en el anuncio desde su celular, escribe, y se verifica que la charla quedó con su origen.

Con eso, el informe mensual ya puede decir: de cada anuncio, cuántas charlas, cuántos pedidos o reservas registró el agente y cuántas ventas.

## Paso 2. Avisarle la venta a Meta (si el dueño quiere)
Hay tres caminos. Se verifica en la documentación de hoy cuál permite su cuenta, y se usa **el más simple que funcione**:

| Camino | Cómo funciona | Lo que hay que verificar |
|---|---|---|
| **1. Los eventos automáticos de Meta** | Meta lee las charlas que vienen de anuncios y detecta sola un contacto calificado o una compra. El dueño lo activa en Meta Business Suite: Configuración → Cuentas → Cuentas de WhatsApp → "Privacidad y uso compartido de datos", la opción que identifica pedidos y otros eventos en las conversaciones. | Que esté disponible en su país (no lo está en la Unión Europea, Reino Unido, Japón ni Corea del Sur) y que funcione con su número conectado por ManyChat. Sin código, pero Meta decide qué es una compra. |
| **2. La acción de ManyChat** | ManyChat tiene una acción para mandar un evento a la API de conversiones de Meta dentro de un flujo. | En su ayuda de hoy: si funciona en el canal de WhatsApp, qué eventos manda (compra, contacto) y si el monto puede ser el de cada venta o solo uno fijo. Hay usuarios que reportan que la compra con monto variable no funciona. |
| **3. Desde el agente con n8n** | El agente ya registra los pedidos con su monto. Un flujo de n8n, cuando se confirma una venta, le avisa a Meta con el código del clic, la moneda y el monto, y marca que ya avisó. | Que ManyChat entregue el código del clic de cada charla (en su ayuda o con su soporte). Hace falta una clave de Meta con los permisos de eventos de WhatsApp; el dueño la genera guiado y la pega en el servidor, nunca en el chat. |

Detalles del camino 3, según la documentación de Meta (se confirman en https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging):
- El evento va con `action_source` en `business_messaging`, `messaging_channel` en `whatsapp`, el código del clic, y `currency` y `value`.
- Va a un conjunto de datos (dataset) de Meta; se elige al configurarlo.
- Cada venta se avisa una sola vez: la base marca cuáles ya salieron.

## Paso 3. Probar antes de confiar
1. **Una venta de prueba** con el número de alguien del equipo, nunca con un cliente: clic en el anuncio, charla, pedido confirmado.
2. En el **administrador de eventos de Meta** tiene que aparecer la compra, con su moneda y su monto, una sola vez.
3. Recién ahí, si el dueño quiere, se cambia el objetivo de la campaña para que busque compras. Ese cambio hace volver a aprender a la campaña: se le avisa antes.

## Cuidados
- Nada se activa sin el OK del dueño, y la clave de Meta nunca pasa por el chat.
- No se prometen resultados: avisar las ventas ayuda a que Meta aprenda, no garantiza un costo por venta.
- Los datos de los clientes que se le pasan a Meta se usan solo para esto, como dicen las reglas del negocio.
- Se anota en el área Comercial (y en la de marketing, si existe) qué camino se usó, desde cuándo y cómo se prueba.

## Dónde confirmar
- Meta, API de conversiones para mensajería: https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging
- Meta, eventos automáticos: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/automatic-events-api
- ManyChat, integración con la API de conversiones: https://help.manychat.com/hc/en-us/articles/14580897414300-Conversions-API-CAPI-integration
