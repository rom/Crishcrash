# Crish Crash build helpers.
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
PREFIX  ?= /usr/local
BIN     := bin/crishcrash
GOFLAGS := -trimpath -buildvcs=false
LDFLAGS := -s -w -X github.com/rom/crishcrash/internal/server.Version=$(VERSION)

# CGO must be off: the sandbox uses syscall.AllThreadsSyscall, which is only
# available in cgo-free binaries. The result is a fully static executable.
export CGO_ENABLED=0

.PHONY: all build test test-go test-js vet run certs install uninstall docker clean

all: build

build:
	go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $(BIN) ./cmd/crishcrash

test: vet test-go test-js

vet:
	go vet ./...

test-go:
	go test -race=false ./...

test-js:
	node --test test/*.test.mjs

run: build
	$(BIN) -config configs/crishcrash.json -static-dir web -log-level debug

certs:
	scripts/gen-selfsigned.sh -d tls

install: build
	sudo scripts/install.sh $(BIN)

uninstall:
	sudo scripts/install.sh --uninstall

docker:
	docker build --build-arg VERSION=$(VERSION) -t crishcrash:$(VERSION) .

clean:
	rm -rf bin
