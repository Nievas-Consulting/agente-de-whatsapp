import { timingSafeEqual } from "node:crypto";

/**
 * Las dos piezas del webhook que no dependen de Next: comparar el token y sacar los campos del
 * payload de ManyChat. Están aparte para que las reuse la entrada del
 * agente estándar (`lib/agente/estandar/entrada.ts`) sin arrastrar `next/server`. El
 * comportamiento es el mismo.
 */

export function tokenOk(recibido: string, esperado: string) {
  const a = Buffer.from(recibido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Saca teléfono y texto del payload aceptando TODAS las variantes conocidas.
 *
 * ManyChat manda el "Full Contact Data": el contacto entero, no dos campos elegidos. Ahí
 * el número viene como `whatsapp_phone`, `phone` o `wa_id` según el canal y cómo se dio de
 * alta el número, y el texto como `last_input_text`. Se aceptan todas en vez de exigir una:
 * si erramos el nombre del campo, el endpoint tira 400 y la persona no recibe nada, y eso
 * se descubre tarde y del lado del cliente.
 */
export function extraerDelPayload(b: Record<string, any>) {
  const telefono =
    b?.telefono ?? b?.whatsapp_phone ?? b?.phone ?? b?.wa_id ?? b?.contact?.whatsapp_phone ?? b?.contact?.phone ?? "";
  const texto = b?.mensaje ?? b?.texto ?? b?.last_input_text ?? b?.contact?.last_input_text ?? "";
  const idSuscriptor = b?.subscriber_id ?? b?.id ?? b?.contact?.id ?? "";
  return { telefono: String(telefono ?? ""), texto: String(texto ?? "").trim(), idSuscriptor: String(idSuscriptor ?? "") };
}
