# The slim Debian variant excludes compilers and unrelated runtime tools from
# the production image while retaining the supported glibc Node.js runtime.
FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY config/message_config.json ./config/message_config.json
RUN npm run build

# Keep build and runtime on the exact same slim Node release.
FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS runtime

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
