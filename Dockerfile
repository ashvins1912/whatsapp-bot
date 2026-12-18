# ==============================================================================
# RelayWA — Multi-Stage Production Dockerfile
# Builds React.js static UI (Vite -> dist/) + Node.js Express API (esbuild -> dist-server/)
# ==============================================================================

FROM node:22-alpine AS builder
WORKDIR /app

# Install all dependencies needed for Vite + esbuild compilation
COPY package.json package-lock.json* bun.lock* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install --no-audit --no-fund; fi

# Copy application source and compile React static UI + Node API service
COPY . .
RUN npm run build

# ------------------------------------------------------------------------------
# Production Runtime Image
# ------------------------------------------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev --no-audit --no-fund; fi && npm cache clean --force

# Copy built React static UI, compiled Node API bundle, SQL schema, and n8n workflow
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/backend ./backend
COPY --from=builder /app/n8n ./n8n

RUN mkdir -p /app/.data/certs /app/certs && chown -R node:node /app

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npm", "start"]
