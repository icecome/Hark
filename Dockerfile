# syntax=docker/dockerfile:1
#
# The build context is this directory. Everything the image needs is here:
#
#   web/      the renderer build (27 MB, already built)
#   webapp/   this project's own frontend, built in the image
#   theme/    the theme package
#   cmd/riven, internal/, go.mod   the server
#
#   docker build -t riven .
#
# Rebuilding the renderer is a separate, rarer step (it needs the 400 MB monorepo). Run
# `scripts/update-web.mjs` on a machine that has the repo, which refreshes web/ in place.

# ---------------------------------------------------------------- frontend build
# The self-built frontend is compiled here rather than committed: its output is a hash-named bundle
# that would churn the repository on every edit. When the build is absent the server falls back to
# the bundled renderer, so this stage is an addition rather than a dependency.
FROM node:22-alpine AS webapp
WORKDIR /app
COPY webapp/package.json webapp/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY webapp/ ./
RUN npm run build

# ---------------------------------------------------------------- server build
FROM golang:1.26-alpine AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# CGO off: the SQLite driver is pure Go, so the result is a static binary that runs on scratch.
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /riven ./cmd/riven

# ---------------------------------------------------------------- runtime
# distroless static: no shell, no package manager, nothing to pivot through. The binary is static
# and every path comes from the environment, so no libc is needed.
FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=server /riven /riven
COPY --from=webapp /app/dist /app
COPY web /web
COPY theme /theme

VOLUME ["/data"]
EXPOSE 8080

ENV RIVEN_ADDR=":8080" \
    RIVEN_DATA_DIR="/data" \
    RIVEN_APP_DIR="/app" \
    RIVEN_WEB_DIR="/web" \
    RIVEN_THEME_DIR="/theme" \
    RIVEN_FETCH_INTERVAL_MINUTES="120" \
    RIVEN_SESSION_DAYS="30"

USER nonroot:nonroot
ENTRYPOINT ["/riven"]
