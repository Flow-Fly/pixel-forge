FROM golang:1.24.8-bookworm@sha256:4ed690d6649d63c312b99a6120025ec79ce3b542968a37da53d6236c7c61a848 AS build

ENV CGO_ENABLED=0 GOTOOLCHAIN=local
WORKDIR /src

RUN git init . \
    && git remote add origin https://github.com/minio/mc.git \
    && git fetch --depth 1 origin 7394ce0dd2a80935aded936b09fa12cbb3cb8096 \
    && git checkout --detach FETCH_HEAD \
    && test "$(git rev-parse HEAD)" = "7394ce0dd2a80935aded936b09fa12cbb3cb8096"

RUN go build -mod=readonly -tags kqueue -trimpath \
    -ldflags "$( MC_RELEASE=RELEASE go run buildscripts/gen-ldflags.go 2025-08-13T08:35:41Z)" \
    -o /out/mc . \
    && /out/mc --version

FROM alpine:3.22.2@sha256:4b7ce07002c69e8f3d704a9c5d6fd3053be500b7f1c69fc0d80990c2ad8dd412 AS runtime

LABEL org.opencontainers.image.source="https://github.com/minio/mc" \
    org.opencontainers.image.version="RELEASE.2025-08-13T08-35-41Z" \
    org.opencontainers.image.revision="7394ce0dd2a80935aded936b09fa12cbb3cb8096" \
    org.opencontainers.image.licenses="AGPL-3.0-only"

RUN apk add --no-cache ca-certificates
COPY --from=build /out/mc /usr/local/bin/mc
COPY --from=build /src/LICENSE /usr/share/licenses/mc/LICENSE

ENTRYPOINT ["mc"]
