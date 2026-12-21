# CHECKLIST-ENTREGA: lo que se comprueba antes de abrir el agente a todos

> Dieciséis ítems. Cada uno se comprueba **corriendo el comando o mirando la pantalla que dice**, no "revisando que". Si un
> ítem no pasa, el agente sigue en modo prueba. Si algo queda a propósito fuera de esto, se anota en el área Comercial
> con la condición para cerrarlo (ítem 14). El porqué de cada ítem está en `docs/SEGURIDAD.md`.
>
> Este checklist corre en el sistema del negocio: **ningún comando abre un `.env` ni muestra una clave.** Lo que pide
> una clave se mira en la pantalla de EasyPanel o de n8n, con la persona. `APP` es la dirección de la app
> (`https://…`). En el navegador solo se abre lo que lleva `<CONTROL_TOKEN>` (desde el favorito de la persona); `AGENTE_TOKEN` es de las máquinas y nunca se pega en un navegador.

---

**Antes de empezar: los flujos de n8n, exportados.** Con la herramienta de flujos del sistema (en el segundo cerebro,
`python .agents/skills/construir/scripts/flujos.py listar` y después `exportar <número> <área> <nombre>` de cada flujo del
agente), quedan en la carpeta `flujos/` del área. Los ítems 1, 10 y 16 los revisan sin tocar n8n:
```bash
node scripts/revisar-flujos.mjs <carpeta de los flujos exportados>
```

**1. Todos los webhooks tienen clave.** `revisar-flujos` no muestra ninguna línea `SIN CLAVE`. Si un webhook no la lleva
a propósito (un chat web en una página, que no puede guardar un secreto), va con un tope por IP y anotado en el área.

**2. ManyChat manda la clave.** En ManyChat, el External Request de la automatización tiene el encabezado de la clave
(se mira en la pantalla, con la persona). Y en n8n, una ejecución real del flujo de entrada muestra ese encabezado.
Primero quien llama manda la clave y se comprueba; recién después el webhook la exige: al revés se corta el servicio.

**3. Postgres no se ve desde internet.** En EasyPanel, en el Postgres, la sección de puertos expuestos está vacía.
Y desde la computadora:
```powershell
Test-NetConnection <IP del servidor> -Port 5432
```
Ver: `TcpTestSucceeded : False`. El panel solo no alcanza. El agente no usa Redis (todo lo guarda en Postgres) y no hace
falta instalarlo. Si tu servidor ya tiene un Redis para otra cosa, se comprueba igual, con el puerto 6379.

**4. n8n tiene dueño.** Al abrir la dirección de n8n en una ventana privada pide iniciar sesión, nunca "crear la cuenta
del dueño".

**5. EasyPanel se usa por su dominio con HTTPS**, nunca por `http://<IP>:3000`: por la IP, la clave del panel viaja sin
cifrar. Si se entró alguna vez así, se genera una clave nueva del panel (Settings → API) y se comprueba que la vieja dejó
de funcionar.

**6. Los archivos con claves no se suben.**
```bash
git check-ignore -v .env .env.local
```
Ver: una línea por archivo, con la regla del `.gitignore` que lo tapa.

**7. Búsqueda de secretos, las dos pasadas**, antes de cada subida a GitHub:
```bash
bash scripts/grep-secretos.sh
node scripts/secretos-reales.mjs
```
Ver: `grep-secretos: limpio` y `secretos-reales: limpio` (o "no encontré credenciales locales", si no hay `.env.local`).
La primera busca cosas con forma de secreto; la segunda busca los valores reales. Si aparece algo real, no alcanza con
borrarlo: **se cambia la clave**, porque ya quedó en el historial.

**8. `AGENTE_DEBUG` no está en producción.** En EasyPanel, en las variables del servicio, no aparece o está vacío.

**9. Las direcciones del agente piden su clave.**
```bash
curl -s -o /dev/null -w "%{http_code}\n" "$APP/api/agente/salud/x"
curl -s -o /dev/null -w "%{http_code}\n" "$APP/api/agente/control/x"
```
Ver: `401` en las dos. Un `200` es que cualquiera puede ver o apagar el agente. Un `503` en `control` dice que falta
`CONTROL_TOKEN` o que es igual a `AGENTE_TOKEN`: se genera una propia y se carga. Y que `AGENTE_TOKEN` no abre los controles,
sin pegarla en ningún lado: `npm run test:control-token` en verde. La ficha "cómo se apaga" no lleva ninguna clave
(`…/api/agente/control/<CONTROL_TOKEN, en el .env>` y quién lo tiene en favoritos).

**10. Los flujos guardados no llevan datos reales.** `revisar-flujos` no muestra `DATOS FIJADOS`.

**11. La app llega a la base por adentro.** En EasyPanel, `DATABASE_URL` del servicio apunta al nombre interno del
Postgres, nunca a una IP. Y `AGENTE_ZONA` es la zona horaria del negocio (su nombre IANA, por ejemplo
`America/Mexico_City` o `Europe/Madrid`): con ella el agente sabe qué día y qué hora es, saluda según la hora y manda los
seguimientos en horario. Vacía, toma la de Argentina; mal escrita, también, y `/api/agente/salud` lo dice en sus alertas
(y muestra la zona que está usando en `zona`).

**12. n8n también.** En n8n, si hay una credencial de Postgres, su host es el nombre interno del Postgres.

**13. No quedan flujos de prueba prendidos.** `flujos.py listar` no muestra prendido ningún `PRUEBA · …`.

**14. Lo que queda abierto a propósito tiene fecha de cierre**, anotado en el área Comercial.

**15. Quedó anotado** en el área Comercial: qué se comprobó hoy y dónde vive cada clave (el nombre, nunca el valor).

**16. Todo lo que sale a una persona pasa por el freno.**
```bash
npm run test:freno-envios && npm run test:freno-conectado
node scripts/revisar-flujos.mjs <carpeta de los flujos exportados>
```
Ver:
- los dos tests en verde: un envío bloqueado no llega a ManyChat, uno permitido sí, y no hay otra puerta en la app;
- `revisar-flujos` sin `SEGUNDA PUERTA` ni `REINTENTO`: n8n no manda nada por su cuenta;
- `APP/api/agente/control/<CONTROL_TOKEN>` (el favorito de la persona) dice "Modo prueba" con los teléfonos del equipo, hasta que el dueño diga
  «ábrelo a todos»;
- la prueba desde un teléfono del equipo: el mismo mensaje repetido no sale dos veces, y en `/api/agente/salud` aparece
  en `freno.bloqueados_ultimas_24h`;
- en el área Comercial: el tope del día elegido (y la fecha para calibrarlo con la primera semana), a quién le llegan
  las alertas, y la ficha "cómo se apaga" (`?envios=apagar`).
