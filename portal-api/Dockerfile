# Explicit versions plus immutable digests make portal builds reproducible.
FROM node:22.22.0-alpine@sha256:e4bf2a82ad0a4037d28035ae71529873c069b13eb0455466ae0bc13363826e34 AS frontend-build

WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN npm run build

FROM golang:1.27.2-alpine@sha256:f92b6ef800e499660581efdabdf25d9d817a9d124eaf900924f0504e7e27e12d AS build

WORKDIR /src
COPY portal-api/go.mod portal-api/go.sum* ./
RUN go mod download
COPY portal-api ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/portal-api ./cmd/portal-api
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/portal-healthcheck ./cmd/healthcheck

FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab

WORKDIR /app
COPY --from=build /out/portal-api /app/portal-api
COPY --from=build /out/portal-healthcheck /app/portal-healthcheck
COPY --from=frontend-build /web/dist /app/web
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app/portal-api"]
