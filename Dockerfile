FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY routes ./routes
COPY public ./public
ENV NODE_ENV=production PORT=10000 DB_PATH=/tmp/incluaula.db
EXPOSE 10000
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
