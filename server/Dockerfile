# Multi-stage build (contracts/shared-schemas-and-cloud-iac.md §3.3): the
# shared and server workspaces are installed/pruned explicitly at the repo
# root so hoisted runtime dependencies stay intact and the client workspace
# never reaches the API image. The server is compiled, dev dependencies are
# pruned, and the runtime image runs as the non-root `node` user with the
# /data/uploads volume directory.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace=shared --workspace=server --include-workspace-root
COPY shared shared
COPY server server
RUN npm run build:server
RUN npm prune --omit=dev --workspace=shared --workspace=server --include-workspace-root

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/shared shared
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/package.json server/
# Canonical seed inputs (`npm run seed`) stay read-only in the runtime image.
COPY reference-data reference-data
RUN mkdir -p /data/uploads && chown -R node:node /data/uploads /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/health || exit 1
CMD ["node", "server/dist/index.js"]
