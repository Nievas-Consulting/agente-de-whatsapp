import { notFound } from "next/navigation";
import { salaHabilitada } from "@/lib/agente/estandar/sala";
import Sala from "./Sala";

export const dynamic = "force-dynamic";

// noindex obligatorio: el token viaja en la URL.
export const metadata = { title: "Sala de prueba", robots: { index: false, follow: false } };

/**
 * La sala de prueba del agente: /probar/<SALA_TOKEN>  (y /probar/<SALA_TOKEN>?detalle=1).
 *
 * Sin token válido: 404, no "acceso denegado" (eso confirmaría que la página existe).
 * El molde de la sala es el del método ("El molde de la sala, en cinco líneas"): título chico,
 * "Qué es esto", "Empezar de nuevo", la charla vacía al arrancar y el campo abajo. Nada más.
 */
export default async function Pagina(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await props.params;
  if (!salaHabilitada(token)) notFound();
  const sp = await props.searchParams;
  return <Sala token={token} detalle={sp.detalle === "1"} />;
}
