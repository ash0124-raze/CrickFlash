FROM node:24-alpine AS builder
WORKDIR /app

COPY server/package*.json ./server/
COPY client/package*.json ./client/
RUN npm --prefix server ci && npm --prefix client ci

COPY server ./server
COPY client ./client
RUN npm --prefix client run build && npm --prefix server run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev

COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

EXPOSE 4000
CMD ["node", "server/dist/index.js"]
