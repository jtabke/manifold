.PHONY: help setup build build-wasm build-cli build-web build-release install dev serve start check check-rust check-wasm check-web check-ui-smoke check-browser-fast verify ci clean

CARGO ?= cargo
NPM ?= npm
NODE ?= node
PORT ?= 7742
WEB_PORT ?= 4173
WORKSPACE ?= workspace.manifold

help:
	@echo "Manifold Developer Commands:"
	@echo "  make setup          Check toolchain, install web deps, and build WASM + CLI + Web"
	@echo "  make dev            Build WASM and launch local Vite browser canvas (port $(WEB_PORT))"
	@echo "  make start          Launch BOTH manifoldd daemon + browser UI with tokenized live URL"
	@echo "  make install        Install 'manifold' CLI binary onto your PATH via cargo install"
	@echo "  make serve          Start manifoldd HTTP/WS daemon for WORKSPACE=$(WORKSPACE)"
	@echo "  make build          Build debug CLI, WASM engine, and static web bundle"
	@echo "  make build-release  Build optimized release CLI binary + release WASM + web/dist"
	@echo "  make check          Fast local check (cargo test, clippy, wasm32, WASM smoke, tsc+vite)"
	@echo "  make ci             Clean-room CI mirror (wipes build caches + runs full E2E suite)"

setup:
	@command -v cargo >/dev/null || { echo "Missing cargo: install Rust via https://rustup.rs"; exit 1; }
	@command -v node >/dev/null || { echo "Missing node: install Node 24+"; exit 1; }
	@rustup target list --installed | grep -q wasm32-unknown-unknown || rustup target add wasm32-unknown-unknown
	@command -v wasm-pack >/dev/null || { echo "Installing wasm-pack..."; curl https://rustwasm.github.io/wasm-pack/installer/init.sh -sSf | sh; }
	$(NPM) --prefix web ci
	$(MAKE) build
	@echo "Setup complete! Run 'make dev' (browser canvas) or 'make start' (full live daemon + UI)."

build: build-wasm build-cli build-web

build-wasm:
	$(NPM) --prefix web run build:wasm

build-cli:
	$(CARGO) build -p manifold-cli

build-web:
	$(NPM) --prefix web run build

build-release:
	$(CARGO) build --release -p manifold-cli
	wasm-pack build crates/manifold-wasm --release --target web --out-dir ../../web/src/engine/wasm --no-opt
	$(NPM) --prefix web run build

# Install the `manifold` CLI binary directly onto $PATH (`~/.cargo/bin/manifold`).
install:
	$(CARGO) install --path crates/manifold-cli --locked

# Start Vite dev server for the thin Canvas2D spatial UI (WASM-backed).
dev: build-wasm
	$(NPM) --prefix web run dev -- --port $(WEB_PORT)

# Start the live `manifoldd` HTTP + WebSocket daemon (prints tokenized `?daemon=...&token=...` URL).
serve: build-cli
	./target/debug/manifold serve $(WORKSPACE) --port $(PORT)

# Launch BOTH `manifoldd` and the Vite web UI together, printing the ready-to-open tokenized URL.
start: build-cli build-wasm
	@set -eu; \
	if [ ! -f "$(WORKSPACE)" ]; then ./target/debug/manifold init "$(WORKSPACE)" --id my-system; fi; \
	TOKEN=$$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n'); \
	echo ""; \
	echo "  Manifold Live Session:"; \
	echo "  http://127.0.0.1:$(WEB_PORT)/?daemon=http://127.0.0.1:$(PORT)&token=$$TOKEN"; \
	echo ""; \
	./target/debug/manifold serve "$(WORKSPACE)" --port "$(PORT)" --token "$$TOKEN" & \
	DAEMON_PID=$$!; \
	trap 'kill $$DAEMON_PID 2>/dev/null || true' EXIT INT TERM; \
	$(NPM) --prefix web run dev -- --port $(WEB_PORT)

# Full fast verification before committing: Rust tests, clippy, WASM check, TS+Vite build, WASM smoke.
check: check-rust check-wasm check-web

check-rust:
	$(CARGO) test --workspace
	$(CARGO) clippy --workspace --all-targets -- -D warnings
	$(CARGO) check --workspace --exclude manifold-cli --target wasm32-unknown-unknown

check-wasm: build-wasm
	wasm-pack build crates/manifold-wasm --target nodejs --out-dir ../../target/wasm-pkg-node --no-opt
	$(NODE) crates/manifold-wasm/tests/smoke.mjs

check-web: build-web

# Browser UI smoke (Chromium + WASM Lego/Instrument UX).
check-ui-smoke: build-web
	$(NODE) web/tests/e2e.mjs

# Full browser suite including live `manifold mcp` -> `manifoldd` -> Chromium Proposal Diff & bidirectional sync.
check-browser-fast: build-cli build-web
	$(NODE) web/tests/e2e.mjs
	$(NODE) web/tests/e2e-daemon.mjs

verify: check check-browser-fast

# Clean-room local simulation of `.github/workflows/ci.yml` (catches stale local artifacts before push).
ci:
	rm -rf target/wasm-pkg-node web/src/engine/wasm web/dist
	$(MAKE) check-rust check-wasm check-web check-browser-fast

clean:
	$(CARGO) clean
	rm -rf web/dist web/src/engine/wasm
