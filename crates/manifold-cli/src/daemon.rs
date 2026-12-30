//! Live `manifoldd` HTTP + WebSocket daemon for browser <-> BYO-Agent real-time sync.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use manifold_eval::{evaluate_document, prepare_edit};
use manifold_graph::GraphEngine;
use manifold_protocol::{CommandBatch, Proposal};
use serde_json::{json, Value as JsonValue};
use tokio::sync::broadcast;
use tower_http::cors::CorsLayer;

pub struct DaemonState {
    pub engine: Mutex<GraphEngine>,
    pub file_path: PathBuf,
    pub proposals: Mutex<BTreeMap<String, Proposal>>,
    pub tx: broadcast::Sender<String>,
}

pub fn build_router(state: Arc<DaemonState>) -> Router {
    Router::new()
        .route("/api/state", get(get_state))
        .route("/api/archive", get(get_archive))
        .route("/api/dispatch", post(post_dispatch))
        .route("/api/proposals", post(post_proposal))
        .route("/api/proposals/{id}/apply", post(post_apply_proposal))
        .route("/api/proposals/{id}/dismiss", post(post_dismiss_proposal))
        .route("/ws", get(ws_handler))
        .layer(CorsLayer::permissive())
        .with_state(state)
}

pub async fn serve(engine: GraphEngine, file_path: PathBuf, port: u16) -> Result<(), String> {
    let (tx, _) = broadcast::channel(64);
    let state = Arc::new(DaemonState {
        engine: Mutex::new(engine),
        file_path,
        proposals: Mutex::new(BTreeMap::new()),
        tx,
    });
    let app = build_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .map_err(|e| format!("Failed to bind {addr}: {e}"))?;
    eprintln!("manifoldd listening on http://{addr} (WS: ws://{addr}/ws)");
    axum::serve(listener, app)
        .await
        .map_err(|e| format!("Server error: {e}"))
}

async fn get_state(State(state): State<Arc<DaemonState>>) -> Json<JsonValue> {
    let eng = state.engine.lock().unwrap();
    let snap = evaluate_document(eng.document(), None);
    let proposals: Vec<Proposal> = state.proposals.lock().unwrap().values().cloned().collect();
    Json(json!({
        "document": eng.document(),
        "snapshot": snap,
        "proposals": proposals
    }))
}

async fn get_archive(
    State(state): State<Arc<DaemonState>>,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    let bytes = {
        let eng = state.engine.lock().unwrap();
        eng.save_archive()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    };
    Ok(([(axum::http::header::CONTENT_TYPE, "application/zip")], bytes))
}

async fn post_dispatch(
    State(state): State<Arc<DaemonState>>,
    Json(batch): Json<CommandBatch>,
) -> Result<Json<JsonValue>, (StatusCode, String)> {
    let (res, doc_json, snap) = {
        let mut eng = state.engine.lock().unwrap();
        let res = eng
            .apply_batch(&batch)
            .map_err(|e| (StatusCode::CONFLICT, e.to_string()))?;
        let bytes = eng
            .save_archive()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        std::fs::write(&state.file_path, bytes)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        let snap = evaluate_document(eng.document(), None);
        (res, eng.document().clone(), snap)
    };
    let msg = serde_json::to_string(&json!({
        "type": "state",
        "document": doc_json,
        "snapshot": snap
    }))
    .unwrap();
    let _ = state.tx.send(msg);
    Ok(Json(json!({
        "revision": res.revision,
        "aliases": res.aliases,
        "diff": res.diff
    })))
}

async fn post_proposal(
    State(state): State<Arc<DaemonState>>,
    Json(batch): Json<CommandBatch>,
) -> Json<Proposal> {
    let proposal = {
        let eng = state.engine.lock().unwrap();
        prepare_edit(&eng, &batch)
    };
    if proposal.can_apply {
        state
            .proposals
            .lock()
            .unwrap()
            .insert(proposal.proposal_id.clone(), proposal.clone());
        let msg = serde_json::to_string(&json!({
            "type": "proposal",
            "proposal": proposal
        }))
        .unwrap();
        let _ = state.tx.send(msg);
    }
    Json(proposal)
}

async fn post_apply_proposal(
    State(state): State<Arc<DaemonState>>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<JsonValue>, (StatusCode, String)> {
    let proposal = state
        .proposals
        .lock()
        .unwrap()
        .remove(&id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, format!("Proposal {id} not found.")))?;
    let (doc_clone, snap) = {
        let mut eng = state.engine.lock().unwrap();
        eng.apply_batch(&proposal.batch)
            .map_err(|e| (StatusCode::CONFLICT, e.to_string()))?;
        let bytes = eng
            .save_archive()
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        std::fs::write(&state.file_path, bytes)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (eng.document().clone(), evaluate_document(eng.document(), None))
    };
    let msg = serde_json::to_string(&json!({
        "type": "state",
        "document": doc_clone,
        "snapshot": snap
    }))
    .unwrap();
    let _ = state.tx.send(msg);
    Ok(Json(json!({ "applied": id, "revision": doc_clone.revision })))
}

async fn post_dismiss_proposal(
    State(state): State<Arc<DaemonState>>,
    AxumPath(id): AxumPath<String>,
) -> Json<JsonValue> {
    state.proposals.lock().unwrap().remove(&id);
    let msg = serde_json::to_string(&json!({
        "type": "proposalDismissed",
        "proposalId": id
    }))
    .unwrap();
    let _ = state.tx.send(msg);
    Json(json!({ "dismissed": id }))
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<DaemonState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: Arc<DaemonState>) {
    let (mut sender, mut receiver) = socket.split();
    // Send initial state immediately on connect
    let init_msg = {
        let eng = state.engine.lock().unwrap();
        let snap = evaluate_document(eng.document(), None);
        serde_json::to_string(&json!({
            "type": "state",
            "document": eng.document(),
            "snapshot": snap
        }))
        .unwrap()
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
