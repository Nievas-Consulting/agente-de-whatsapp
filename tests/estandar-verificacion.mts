/**
 * La verificación de la salida, sola (función pura, sin base ni modelo).
 *
 *   npx tsx tests/estandar-verificacion.mts
 *
 * La mitad de los casos son de lo que TIENE que pasar: una verificación que se dispara de más
 * manda a reescribir respuestas buenas y termina en el respaldo, que es peor (README, pieza 11).
 */
import { contador } from "./estandar/base-de-prueba.mts";
import { insertarTextos, verificarRespuesta } from "../lib/agente/estandar/verificacion";
import type { Operacion, Respuesta } from "../lib/agente/estandar/tipos";

const { af, fin } = contador();

const op = (o: Partial<Operacion>): Operacion => ({
  id: 1, conversacion_id: 1, turno_id: 1, herramienta: "registrar_pedido", tipo: "accion", datos: {}, estado: "ejecutada",
  requiere_confirmacion: false, resumen: null, contexto: null, confirmada_turno_id: null, resultado: null, evidencia: { id: "P-1" },
  error: null, clave_idempotencia: null, creada_en: new Date(), ...o,
});
const resp = (r: Partial<Respuesta>): Respuesta => ({ texto: "hola", operaciones_afirmadas: [], pide_confirmacion: [], pide_datos: [], ...r });
const base = { turnoId: 2, hechos: {}, datos: { nombre: "n", email: "e" }, textos: { respaldo: "r", envio: "Envío gratis." } };

console.log("── Lo que pasa limpio");
{
  af(verificarRespuesta({ ...base, respuesta: resp({}), operaciones: [] }).ok, "un texto sin afirmaciones");
  af(verificarRespuesta({ ...base, respuesta: resp({ operaciones_afirmadas: [1] }), operaciones: [op({})] }).ok, "afirmar una operación ejecutada");
  af(verificarRespuesta({ ...base, respuesta: resp({ operaciones_afirmadas: [1] }), operaciones: [op({ turno_id: 1 })] }).ok,
    "afirmar una ejecutada de un turno anterior (\"tu pedido de ayer quedó\")");
  af(verificarRespuesta({ ...base, respuesta: resp({ pide_confirmacion: [1] }), operaciones: [op({ estado: "pendiente", requiere_confirmacion: true, turno_id: 2 })] }).ok,
    "pedir confirmar la pendiente de este turno");
  af(verificarRespuesta({ ...base, respuesta: resp({ pide_datos: ["email"] }), operaciones: [] }).ok, "pedir un dato que no tenemos");
  af(verificarRespuesta({ ...base, respuesta: resp({ texto: "{{envio}}" }), operaciones: [] }).ok, "una respuesta hecha solo de un texto del cliente");
  af(verificarRespuesta({ ...base, respuesta: resp({}), operaciones: [op({ estado: "pendiente", requiere_confirmacion: true, turno_id: 1 })] }).ok,
    "una pendiente de un turno ANTERIOR no obliga a repetir el resumen");
}

console.log("── Lo que se ataja");
{
  const v1 = verificarRespuesta({ ...base, respuesta: resp({ operaciones_afirmadas: [9] }), operaciones: [] });
  af(!v1.ok && v1.motivos[0]!.includes("no existe"), "⭐ afirmar una operación que no existe", v1.motivos);
  for (const estado of ["pendiente", "fallida", "ejecutando", "cancelada"] as const) {
    const v = verificarRespuesta({ ...base, respuesta: resp({ operaciones_afirmadas: [1] }), operaciones: [op({ estado })] });
    af(!v.ok, `⭐ afirmar una operación ${estado}`, v.motivos);
  }
  const v2 = verificarRespuesta({ ...base, respuesta: resp({}), operaciones: [op({ estado: "pendiente", requiere_confirmacion: true, turno_id: 2, resumen: "2 yerbas" })] });
  af(!v2.ok && v2.motivos[0]!.includes("2 yerbas"), "dejar una pendiente de este turno sin repetirle el resumen", v2.motivos);
  const v3 = verificarRespuesta({ ...base, respuesta: resp({ pide_confirmacion: [1] }), operaciones: [op({})] });
  af(!v3.ok, "pedir confirmar algo que ya está ejecutado", v3.motivos);
  const v4 = verificarRespuesta({
    ...base, respuesta: resp({ pide_datos: ["nombre"] }), operaciones: [],
    hechos: { nombre: { id: 1, dato: "nombre", valor: "Ana", origen: "dicho", fuente: null, creado_en: new Date() } },
  });
  af(!v4.ok && v4.motivos[0]!.includes("Ana"), "⭐ pedir un dato que ya está en los hechos", v4.motivos);
  af(!verificarRespuesta({ ...base, respuesta: resp({ pide_datos: ["dni"] }), operaciones: [] }).ok, "pedir un dato que el agente no junta");
  af(!verificarRespuesta({ ...base, respuesta: resp({ texto: "{{inventado}}" }), operaciones: [] }).ok, "usar un texto del cliente que no existe");
  af(!verificarRespuesta({ ...base, respuesta: resp({ texto: "  " }), operaciones: [] }).ok, "una respuesta vacía");
  const v5 = verificarRespuesta({ ...base, respuesta: resp({}), operaciones: [], controles: [() => "control del cliente"] });
  af(!v5.ok && v5.motivos.includes("control del cliente"), "los controles del cliente suman sus motivos");
}

console.log("── Los textos del cliente los inserta el código");
{
  af(insertarTextos("Dale. {{envio}}", base.textos) === "Dale. Envío gratis.", "reemplaza la clave");
  af(insertarTextos("Dale.", base.textos, ["envio"]) === "Dale.\n\nEnvío gratis.", "pega al final el que pidió una herramienta");
  af(insertarTextos("Dale. {{envio}}", base.textos, ["envio"]) === "Dale. Envío gratis.", "no lo pega dos veces si el modelo ya lo puso");
}

fin("estandar-verificacion");
