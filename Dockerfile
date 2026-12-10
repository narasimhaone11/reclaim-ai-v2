# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS tooling
WORKDIR /app
RUN --mount=type=secret,id=proxy_ca \
    if [ -r /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    npm install --global bun@1.4.5 && npm cache clean --force
COPY package.json bun.lock ./

FROM tooling AS build
ARG VITE_FIREBASE_API_KEY
COPY index.html vite.config.ts tsconfig.json firebase-applet-config.json server.ts ./
COPY src ./src
RUN --mount=type=secret,id=proxy_ca \
    if [ -r /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    export BUN_INSTALL_CACHE_DIR=/tmp/reclaim-build-cache; \
    bun install --frozen-lockfile && bun run build && \
    rm -rf node_modules /tmp/reclaim-build-cache

FROM tooling AS production-files
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts /app/firebase-applet-config.json ./
COPY --from=build /app/src ./src
RUN --mount=type=secret,id=proxy_ca \
    if [ -r /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    export BUN_INSTALL_CACHE_DIR=/tmp/reclaim-runtime-cache; \
    bun install --production --frozen-lockfile && \
    rm -rf /tmp/reclaim-runtime-cache bun.lock

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=production-files --chown=node:node /app/ ./
USER node
EXPOSE 8080
CMD ["node", "server.ts"]
