// Ruta pública mínima para el chequeo de salud del contenedor (Dockerfile, HEALTHCHECK).
// No requiere sesión ni token: si apuntara a una ruta protegida, el contenedor se reiniciaría para siempre.
export function GET() {
  return new Response("ok", { status: 200 });
}
