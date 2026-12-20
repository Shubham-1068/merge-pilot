FROM node:20-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*

# backend deps/build
COPY backend/package.json backend/package-lock.json ./backend/
WORKDIR /app/backend
RUN npm ci
COPY backend ./
RUN npm run build

# frontend deps/build
WORKDIR /app
COPY frontend/package.json frontend/pnpm-lock.yaml ./frontend/
WORKDIR /app/frontend
RUN pnpm install --frozen-lockfile
COPY frontend ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Build-time placeholders; real runtime values come from container env.
ENV AUTH_SECRET=build-time-secret-build-time-secret-32
ENV BACKEND_API_URL=http://127.0.0.1:3000
ENV NEXT_PUBLIC_ENABLE_MOCK_API=false
RUN pnpm build

FROM node:20-bookworm-slim AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends postgresql redis-server ca-certificates bash tini \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# backend runtime
COPY --from=build /app/backend/package.json /app/backend/package-lock.json ./backend/
COPY --from=build /app/backend/node_modules ./backend/node_modules
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/backend/src/adapters/persistence/schema.sql ./backend/dist/src/adapters/persistence/schema.sql
COPY --from=build /app/backend/src/adapters/persistence/schema.down.sql ./backend/dist/src/adapters/persistence/schema.down.sql
COPY --from=build /app/backend/src/adapters/persistence/migrations ./backend/dist/src/adapters/persistence/migrations

# frontend runtime
COPY --from=build /app/frontend/package.json /app/frontend/pnpm-lock.yaml ./frontend/
COPY --from=build /app/frontend/node_modules ./frontend/node_modules
COPY --from=build /app/frontend/.next ./frontend/.next
COPY --from=build /app/frontend/public ./frontend/public
COPY --from=build /app/frontend/next.config.mjs ./frontend/next.config.mjs

COPY docker/start.sh /app/start.sh
RUN sed -i 's/\r$//' /app/start.sh && chmod +x /app/start.sh && mkdir -p /var/data/postgres /var/data/redis && chown -R postgres:postgres /var/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=10000
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["/app/start.sh"]
