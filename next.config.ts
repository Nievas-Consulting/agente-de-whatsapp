import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // El Dockerfile de este repo copia `.next/standalone`: sin esto, esa carpeta no existe.
  output: "standalone",

  /**
   * ⭐ NEXT_DIST_DIR configurable, y no es una preferencia.
   *
   * Next escribe siempre en `.next`. Si el server de desarrollo está corriendo y en otra
   * terminal se lanza un `next build`, el build PISA los chunks que el dev server tiene
   * abiertos y la app viva se rompe en caliente con errores del tipo
   * "Cannot find module './586.js'": que no dicen nada sobre la causa real.
   *
   * Pasó exactamente eso mientras se verificaba una app en producción: se perdió un rato
   * largo buscando un bug de código que no existía.
   *
   * Con esto, cada proceso puede usar su carpeta:
   *   NEXT_DIST_DIR=.next-dev   npx next dev
   *   NEXT_DIST_DIR=.next-build npx next build
   * y dejan de pisarse. El default sigue siendo `.next`, así que en el contenedor y en CI
   * no cambia nada.
   */
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
