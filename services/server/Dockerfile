FROM node:22.24.0-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS domain-builder
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/domain ./packages/domain
RUN npm ci --workspace @diet/domain --include-workspace-root --no-audit --no-fund \
  && npm run build --workspace @diet/domain

FROM node:22.24.0-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS dependencies
WORKDIR /repo
COPY --from=domain-builder /repo/packages/domain/package.json ./packages/domain/package.json
COPY --from=domain-builder /repo/packages/domain/dist ./packages/domain/dist
COPY --from=domain-builder /repo/packages/domain/data ./packages/domain/data
COPY services/server/package.json services/server/package-lock.json ./services/server/
WORKDIR /repo/services/server
RUN npm ci --omit=dev --no-audit --no-fund \
  && rm -rf node_modules/@diet/domain \
  && cp -R /repo/packages/domain node_modules/@diet/domain

FROM node:22.24.0-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies --chown=node:node /repo/services/server/node_modules ./node_modules
COPY --chown=node:node services/server/package.json ./
COPY --chown=node:node services/server/drizzle ./drizzle
COPY --chown=node:node services/server/src ./src
USER node
EXPOSE 8080
CMD ["node", "src/index.mjs"]
