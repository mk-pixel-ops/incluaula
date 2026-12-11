FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY routes ./routes
COPY public ./public
# PORT lo define la plataforma (Railway, Render, etc.). DB_PATH puede cambiarse
# con una variable de entorno si se monta un volumen (por ejemplo /data/incluaula.db).
ENV NODE_ENV=production DB_PATH=/tmp/incluaula.db
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
