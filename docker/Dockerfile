# node:26.13.1, pinned to its reviewed multi-platform manifest digest.
FROM node:26.13.1@sha256:f8e5d4bb28fa55c74f1345166a082a10b7c68f22304350c1ce0d18358ae94996 AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config/message_config.json ./config/message_config.json
RUN npm run build

# Keep build and runtime on the exact same Node release.
FROM node:26.13.1@sha256:f8e5d4bb28fa55c74f1345166a082a10b7c68f22304350c1ce0d18358ae94996 AS runtime

WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN groupadd --system --gid 10001 bot \
  && useradd --system --uid 10001 --gid bot --home-dir /app --shell /usr/sbin/nologin bot \
  && install -d --mode=0755 --owner=bot --group=bot /app/config
COPY --from=build --chown=10001:10001 --chmod=0444 /app/config/message_config.json ./config/message_config.json
USER bot

CMD ["dist/bot.js"]
