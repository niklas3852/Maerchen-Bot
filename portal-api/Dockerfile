FROM node:22-alpine AS frontend-build

WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
RUN npm run build

FROM golang:1.27-alpine AS build

WORKDIR /src
COPY portal-api/go.mod portal-api/go.sum* ./
RUN go mod download
COPY portal-api ./
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/portal-api ./cmd/portal-api
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/portal-healthcheck ./cmd/healthcheck

FROM gcr.io/distroless/static-debian12:nonroot

WORKDIR /app
COPY --from=build /out/portal-api /app/portal-api
COPY --from=build /out/portal-healthcheck /app/portal-healthcheck
COPY --from=frontend-build /web/dist /app/web
USER nonroot:nonroot
EXPOSE 8080
ENTRYPOINT ["/app/portal-api"]
