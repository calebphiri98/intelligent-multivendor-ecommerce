# Private-access production candidate. Payments and checkout remain disabled.
FROM node:24-bookworm-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --include=dev
COPY frontend/index.html frontend/vite.config.js ./
COPY frontend/src/ ./src/
RUN npm run build

FROM node:24-bookworm-slim AS backend-deps
WORKDIR /build/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS runtime
WORKDIR /app/backend
COPY --from=backend-deps --chown=node:node /build/backend/node_modules ./node_modules
COPY --chown=node:node backend/package.json backend/package-lock.json ./
COPY --chown=node:node backend/src/ ./src/
COPY --from=frontend-build --chown=node:node /build/frontend/dist/ /app/frontend/dist/
RUN install -d -m 0700 -o node -g node /app/models
USER node
EXPOSE 5000
CMD ["node", "src/server.js"]
