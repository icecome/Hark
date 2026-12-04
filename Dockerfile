# syntax=docker/dockerfile:1
#
# The build context is this directory. Everything the image needs is here:
#
#   webapp/   this project's own frontend, built in the image
#   theme/    the theme package
#   cmd/hark, internal/, go.mod   the server
#
#   docker build -t hark .
#
# The image ships one frontend: the self-built app in webapp/. An older third-party renderer can
# still be mounted by pointing HARK_WEB_DIR at a directory prepared outside this repository; the
# server falls back to it only when HARK_APP_DIR holds no index.html.

# ---------------------------------------------------------------- frontend build
# The frontend is compiled here rather than committed: its output is a hash-named bundle that would
# churn the repository on every edit.
# Patch versions are pinned rather than floated: a rebuild must produce the same toolchain, and a
# floating minor tag silently picks up a different Go patch level between two builds of one commit.
FROM node:22.20-alpine AS webapp
WORKDIR /app
COPY webapp/package.json webapp/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY webapp/ ./
RUN npm run build

# ---------------------------------------------------------------- server build
FROM golang:1.26.11-alpine AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# CGO off: the SQLite driver is pure Go, so the result is a static binary that runs on scratch.
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /hark ./cmd/hark

# ---------------------------------------------------------------- runtime
# distroless static: no shell, no package manager, nothing to pivot through. The binary is static
# and every path comes from the environment, so no libc is needed.
FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=server /hark /hark
COPY --from=webapp /app/dist /app
COPY theme /theme
# Distribution obligation: MIT, BSD and Apache-2.0 all require the notices to travel with the
# binary. See THIRD-PARTY-NOTICES.md.
COPY THIRD-PARTY-NOTICES.md /licenses/THIRD-PARTY-NOTICES.md

VOLUME ["/data"]
EXPOSE 8080

ENV HARK_ADDR=":8080" \
    HARK_DATA_DIR="/data" \
    HARK_APP_DIR="/app" \
    HARK_THEME_DIR="/theme" \
    HARK_FETCH_INTERVAL_MINUTES="120" \
    HARK_SESSION_DAYS="30"

USER nonroot:nonroot
ENTRYPOINT ["/hark"]
