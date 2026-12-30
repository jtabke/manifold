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
use manifold_eval::{evaluate_document, prepare_edit};
use manifold_graph::GraphEngine;
use manifold_protocol::{CommandBatch, Proposal};
use serde::Deserialize;
use serde_json::{json, Value as JsonValue};
use tokio::sync::broadcast;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::storage::{generate_session_token, write_file_atomic};

pub struct DaemonState {
    pub engine: Mutex<GraphEngine>,
    pub file_path: PathBuf,
    pub proposals: Mutex<BTreeMap<String, Proposal>>,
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
        .route("/ws", get(ws_handler))
        .layer(cors)
        .with_state(state)
}

pub async fn serve(
    engine: GraphEngine,
    file_path: PathBuf,
    port: u16,
    token_override: Option<String>,
) -> Result<(), String> {
    let token = token_override.unwrap_or_else(generate_session_token);
    let (tx, _) = broadcast::channel(64);
    let state = Arc::new(DaemonState {
        engine: Mutex::new(engine),
        file_path,
        proposals: Mutex::new(BTreeMap::new()),
        tx,
        token: token.clone(),
    });
    let app = build_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind {addr}: {e}"))?;
    eprintln!(
        "manifoldd listening on http://{addr} (token={token}; browser: ?daemon=http://{addr}&token={token})"
    );
    axum::serve(listener, app)
        .await
        .map_err(|e| format!("Server error: {e}"))
}

fn broadcast_state(state: &DaemonState, doc: &manifold_protocol::Document) {
    let snap = evaluate_document(doc, None);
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
        "proposals": proposals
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
    let snap = evaluate_document(eng.document(), None);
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
        "proposals": proposals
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
        prepare_edit(&eng, &batch)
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

async fn handle_socket(socket: WebSocket, state: Arc<DaemonState>) {
    let (mut sender, mut receiver) = socket.split();
    let init_msg = {
        let eng = state.engine.lock().unwrap_or_else(|e| e.into_inner());
        let snap = evaluate_document(eng.document(), None);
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
            "proposals": proposals
        }))
        .unwrap_or_default()
    };
    let _ = sender.send(Message::Text(init_msg.into())).await;

    let mut rx = state.tx.subscribe();
    let send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if sender.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });
    while let Some(Ok(_)) = receiver.next().await {}
    send_task.abort();
}
