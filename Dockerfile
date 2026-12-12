FROM node:25-bookworm-slim AS ui
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev
COPY client/ ./client/
COPY shared/ ./shared/
COPY public/ ./public/
COPY index.html vite.config.js ./
RUN npm run build

FROM node:25-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:25-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
RUN mkdir /data && chown node:node /data
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=ui /app/web-static ./web-static
COPY server/ ./server/
COPY shared/ ./shared/
COPY package.json ./
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server/main.js"]
