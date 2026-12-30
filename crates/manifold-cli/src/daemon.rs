//! Live `manifoldd` HTTP + WebSocket daemon for browser <-> BYO-Agent real-time sync.
//! Enforces per-session bearer authentication, localhost-only CORS, atomic disk writes,
//! and safe stale-proposal handling.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use manifold_eval::{
    evaluate_document_with_plugins, prepare_edit_with_plugins, resolve_plugin_card_inputs,
    PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{CaseId, CommandBatch, Proposal};
use manifold_units::Quantity;
use serde::Deserialize;
use serde_json::{json, Value as JsonValue};
use tokio::sync::broadcast;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::plugin_host::{decode_base64, describe_plugin, run_plugin_cached, PluginRegistry};
use crate::storage::{generate_session_token, write_file_atomic};

pub struct DaemonState {
    pub engine: Mutex<GraphEngine>,
    pub file_path: PathBuf,
    pub proposals: Mutex<BTreeMap<String, Proposal>>,
    pub plugin_registry: PluginRegistry,
    pub plugin_cache: Mutex<PluginResultStore>,
    pub tx: broadcast::Sender<String>,
    pub token: String,
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
}

fn is_local_origin(origin: &HeaderValue) -> bool {
    let Ok(s) = origin.to_str() else {
        return false;
    };
    s.starts_with("http://127.0.0.1:")
        || s == "http://127.0.0.1"
        || s.starts_with("http://localhost:")
        || s == "http://localhost"
        || s.starts_with("http://[::1]:")
}

fn require_auth(headers: &HeaderMap, state: &DaemonState) -> Result<(), (StatusCode, Json<JsonValue>)> {
    let auth = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "));
    if auth == Some(state.token.as_str()) {
        Ok(())
    } else {
        Err((
            StatusCode::UNAUTHORIZED,
            Json(json!({ "code": "unauthorized", "message": "Missing or invalid Bearer token." })),
        ))
    }
}

pub fn build_router(state: Arc<DaemonState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin, _| is_local_origin(origin)))
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([
            axum::http::header::AUTHORIZATION,
            axum::http::header::CONTENT_TYPE,
        ]);

    Router::new()
        .route("/api/state", get(get_state))
        .route("/api/archive", get(get_archive))
        .route("/api/dispatch", post(post_dispatch))
        .route("/api/undo", post(post_undo))
        .route("/api/redo", post(post_redo))
        .route("/api/proposals", post(post_proposal))
        .route("/api/proposals/{id}/apply", post(post_apply_proposal))
        .route("/api/proposals/{id}/dismiss", post(post_dismiss_proposal))
        .route("/api/plugins", get(get_plugins))
        .route("/api/plugins/run", post(post_run_plugin))
        .route("/api/plugins/artifact/{hash}/{index}", get(get_plugin_artifact))
        .route("/ws", get(ws_handler))
        .layer(cors)
        .with_state(state)
}

pub async fn serve(
    engine: GraphEngine,
    file_path: PathBuf,
    port: u16,
    token_override: Option<String>,
    plugin_registry: PluginRegistry,
) -> Result<(), String> {
    let token = token_override.unwrap_or_else(generate_session_token);
    let (tx, _) = broadcast::channel(64);
    let plugin_count = plugin_registry.plugins.len();
    let state = Arc::new(DaemonState {
        engine: Mutex::new(engine),
        file_path,
        proposals: Mutex::new(BTreeMap::new()),
        plugin_registry,
        plugin_cache: Mutex::new(PluginResultStore::new()),
        tx,
        token: token.clone(),
    });
    let app = build_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind {addr}: {e}"))?;
    eprintln!(
        "manifoldd listening on http://{addr} (token={token}; plugins={plugin_count}; browser: ?daemon=http://{addr}&token={token})"
    );
    axum::serve(listener, app)
        .await
        .map_err(|e| format!("Server error: {e}"))
}

/// Strip heavy `data_base64` artifact payloads before broadcasting state over WS/HTTP;
/// browser fetches validated binary bytes lazily via `/api/plugins/artifact/{hash}/{index}`.
fn strip_artifact_blobs(
    entries: &BTreeMap<String, manifold_protocol::PluginEvalResponse>,
) -> BTreeMap<String, manifold_protocol::PluginEvalResponse> {
    entries
        .iter()
        .map(|(k, resp)| {
            let mut slim = resp.clone();
            for art in &mut slim.artifacts {
                art.data_base64.clear();
            }
            (k.clone(), slim)
        })
        .collect()
}

fn broadcast_state(state: &DaemonState, doc: &manifold_protocol::Document) {
    let (snap, plugin_results) = {
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        (
            evaluate_document_with_plugins(doc, None, &cache),
            strip_artifact_blobs(cache.entries()),
        )
    };
    let proposals: Vec<Proposal> = state
        .proposals
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .cloned()
        .collect();
    let msg = serde_json::to_string(&json!({
        "type": "state",
        "revision": doc.revision,
        "document": doc,
        "snapshot": snap,
        "proposals": proposals,
        "pluginResults": plugin_results,
        "registeredPlugins": state.plugin_registry.ids()
    }))
    .unwrap_or_default();
    let _ = state.tx.send(msg);
}

async fn get_state(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
    let (snap, plugin_results) = {
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        (
            evaluate_document_with_plugins(eng.document(), None, &cache),
            strip_artifact_blobs(cache.entries()),
        )
    };
    let proposals: Vec<Proposal> = state
        .proposals
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .values()
        .cloned()
        .collect();
    Ok(Json(json!({
        "revision": eng.revision(),
        "document": eng.document(),
        "snapshot": snap,
        "proposals": proposals,
        "pluginResults": plugin_results,
        "registeredPlugins": state.plugin_registry.ids()
    })))
}

async fn get_archive(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> Result<impl IntoResponse, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let bytes = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.save_archive().map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "code": "archive_error", "message": e.to_string() })),
            )
        })?
    };
    Ok(([(axum::http::header::CONTENT_TYPE, "application/zip")], bytes))
}

async fn post_dispatch(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    Json(batch): Json<CommandBatch>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let (res, doc_clone) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let current_rev = eng.revision();
        let res = eng.apply_batch(&batch).map_err(|e| {
            (
                StatusCode::CONFLICT,
                Json(json!({
                    "code": "dispatch_conflict",
                    "currentRevision": current_rev,
                    "message": e.to_string()
                })),
            )
        })?;
        let bytes = match eng.save_archive() {
            Ok(b) => b,
            Err(e) => {
                eng.undo();
                return Err((
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "archive_error", "message": e.to_string() })),
                ));
            }
        };
        if let Err(e) = write_file_atomic(&state.file_path, &bytes) {
            eng.undo();
            return Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "code": "io_error", "message": e })),
            ));
        }
        (res, eng.document().clone())
    };
    broadcast_state(&state, &doc_clone);
    Ok(Json(json!({
        "revision": res.revision,
        "aliases": res.aliases,
        "diff": res.diff
    })))
}

async fn post_undo(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let (changed, doc_clone) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let changed = eng.undo();
        if changed {
            let bytes = eng.save_archive().map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "archive_error", "message": e.to_string() })),
                )
            })?;
            write_file_atomic(&state.file_path, &bytes).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "io_error", "message": e })),
                )
            })?;
        }
        (changed, eng.document().clone())
    };
    if changed {
        broadcast_state(&state, &doc_clone);
    }
    Ok(Json(json!({ "changed": changed, "revision": doc_clone.revision })))
}

async fn post_redo(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let (changed, doc_clone) = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let changed = eng.redo();
        if changed {
            let bytes = eng.save_archive().map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "archive_error", "message": e.to_string() })),
                )
            })?;
            write_file_atomic(&state.file_path, &bytes).map_err(|e| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "io_error", "message": e })),
                )
            })?;
        }
        (changed, eng.document().clone())
    };
    if changed {
        broadcast_state(&state, &doc_clone);
    }
    Ok(Json(json!({ "changed": changed, "revision": doc_clone.revision })))
}

async fn post_proposal(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    Json(batch): Json<CommandBatch>,
) -> Result<Json<Proposal>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let proposal = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        prepare_edit_with_plugins(&eng, &batch, &cache)
    };
    if proposal.can_apply {
        state
            .proposals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(proposal.proposal_id.clone(), proposal.clone());
        let msg = serde_json::to_string(&json!({
            "type": "proposal",
            "proposal": proposal
        }))
        .unwrap_or_default();
        let _ = state.tx.send(msg);
    }
    Ok(Json(proposal))
}

async fn post_apply_proposal(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    // Peek first so a RevisionConflict does NOT silently destroy the proposal.
    let proposal = state
        .proposals
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&id)
        .cloned()
        .ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "code": "not_found", "message": format!("Proposal {id} not found.") })),
            )
        })?;

    let doc_clone = {
        let mut eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let current_rev = eng.revision();
        eng.apply_batch(&proposal.batch).map_err(|e| {
            (
                StatusCode::CONFLICT,
                Json(json!({
                    "code": "stale_proposal",
                    "proposalId": id,
                    "expectedRevision": proposal.batch.expected_revision,
                    "currentRevision": current_rev,
                    "message": e.to_string()
                })),
            )
        })?;
        let bytes = match eng.save_archive() {
            Ok(b) => b,
            Err(e) => {
                eng.undo();
                return Err((
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "code": "archive_error", "message": e.to_string() })),
                ));
            }
        };
        if let Err(e) = write_file_atomic(&state.file_path, &bytes) {
            eng.undo();
            return Err((
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "code": "io_error", "message": e })),
            ));
        }
        eng.document().clone()
    };

    state
        .proposals
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    broadcast_state(&state, &doc_clone);
    Ok(Json(json!({ "applied": id, "revision": doc_clone.revision })))
}

async fn post_dismiss_proposal(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    state
        .proposals
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    let msg = serde_json::to_string(&json!({
        "type": "proposalDismissed",
        "proposalId": id
    }))
    .unwrap_or_default();
    let _ = state.tx.send(msg);
    Ok(Json(json!({ "dismissed": id })))
}

async fn ws_handler(
    headers: HeaderMap,
    Query(query): Query<WsQuery>,
    ws: WebSocketUpgrade,
    State(state): State<Arc<DaemonState>>,
) -> Result<impl IntoResponse, StatusCode> {
    if let Some(origin) = headers.get(axum::http::header::ORIGIN) {
        if !is_local_origin(origin) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    if query.token.as_deref() != Some(state.token.as_str()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunPluginBody {
    card_id: Option<String>,
    plugin_id: Option<String>,
    case_ids: Option<Vec<CaseId>>,
    corner: Option<String>,
    inputs: Option<BTreeMap<String, JsonValue>>,
    timeout_ms: Option<u32>,
}

async fn get_plugins(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let mut items = Vec::new();
    for (id, entry) in &state.plugin_registry.plugins {
        let manifest = describe_plugin(&entry.program, &entry.args).ok();
        items.push(json!({
            "id": id,
            "manifest": manifest
        }));
    }
    Ok(Json(json!({ "plugins": items })))
}

async fn post_run_plugin(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    Json(body): Json<RunPluginBody>,
) -> Result<Json<JsonValue>, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let timeout_ms = body.timeout_ms.unwrap_or(10_000).min(60_000);

    let (plugin_id, corner, inputs, doc_clone) = if let Some(card_id) = body.card_id.as_deref() {
        let doc = {
            let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.document().clone()
        };
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        let resolved =
            resolve_plugin_card_inputs(&doc, card_id, body.case_ids.as_deref(), &cache).map_err(
                |e| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "code": "invalid_plugin_card", "message": e })),
                    )
                },
            )?;
        (resolved.plugin_id, resolved.case_key, resolved.inputs, doc)
    } else {
        let plugin_id = body.plugin_id.clone().ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "code": "missing_plugin_id", "message": "Provide cardId or pluginId." })),
            )
        })?;
        let mut parsed = BTreeMap::new();
        if let Some(raw_inputs) = body.inputs {
            for (k, v) in raw_inputs {
                let val = v.get("value").and_then(JsonValue::as_f64).ok_or_else(|| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "code": "bad_input", "message": format!("Input '{k}' missing numeric value") })),
                    )
                })?;
                let unit = v.get("unit").and_then(JsonValue::as_str).unwrap_or("1");
                let q = Quantity::from_unit(val, unit).map_err(|e| {
                    (
                        StatusCode::BAD_REQUEST,
                        Json(json!({ "code": "bad_unit", "message": e.to_string() })),
                    )
                })?;
                parsed.insert(k, q);
            }
        }
        let doc = {
            let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
            eng.document().clone()
        };
        (
            plugin_id,
            body.corner.unwrap_or_else(|| "nominal".to_string()),
            parsed,
            doc,
        )
    };

    let entry = state.plugin_registry.get(&plugin_id).cloned().ok_or_else(|| {
        (
            StatusCode::FORBIDDEN,
            Json(json!({
                "code": "plugin_not_registered",
                "message": format!("Plugin '{plugin_id}' is not in the human-configured --plugins allowlist."),
                "registeredPlugins": state.plugin_registry.ids()
            })),
        )
    })?;

    // Check cache first without blocking Tokio workers; execute subprocess in spawn_blocking!
    let cached_hit = {
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        let h = manifold_eval::plugin_input_hash(&plugin_id, &corner, &inputs);
        cache.get(&h).cloned().map(|resp| (h, resp))
    };

    let (hash, resp, cache_hit) = if let Some((h, resp)) = cached_hit {
        (h, resp, true)
    } else {
        let prog = entry.program.clone();
        let args = entry.args.clone();
        let pid = plugin_id.clone();
        let crn = corner.clone();
        let inp = inputs.clone();
        let (h, resp) = tokio::task::spawn_blocking(move || {
            let mut local_cache = PluginResultStore::new();
            run_plugin_cached(&prog, &args, &pid, &crn, &inp, timeout_ms, &mut local_cache)
                .map(|(h, r, _)| (h, r))
        })
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "code": "plugin_join_error", "message": e.to_string() })),
            )
        })?
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "code": "plugin_exec_error", "message": e })),
            )
        })?;
        state
            .plugin_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(h.clone(), resp.clone());
        (h, resp, false)
    };

    // Re-read latest document AFTER plugin execution so we never broadcast a stale revision!
    let latest_doc = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        eng.document().clone()
    };
    let _ = doc_clone;
    broadcast_state(&state, &latest_doc);
    Ok(Json(json!({
        "pluginId": plugin_id,
        "inputHash": hash,
        "cacheHit": cache_hit,
        "response": resp
    })))
}

async fn get_plugin_artifact(
    headers: HeaderMap,
    State(state): State<Arc<DaemonState>>,
    AxumPath((hash, index)): AxumPath<(String, usize)>,
) -> Result<impl IntoResponse, (StatusCode, Json<JsonValue>)> {
    require_auth(&headers, &state)?;
    let (mime, b64) = {
        let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
        let resp = cache.get(&hash).ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "code": "not_found", "message": "Plugin result not found." })),
            )
        })?;
        let art = resp.artifacts.get(index).ok_or_else(|| {
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "code": "not_found", "message": "Artifact index out of bounds." })),
            )
        })?;
        (art.mime.clone(), art.data_base64.clone())
    };
    let bytes = decode_base64(&b64).ok_or_else(|| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "code": "corrupt_artifact", "message": "Invalid base64 artifact." })),
        )
    })?;
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, mime),
            (
                axum::http::header::X_CONTENT_TYPE_OPTIONS,
                "nosniff".to_string(),
            ),
            (
                axum::http::header::CACHE_CONTROL,
                "private, max-age=31536000, immutable".to_string(),
            ),
        ],
        bytes,
    ))
}

async fn handle_socket(socket: WebSocket, state: Arc<DaemonState>) {
    let (mut sender, mut receiver) = socket.split();
    let init_msg = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let (snap, plugin_results) = {
            let cache = state.plugin_cache.lock().unwrap_or_else(|e| e.into_inner());
            (
                evaluate_document_with_plugins(eng.document(), None, &cache),
                strip_artifact_blobs(cache.entries()),
            )
        };
        let proposals: Vec<Proposal> = state
            .proposals
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect();
        serde_json::to_string(&json!({
            "type": "state",
            "revision": eng.revision(),
            "document": eng.document(),
            "snapshot": snap,
            "proposals": proposals,
            "pluginResults": plugin_results,
            "registeredPlugins": state.plugin_registry.ids()
        }))
        .unwrap_or_default()
    };
    let _ = sender.send(Message::Text(init_msg.into())).await;

    let mut rx = state.tx.subscribe();
    let send_task = tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(msg) => {
                    if sender.send(Message::Text(msg.into())).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });
    while let Some(Ok(_)) = receiver.next().await {}
    send_task.abort();
}
