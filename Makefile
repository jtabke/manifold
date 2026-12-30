.PHONY: build build-wasm build-cli build-web dev serve check check-rust check-wasm check-web check-ui-smoke check-browser-fast verify ci clean

CARGO ?= cargo
NPM ?= npm
NODE ?= node
PORT ?= 7742
WORKSPACE ?= workspace.manifold

build: build-wasm build-cli build-web

build-wasm:
	$(NPM) --prefix web run build:wasm

build-cli:
	$(CARGO) build -p manifold-cli

build-web:
	$(NPM) --prefix web run build

# Start Vite dev server for the thin Canvas2D spatial UI (WASM-backed).
dev: build-wasm
	$(NPM) --prefix web run dev

# Start the live `manifoldd` HTTP + WebSocket daemon (prints tokenized `?daemon=...&token=...` URL).
serve: build-cli
	./target/debug/manifold serve $(WORKSPACE) --port $(PORT)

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
