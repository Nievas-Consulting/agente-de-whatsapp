# Build multi-etapa sobre el output `standalone` de Next.
#
# La imagen final no lleva ni el código fuente ni las dependencias de build: solo el bundle
# que Next arma en `.next/standalone`. Pesa poco y no expone nada de más.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app

# ⭐ HOSTNAME=0.0.0.0 ES OBLIGATORIO, y su ausencia produce el peor tipo de fallo.
#
# El `server.js` de Next en modo standalone escucha en localhost si no se le dice otra cosa.
# Con eso, el healthcheck interno del contenedor PASA (se hace desde adentro) pero el proxy
# del panel no lo alcanza nunca: el deploy dice "Success" en verde y la URL devuelve 502.
# Cuesta encontrarlo: los logs de build se ven perfectos.
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0

RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001
COPY --from=build /app/public ./public
COPY --from=build --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --chown=nextjs:nodejs salida.cjs ./
# Las migraciones viajan en la imagen: se aplican desde adentro con /api/agente/migrar (la base no se abre).
COPY --chown=nextjs:nodejs db ./db
USER nextjs
EXPOSE 3000

# El healthcheck apunta a /api/vivo, una ruta que NO requiere sesión. Si apuntara a una protegida
# o a una que no existe, cuenta como fallo y el contenedor se reinicia solo para siempre.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:3000/api/vivo || exit 1

# 🔴 salida.cjs: tras un reinicio del servidor, la app tiene que salir con código distinto de 0 o EasyPanel no la vuelve a
# levantar (reinicio "on-failure"). Respeta el cierre ordenado de Next. Ver el archivo.
# Se prueba con: node scripts/probar-salida.cjs ./salida.cjs
CMD ["node", "--require", "./salida.cjs", "server.js"]
