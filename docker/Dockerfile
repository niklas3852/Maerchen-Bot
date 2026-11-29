# Alpine is used only for the build stages. The runtime image below is a
# minimal, pinned Node image without the application's build toolchain.
FROM node:26.13.1-alpine3.24@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config/message_config.json ./config/message_config.json
RUN npm run build

FROM node:26.13.1-alpine3.24@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS production-dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# This pinned, minimal runtime contains no build toolchain. Its digest is
# deliberately selected after an independent high/critical CVE scan.
FROM cgr.dev/chainguard/node@sha256:7433beeb774f19e8b435f7028d2ceac9866b66b1b19ca90c433f39c44a7f531f AS runtime

WORKDIR /app
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=10001:10001 /app/node_modules ./node_modules
COPY --from=build --chown=10001:10001 /app/dist ./dist
# Create the configuration directory with search permission before locking its
# only file to read-only mode; --chmod on a first COPY also affects a newly
# created destination directory.
COPY --from=build --chown=10001:10001 --chmod=0755 /app/config/ ./config/
COPY --from=build --chown=10001:10001 --chmod=0444 /app/config/message_config.json ./config/message_config.json
USER 10001

CMD ["dist/bot.js"]
