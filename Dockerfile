# Multi-stage build producing a tiny, static, non-root image.
FROM golang:1.24-alpine AS build
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -buildvcs=false \
      -ldflags "-s -w -X github.com/rom/crishcrash/internal/server.Version=${VERSION}" \
      -o /out/crishcrash ./cmd/crishcrash \
 && mkdir -p /out/data

FROM scratch
COPY --from=build /out/crishcrash /crishcrash
COPY --from=build --chown=65532:65532 /out/data /data
USER 65532:65532
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/crishcrash", "-data-dir", "/data", "-port", "8080"]
# Run hardened, e.g.:
#   docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges \
#     -v crishcrash-data:/data -p 8080:8080 crishcrash
