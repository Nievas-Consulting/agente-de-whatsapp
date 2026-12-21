# Plantilla · `PROBAR-A-MANO.md`

> Se copia en el proyecto como `PROBAR-A-MANO.md` y se reescribe entero en cada ronda de pruebas.
> **Lo que se reutiliza es el formato, no los casos**: los casos salen de lo que cambió esta
> semana en ESE proyecto.

---

## Por qué existe este documento

**La prueba a mano encuentra lo que la evaluación automática no ve.** Una sola sesión del dueño
escribiéndole al sistema publicado suele encontrar errores que decenas de casos automáticos no
vieron, y sigue encontrando cosas las semanas siguientes.

Las causas son estructurales, así que se repiten en cualquier proyecto:

- **El arnés no espera entre mensajes.** Una persona sí. Todo lo que se recalcula con el paso
  del tiempo (disponibilidad, vencimientos, ventanas de atención) solo falla cuando alguien
  tarda dos minutos en contestar.
- **El arnés escribe como un test, no como una persona.** Nadie escribe "hola" solo y espera.
  Nadie manda "tenfo todo" con un error de tipeo. Es común que ningún caso automático arranque
  con un saludo pelado, y que **ese sea el primer error que aparece probando a mano**.
- **El juez mira criterios; una persona mira cómo se siente.** Un mensaje puede cumplir todo
  y leerse como un formulario.

> **Automático y a mano no se reemplazan: miden cosas distintas.** El automático cubre
> volumen y regresiones; el manual cubre lo que solo se nota conversando.

---

## Reglas de la plantilla

1. **Un caso prueba UNA cosa que cambió**, y se dice cuál. Si no cambió nada, no es un caso:
   es relleno que hace que la próxima tanda no se lea.
2. **El mensaje a enviar va textual y en bloque de cita**, listo para copiar y pegar. Si hay
   que redactarlo, se prueba otra cosa.
3. **"Qué mirar" es observable**, no una intención. "Que reaccione antes de preguntar" se
   puede verificar; "que suene natural" no le sirve a nadie.
4. **"Si sale mal" pide el mensaje textual.** Un "no me gustó cómo quedó" no permite
   encontrar la causa; el texto exacto sí.
5. **Se marca lo que solo puede verificar el cliente** (que llegue un mail, que suene un
   teléfono, que aparezca en un panel ajeno). Si no se marca, nadie lo prueba y se descubre
   en producción.
6. **Se avisa qué está con datos provisorios**, para que no lo reporte como bug.
7. **Cuántos casos:** entre 4 y 7. Más de eso no se prueba entero y lo último queda sin mirar.

---

## Plantilla

```markdown
# <N> casos para probar <lo que sea> a mano

> Para <quién> · actualizado el **<AAAA-MM-DD>**.
>
> Cada uno prueba **algo que cambió desde tu última ronda**. Debajo de cada uno dice qué
> mirar, y qué contarme si sale mal: el detalle exacto es lo que permite encontrar la causa.

⚠️ **<El paso previo que invalida todo si falta.>** Ej: aprieta Deploy antes de empezar:
todo está en `main` pero producción sigue con el código de ayer.

Dónde probar: `<url o canal>`

---

## 1 · <Qué prueba, en una línea, en lenguaje de la persona>

**<Por qué importa este caso y qué cambió.>** Una o dos líneas. Si es lo más importante de la
tanda, decilo.

> `<el mensaje exacto que hay que mandar>`

**Qué mirar:** <lo observable. Si son varias cosas, numeralas.>

Así tendría que verse:

> *"<un ejemplo de respuesta buena>"*

**Si sale mal:** <las señales concretas de que falló.> Copiame el mensaje textual.

---

## 2 · <…>

…

---

## Lo que NO se está probando en esta tanda

<Lo que quedó afuera y por qué. Sin esto, un silencio se lee como "está bien".>

## Lo que solo puedes verificar tú

<El mail que tiene que llegar, la notificación, lo que pasa en el panel del cliente.>

## Datos provisorios

<Qué está cargado como provisorio y por lo tanto no es el valor real.>
```

---

## Cómo se usa en el ciclo

Se escribe **al terminar una tanda de cambios y antes de pedirle al cliente que pruebe**. El
orden importa: primero lo prueba quien conduce el proyecto con esta guía, se arregla lo que
salga, y recién después va al cliente. Que el cliente encuentre un bug obvio quema el gate de
la Etapa 7 más que demorarlo un día.

Cada hallazgo que aparece probando a mano se anota en `log/decisiones.md` del proyecto. Los
que son de código se suman a los tests y a `docs/agente/APRENDIDO.md`.
