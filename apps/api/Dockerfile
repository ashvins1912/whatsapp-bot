FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build:api
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production RELAYWA_SPLIT_DEPLOYMENT=true PORT=3000
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/backend ./backend
COPY --from=build /app/n8n ./n8n
USER node
EXPOSE 3000
CMD ["node","dist-server/server.mjs"]
