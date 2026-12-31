//! `manifold` — Unified native CLI, `manifoldd` HTTP+WS daemon, MCP server, and Plugin runner.

mod daemon;
mod export;
mod mcp;
mod plugin_host;
mod storage;

use std::collections::BTreeMap;
use std::path::PathBuf;

use clap::{Parser, Subcommand};
use manifold_eval::{evaluate_document, prepare_edit, PluginResultStore};
use manifold_graph::GraphEngine;
use manifold_protocol::CommandBatch;
use manifold_units::Quantity;

use crate::export::{export_workspace_with_assets, ExportFormat};
use crate::mcp::McpContext;
use crate::plugin_host::{describe_plugin, run_plugin_cached, PluginRegistry};
use crate::storage::write_file_atomic;

const MAX_WORKSPACE_FILE_BYTES: u64 = 256 * 1024 * 1024;

fn is_json_workspace_path(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

/// Transparently load either a `.manifold` ZIP archive or a canonical `.json` workspace
/// (auto-detected by `.json` extension or leading `{`).
fn load_workspace(path: &std::path::Path) -> Result<GraphEngine, String> {
    let meta = std::fs::metadata(path)
        .map_err(|e| format!("Cannot open workspace '{}': {e}", path.display()))?;
    if meta.is_dir() {
        return Err(format!(
            "Workspace path '{}' is a directory, expected a .manifold or .json file.",
            path.display()
        ));
    }
    if meta.len() == 0 {
        return Err(format!(
            "Workspace file '{}' is empty (0 bytes).",
            path.display()
        ));
    }
    if meta.len() > MAX_WORKSPACE_FILE_BYTES {
        return Err(format!(
            "Workspace file '{}' ({} bytes) exceeds 256 MiB limit.",
            path.display(),
            meta.len()
        ));
    }
    let bytes =
        std::fs::read(path).map_err(|e| format!("Failed reading '{}': {e}", path.display()))?;
    if is_json_workspace_path(path) || manifold_graph::is_canonical_json_bytes(&bytes) {
        GraphEngine::load_canonical_json(&bytes).map_err(|e| e.to_string())
    } else {
        GraphEngine::load_archive(&bytes).map_err(|e| e.to_string())
    }
}

/// Atomically persist a workspace as canonical JSON when `path` ends with `.json`,
/// otherwise as a `.manifold` v2 ZIP archive.
fn save_workspace(eng: &GraphEngine, path: &std::path::Path) -> Result<(), String> {
    if is_json_workspace_path(path) {
        let json = eng.save_canonical_json().map_err(|e| e.to_string())?;
        write_file_atomic(path, json.as_bytes())
    } else {
        let bytes = eng.save_archive().map_err(|e| e.to_string())?;
        write_file_atomic(path, &bytes)
    }
}

#[derive(Parser)]
#[command(
    name = "manifold",
    version,
    about = "Manifold — Rust-native spatial engineering engine, MCP server, and compute plugin host"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Create a new `.manifold` archive or `.json` canonical workspace.
    Init {
        file: PathBuf,
        #[arg(long, default_value = "manifold-workspace")]
        id: String,
        #[arg(long)]
        force: bool,
    },
    /// Evaluate and print a structured JSON summary of a `.manifold` or `.json` workspace.
    Inspect { file: PathBuf },
    /// Export an evaluated workspace as Markdown, CSV, canonical JSON, or interactive HTML.
    Export {
        file: PathBuf,
        #[arg(long, value_enum, default_value_t = ExportFormat::Md)]
        format: ExportFormat,
        #[arg(long)]
        case: Option<String>,
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Stage a CommandBatch JSON file (or inline JSON) and print the Proposal diff without mutating.
    Prepare {
        file: PathBuf,
        #[arg(long)]
        batch: String,
    },
    /// Apply a CommandBatch JSON file (or inline JSON) atomically to a `.manifold` workspace.
    Apply {
        file: PathBuf,
        #[arg(long)]
        batch: String,
    },
    /// Run the universal MCP server over stdio (`< 6 KB` schema, 5 orthogonal tools).
    Mcp {
        file: PathBuf,
        #[arg(long)]
        daemon: Option<String>,
        #[arg(long)]
        token: Option<String>,
        #[arg(long)]
        plugins: Option<PathBuf>,
        #[arg(long)]
        allow_direct_apply: bool,
    },
    /// Start the live `manifoldd` HTTP + WebSocket daemon for browser <-> agent sync.
    Serve {
        file: PathBuf,
        #[arg(long, default_value_t = 7742)]
        port: u16,
        #[arg(long)]
        token: Option<String>,
        #[arg(long)]
        plugins: Option<PathBuf>,
    },
    /// Describe or execute a trusted local compute plugin (JSON-RPC 2.0 over stdio).
    Plugin {
        #[arg(long)]
        describe: bool,
        #[arg(long, default_value = "custom.plugin")]
        plugin_id: String,
        #[arg(long, default_value = "nominal")]
        corner: String,
        #[arg(long, default_value = "{}")]
        inputs: String,
        #[arg(long, default_value_t = 10_000)]
        timeout_ms: u32,
        program: String,
        #[arg(trailing_var_arg = true)]
        args: Vec<String>,
    },
}

fn load_or_create_for_server(path: &std::path::Path) -> Result<GraphEngine, String> {
    if path.exists() {
        load_workspace(path)
    } else {
        eprintln!("Creating new workspace at {}", path.display());
        let eng = GraphEngine::new(
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("workspace"),
        );
        save_workspace(&eng, path)?;
        Ok(eng)
    }
}

fn parse_batch_arg(raw: &str) -> Result<CommandBatch, String> {
    let text = if std::path::Path::new(raw).exists() {
        std::fs::read_to_string(raw).map_err(|e| e.to_string())?
    } else {
        raw.to_string()
    };
    serde_json::from_str(&text).map_err(|e| format!("Invalid CommandBatch JSON: {e}"))
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let res: Result<(), String> = match cli.command {
        Commands::Init { file, id, force } => {
            if file.exists() && !force {
                Err(format!(
                    "Workspace '{}' already exists (pass --force to overwrite).",
                    file.display()
                ))
            } else {
                let eng = GraphEngine::new(id);
                save_workspace(&eng, &file)
            }
        }
        Commands::Inspect { file } => load_workspace(&file).and_then(|eng| {
            let snap = evaluate_document(eng.document(), None);
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "document": eng.document(),
                    "snapshot": snap
                }))
                .map_err(|e| e.to_string())?
            );
            Ok(())
        }),
        Commands::Export {
            file,
            format,
            case,
            out,
        } => load_workspace(&file).and_then(|eng| {
            let rendered = export_workspace_with_assets(
                eng.document(),
                eng.assets(),
                format,
                case.as_deref(),
            )?;
            if let Some(out_path) = out {
                write_file_atomic(&out_path, rendered.as_bytes())?;
            } else {
                print!("{rendered}");
            }
            Ok(())
        }),
        Commands::Prepare { file, batch } => load_workspace(&file).and_then(|eng| {
            let b = parse_batch_arg(&batch)?;
            let prop = prepare_edit(&eng, &b);
            println!(
                "{}",
                serde_json::to_string_pretty(&prop).map_err(|e| e.to_string())?
            );
            Ok(())
        }),
        Commands::Apply { file, batch } => load_workspace(&file).and_then(|mut eng| {
            let b = parse_batch_arg(&batch)?;
            let applied = eng.apply_batch(&b).map_err(|e| e.to_string())?;
            save_workspace(&eng, &file)?;
            println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({
                    "revision": applied.revision,
                    "aliases": applied.aliases,
                    "diff": applied.diff
                }))
                .map_err(|e| e.to_string())?
            );
            Ok(())
        }),
        Commands::Mcp {
            file,
            daemon,
            token,
            plugins,
            allow_direct_apply,
        } => {
            let daemon = daemon.or_else(|| std::env::var("MANIFOLD_DAEMON_URL").ok());
            let token = token.or_else(|| std::env::var("MANIFOLD_DAEMON_TOKEN").ok());
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            registry.and_then(|plugin_registry| {
                let eng = if daemon.is_some() {
                    GraphEngine::new("daemon-remote")
                } else {
                    load_or_create_for_server(&file)?
                };
                let mut ctx = McpContext::new(eng, Some(file));
                ctx.daemon_url = daemon;
                ctx.daemon_token = token;
                ctx.allow_direct_apply = allow_direct_apply;
                ctx.plugin_registry = plugin_registry;
                mcp::run_mcp_stdio(&mut ctx).map_err(|e| e.to_string())
            })
        }
        Commands::Serve {
            file,
            port,
            token,
            plugins,
        } => {
            let token = token.or_else(|| std::env::var("MANIFOLD_DAEMON_TOKEN").ok());
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            match registry.and_then(|reg| load_or_create_for_server(&file).map(|eng| (eng, reg))) {
                Ok((eng, reg)) => daemon::serve(eng, file, port, token, reg).await,
                Err(e) => Err(e),
            }
        }
        Commands::Plugin {
            describe,
            plugin_id,
            corner,
            inputs,
            timeout_ms,
            program,
            args,
        } => {
            if describe {
                describe_plugin(&program, &args).and_then(|m| {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?
                    );
                    Ok(())
                })
            } else {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&inputs)
                    .map_err(|e| format!("Invalid --inputs JSON: {e}"))
                    .and_then(|raw| {
                        let mut parsed = BTreeMap::new();
                        for (k, v) in raw {
                            let val = v
                                .get("value")
                                .and_then(serde_json::Value::as_f64)
                                .ok_or_else(|| format!("Input '{k}' missing numeric 'value'"))?;
                            let unit = v
                                .get("unit")
                                .and_then(serde_json::Value::as_str)
                                .unwrap_or("1");
                            let q = Quantity::from_unit(val, unit).map_err(|e| e.to_string())?;
                            parsed.insert(k, q);
                        }
                        let mut cache = PluginResultStore::new();
                        let (hash, resp, hit) = run_plugin_cached(
                            &program,
                            &args,
                            &plugin_id,
                            &corner,
                            &parsed,
                            timeout_ms,
                            &mut cache,
                        )?;
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&serde_json::json!({
                                "inputHash": hash,
                                "cacheHit": hit,
                                "response": resp
                            }))
                            .map_err(|e| e.to_string())?
                        );
                        Ok(())
                    })
            }
        }
    };

    if let Err(e) = res {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::export_workspace;
    use manifold_protocol::{
        Card, Command, CommandBatch, ModelLayer, PlaneState, Rect, Tab, TabFidelity,
    };
    use serde_json::json;

    #[test]
    fn mcp_schema_is_strictly_under_6kb_and_roundtrips_inspect_and_prepare_edit() {
        let tools = mcp::mcp_tools_list();
        let schema_bytes = serde_json::to_string(&tools).unwrap().len();
        assert!(
            schema_bytes < 6144,
            "MCP tools/list schema must be < 6 KB, got {schema_bytes} bytes"
        );

        let mut ctx = McpContext::new(GraphEngine::new("mcp-test"), None);

        // JSON-RPC ping & unknown method (-32601)
        let ping = mcp::handle_mcp_request(&json!({"jsonrpc":"2.0","id":0,"method":"ping"}), &mut ctx).unwrap();
        assert!(ping["result"].is_object());
        let unknown = mcp::handle_mcp_request(&json!({"jsonrpc":"2.0","id":99,"method":"bogus"}), &mut ctx).unwrap();
        assert_eq!(unknown["error"]["code"], -32601);

        // capabilities(topic="link") returns concrete link schema
        let cap = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": "capabilities", "arguments": { "topic": "link" } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(cap["result"]["isError"], false);
        assert!(cap["result"]["content"][0]["text"].as_str().unwrap().contains("anchorVariants"));

        let inspect_req = json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": { "name": "inspect_graph", "arguments": {} }
        });
        let resp = mcp::handle_mcp_request(&inspect_req, &mut ctx).unwrap();
        assert_eq!(resp["result"]["isError"], false);
        let text = resp["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("\"docId\":\"mcp-test\""));

        // Stage a Card addition via `prepare_edit` (apply: false -> does not mutate live graph!)
        let add_batch = CommandBatch {
            expected_revision: 0,
            summary: Some("Add solar card".into()),
            commands: vec![Command::AddCard {
                card: Card {
                    id: String::new(),
                    name: "Solar Array".into(),
                    revision: 0,
                    bounds: Rect {
                        x: 0.0,
                        y: 0.0,
                        width: 240.0,
                        height: 120.0,
                    },
                    planes: [
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                    ],
                    tags: vec!["power".into()],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    parent_id: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "default".into(),
                            name: "Default".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec!["P_out = 12 kW".into(), "P_out >= 10 kW".into()],
                            note: None,
                        }],
                        active_tab: "default".into(),
                        symbols: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
                alias: Some("solar".into()),
            }],
        };
        let prep_req = json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "prepare_edit", "arguments": { "batch": add_batch, "apply": false } }
        });
        let prep_resp = mcp::handle_mcp_request(&prep_req, &mut ctx).unwrap();
        assert_eq!(prep_resp["result"]["isError"], false);
        let prep_text = prep_resp["result"]["content"][0]["text"].as_str().unwrap();
        assert!(prep_text.contains("\"canApply\":true"), "{prep_text}");
        assert_eq!(ctx.engine.document().cards.len(), 0);

        // Unregistered plugin is rejected with isError=true (no RCE escape hatch!)
        let bad_plug = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": { "name": "run_plugin", "arguments": { "pluginId": "evil.shell", "inputs": {} } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(bad_plug["result"]["isError"], true);

        // capabilities(topic="explore") lists the 3 new breakthrough actions
        let cap_exp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 5, "method": "tools/call",
                "params": { "name": "capabilities", "arguments": { "topic": "explore" } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(cap_exp["result"]["isError"], false);
        let cap_exp_text = cap_exp["result"]["content"][0]["text"].as_str().unwrap();
        assert!(cap_exp_text.contains("feasible_map_2d"));
        assert!(cap_exp_text.contains("back_solve"));
        assert!(cap_exp_text.contains("adversarial_stress"));

        // Apply a 2-knob card with uncertainty and test all 3 new MCP explore actions
        let apply_batch = CommandBatch {
            expected_revision: 0,
            summary: Some("Add test thermal card".into()),
            commands: vec![Command::AddCard {
                card: Card {
                    id: "c1".into(),
                    name: "Radiator".into(),
                    revision: 0,
                    bounds: Rect {
                        x: 0.0,
                        y: 0.0,
                        width: 240.0,
                        height: 120.0,
                    },
                    planes: [
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                    ],
                    tags: vec!["thermal".into()],
                    muted: false,
                    count: 2.0,
                    active_count: None,
                    parent_id: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "default".into(),
                            name: "Default".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec![
                                "Q = 100 ± 10 W".into(),
                                "R_th = 0.9 K/W".into(),
                                "T_amb = 25 °C".into(),
                                "T_j = T_amb + Q * R_th".into(),
                                "T_j <= 100 °C".into(),
                            ],
                            note: None,
                        }],
                        active_tab: "default".into(),
                        symbols: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
                alias: None,
            }],
        };
        let apply_resp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 6, "method": "tools/call",
                "params": { "name": "prepare_edit", "arguments": { "batch": apply_batch, "apply": true } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(apply_resp["result"]["isError"], false);

        for (req_id, action, extra) in [
            (7, "feasible_map_2d", json!({ "resolution": 7 })),
            (8, "back_solve", json!({ "targetMarginPct": 2.0 })),
            (9, "adversarial_stress", json!({})),
        ] {
            let mut arguments = extra;
            arguments
                .as_object_mut()
                .unwrap()
                .insert("action".into(), json!(action));
            let r = mcp::handle_mcp_request(
                &json!({
                    "jsonrpc": "2.0", "id": req_id, "method": "tools/call",
                    "params": { "name": "explore", "arguments": arguments }
                }),
                &mut ctx,
            )
            .unwrap();
            assert_eq!(r["result"]["isError"], false, "action {action} failed: {r}");
        }
    }

    #[test]
    fn python_compute_plugin_end_to_end_describe_eval_cache_and_graph_wiring() {
        let plugin_script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/lunar_radiator.py");
        let args = vec![plugin_script.to_string_lossy().to_string()];

        // 1. Describe manifest
        let manifest = describe_plugin("python3", &args).expect("describe python plugin");
        assert_eq!(manifest.id, "thermal.lunar_radiator");
        assert_eq!(manifest.outputs.len(), 2);

        // 2. Evaluate with SI unit verification + content-hash caching
        let mut inputs = BTreeMap::new();
        inputs.insert("Q_reject".into(), Quantity::from_unit(15.0, "kW").unwrap());
        inputs.insert("T_rad".into(), Quantity::from_unit(330.0, "K").unwrap());
        inputs.insert("T_sink".into(), Quantity::from_unit(250.0, "K").unwrap());
        inputs.insert("emissivity".into(), Quantity::from_unit(0.88, "1").unwrap());

        let mut cache = PluginResultStore::new();
        let (h1, r1, hit1) = run_plugin_cached(
            "python3",
            &args,
            "thermal.lunar_radiator",
            "lunar-noon",
            &inputs,
            5_000,
            &mut cache,
        )
        .expect("eval python plugin");
        assert!(!hit1);
        assert!(r1.outputs.contains_key("A_rad"));
        assert!(r1.outputs.contains_key("q_flux"));

        // Second call with identical inputs must hit the content-hash cache!
        let (h2, _r2, hit2) = run_plugin_cached(
            "python3",
            &args,
            "thermal.lunar_radiator",
            "lunar-noon",
            &inputs,
            5_000,
            &mut cache,
        )
        .expect("cached eval");
        assert!(hit2);
        assert_eq!(h1, h2);

        // 3. Verify registered plugin invocation via MCP `run_plugin` (describe + evaluate)
        let mut ctx = McpContext::new(GraphEngine::new("plugin-mcp"), None);
        ctx.plugin_registry.plugins.insert(
            "thermal.lunar_radiator".into(),
            plugin_host::RegisteredPlugin {
                program: "python3".into(),
                args: args.clone(),
            },
        );
        let desc_resp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 10, "method": "tools/call",
                "params": { "name": "run_plugin", "arguments": { "action": "describe", "pluginId": "thermal.lunar_radiator" } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(desc_resp["result"]["isError"], false);
        assert!(desc_resp["result"]["content"][0]["text"].as_str().unwrap().contains("A_rad"));

        let eval_resp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 11, "method": "tools/call",
                "params": {
                    "name": "run_plugin",
                    "arguments": {
                        "pluginId": "thermal.lunar_radiator",
                        "corner": "nominal",
                        "inputs": {
                            "Q_reject": { "value": 15.0, "unit": "kW" },
                            "T_rad": { "value": 330.0, "unit": "K" },
                            "T_sink": { "value": 250.0, "unit": "K" },
                            "emissivity": { "value": 0.88, "unit": "1" }
                        }
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(eval_resp["result"]["isError"], false);
        assert!(eval_resp["result"]["content"][0]["text"].as_str().unwrap().contains("A_rad"));

        // 4. Verify real end-to-end Compute Plugin Card lifecycle via MCP inspect_graph + run_plugin(cardId)
        let beam_script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/cantilever_beam.py");
        let mut beam_eng = GraphEngine::new("beam-plugin-card");
        beam_eng
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add cantilever beam plugin card".into()),
                commands: vec![Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "beam".into(),
                        name: "Cantilever Beam".into(),
                        parent_id: None,
                        revision: 0,
                        bounds: Rect {
                            x: 0.0,
                            y: 0.0,
                            width: 280.0,
                            height: 180.0,
                        },
                        planes: [
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                        ],
                        tags: vec!["structures".into()],
                        muted: false,
                        count: 1.0,
                        active_count: None,
                        visual: None,
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "fea".into(),
                                name: "Cantilever".into(),
                                fidelity: TabFidelity::Plugin {
                                    plugin_id: "structural.cantilever_beam".into(),
                                },
                                lines: vec![
                                    "F = 1200 N".into(),
                                    "L = 1.5 m".into(),
                                    "E = 69 GPa".into(),
                                    "b = 0.04 m".into(),
                                    "h = 0.06 m".into(),
                                    "sigma_max <= 100 MPa".into(),
                                ],
                                note: None,
                            }],
                            active_tab: "fea".into(),
                            symbols: BTreeMap::new(),
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                }],
            })
            .expect("add beam card");

        let mut beam_ctx = McpContext::new(beam_eng, None);
        beam_ctx.plugin_registry.plugins.insert(
            "structural.cantilever_beam".into(),
            plugin_host::RegisteredPlugin {
                program: "python3".into(),
                args: vec![beam_script.to_string_lossy().to_string()],
            },
        );
        // Before running plugin: inspect_graph must report pendingPlugins
        let insp1 = mcp::handle_mcp_request(
            &json!({ "jsonrpc": "2.0", "id": 12, "method": "tools/call", "params": { "name": "inspect_graph", "arguments": {} } }),
            &mut beam_ctx,
        )
        .unwrap();
        let insp1_json: serde_json::Value =
            serde_json::from_str(insp1["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(insp1_json["pendingPlugins"].as_array().unwrap().len(), 1);
        assert_eq!(insp1_json["pendingPlugins"][0]["cardId"], "beam");

        // Run plugin by cardId (auto-resolving local inputs!)
        let run_card = mcp::handle_mcp_request(
            &json!({ "jsonrpc": "2.0", "id": 13, "method": "tools/call", "params": { "name": "run_plugin", "arguments": { "cardId": "beam" } } }),
            &mut beam_ctx,
        )
        .unwrap();
        assert_eq!(run_card["result"]["isError"], false);

        // After running plugin: pendingPlugins is empty and sigma_max <= 100 MPa passes!
        let insp2 = mcp::handle_mcp_request(
            &json!({ "jsonrpc": "2.0", "id": 14, "method": "tools/call", "params": { "name": "inspect_graph", "arguments": {} } }),
            &mut beam_ctx,
        )
        .unwrap();
        let insp2_json: serde_json::Value =
            serde_json::from_str(insp2["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert!(insp2_json.get("pendingPlugins").is_none());
        assert_eq!(insp2_json["passingGates"], 1);
        assert_eq!(insp2_json["totalGates"], 1);
    }

    #[test]
    fn mcp_capabilities_have_zero_schema_drift_and_examples_deserialize() {
        let mut ctx = McpContext::new(GraphEngine::new("schema-check"), None);
        let forbidden = [
            "@alias",
            "@reactor",
            "@bus",
            "\"mode\":\"overlay\"",
            "\"mode\": \"overlay\"",
            "free|sacred|bound",
            "mass|power|cost|volume",
        ];

        for topic in ["commands", "card", "link", "case", "explore"] {
            let resp = mcp::handle_mcp_request(
                &json!({
                    "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                    "params": { "name": "capabilities", "arguments": { "topic": topic } }
                }),
                &mut ctx,
            )
            .unwrap();
            assert_eq!(resp["result"]["isError"], false, "topic {topic} errored");
            let text = resp["result"]["content"][0]["text"].as_str().unwrap();
            for bad in forbidden {
                assert!(
                    !text.contains(bad),
                    "capabilities(topic={topic}) contains outdated schema token '{bad}': {text}"
                );
            }

            let parsed: serde_json::Value = serde_json::from_str(text).unwrap();
            if matches!(topic, "card" | "link" | "case") {
                let example = parsed
                    .get("example")
                    .unwrap_or_else(|| panic!("topic '{topic}' missing example"));
                let _cmd: Command = serde_json::from_value(example.clone()).unwrap_or_else(|e| {
                    panic!("topic '{topic}' example failed to deserialize into Command: {e}\n{example}")
                });
            }
            if topic == "commands" {
                assert!(text.contains("$alias"), "commands topic must document $alias");
            }
            if topic == "card" {
                let sm = &parsed["symbolMeta"];
                assert_eq!(sm["lock"], "tunable|sacred");
                assert_eq!(sm["rollup"], "sum|max|min");
                assert_eq!(sm["scaleBy"], "none|installedCount|activeCount");
            }
            if topic == "link" {
                assert!(text.contains("$reactor"));
                assert!(text.contains("$bus"));
            }
            if topic == "case" {
                assert_eq!(parsed["example"]["case"]["kind"]["kind"], "overlay");
                assert!(parsed["example"]["case"]["overrides"].is_object());
            }
        }
    }

    #[test]
    fn mcp_sweep_output_filter_matches_middle_dot_separator() {
        let mut eng = GraphEngine::new("sweep-filter");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add sweep test card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "c1".into(),
                    name: "Drive".into(),
                    parent_id: None,
                    revision: 0,
                    bounds: Rect {
                        x: 0.0,
                        y: 0.0,
                        width: 240.0,
                        height: 120.0,
                    },
                    planes: [
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                    ],
                    tags: vec![],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "default".into(),
                            name: "Default".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec![
                                "I = 10 A".into(),
                                "R = 0.5 ohm".into(),
                                "P_loss = I^2 * R".into(),
                            ],
                            note: None,
                        }],
                        active_tab: "default".into(),
                        symbols: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            }],
        })
        .unwrap();

        let mut ctx = McpContext::new(eng, None);
        let resp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 5, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": {
                        "action": "sweep",
                        "cardId": "c1",
                        "symbol": "I",
                        "min": 5.0,
                        "max": 15.0,
                        "steps": 5,
                        "outputs": ["P_loss"]
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(resp["result"]["isError"], false);
        let val: serde_json::Value =
            serde_json::from_str(resp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        let series = val["series"].as_object().unwrap();
        assert_eq!(series.len(), 1, "expected only P_loss series, got: {series:?}");
        assert!(series.contains_key("Drive · P_loss"));
    }

    #[test]
    fn export_markdown_and_csv_include_summary_budgets_gates_and_case_filter() {
        use manifold_protocol::{
            Case, CaseKind, CaseStatus, MultiplicityScale, RollupKind, SymbolLock, SymbolMeta,
        };

        let mut eng = GraphEngine::new("export-demo");
        let mut syms_a = BTreeMap::new();
        syms_a.insert(
            "mass_unit".into(),
            SymbolMeta {
                unit: Some("kg".into()),
                rollup: Some(RollupKind::Sum),
                bus_op: None,
                scale_by: MultiplicityScale::InstalledCount,
                lock: SymbolLock::Sacred,
                provenance: None,
            },
        );
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Build export test workspace".into()),
            commands: vec![
                Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "c1".into(),
                        name: "Power Module".into(),
                        parent_id: None,
                        revision: 0,
                        bounds: Rect {
                            x: 0.0,
                            y: 0.0,
                            width: 240.0,
                            height: 120.0,
                        },
                        planes: [
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                        ],
                        tags: vec!["electrical".into()],
                        muted: false,
                        count: 2.0,
                        active_count: Some(2.0),
                        visual: None,
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "default".into(),
                                name: "Default".into(),
                                fidelity: TabFidelity::Equations,
                                lines: vec![
                                    "mass_unit = 4.5 kg".into(),
                                    "P = 200 W".into(),
                                    "P <= 250 W".into(),
                                ],
                                note: None,
                            }],
                            active_tab: "default".into(),
                            symbols: syms_a,
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                },
                Command::UpsertCase {
                    case: Case {
                        id: "overload".into(),
                        name: "Overload Corner".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("c1.P".into(), "300 W".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
            ],
        })
        .unwrap();

        // Markdown export on nominal active case
        let md = export_workspace(eng.document(), ExportFormat::Md, None).unwrap();
        assert!(md.contains("# Manifold Design Review Report: export-demo"));
        assert!(md.contains("## Workspace Summary"));
        assert!(md.contains("## Cases"));
        assert!(md.contains("## Rolled-Up Budgets"));
        assert!(md.contains("## Gates & Margins"));
        assert!(md.contains("Power Module"));
        assert!(md.contains("**PASS**"));
        assert!(md.contains("sacred"), "md output:\n{md}");

        // Markdown export on overload case shows FAIL
        let md_ov = export_workspace(eng.document(), ExportFormat::Md, Some("overload")).unwrap();
        assert!(md_ov.contains("**FAIL**"));

        // CSV export on nominal case
        let csv = export_workspace(eng.document(), ExportFormat::Csv, None).unwrap();
        let lines: Vec<&str> = csv.lines().collect();
        assert_eq!(
            lines[0],
            "card_id,card_name,tags,muted,entry_type,symbol,value,unit,formatted,pass,margin_pct,rollup,lock"
        );
        assert!(csv.contains("c1,Power Module,electrical,false,symbol,mass_unit,"));
        assert!(csv.contains(",sum,sacred"));
        assert!(csv.contains("c1,Power Module,electrical,false,gate,P <= 250 W,"));
        assert!(csv.contains(",true,"));

        // Unknown case produces an explicit error
        assert!(export_workspace(eng.document(), ExportFormat::Csv, Some("no-such-case")).is_err());
    }

    #[test]
    fn canonical_json_cli_export_and_transparent_load_save_roundtrip() {
        let mut eng = GraphEngine::new("cli-json-demo");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add test card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "c1".into(),
                    name: "Controller".into(),
                    parent_id: None,
                    revision: 0,
                    bounds: Rect {
                        x: 20.0,
                        y: 30.0,
                        width: 240.0,
                        height: 120.0,
                    },
                    planes: [
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                        PlaneState { visible: true, opacity: 1.0 },
                    ],
                    tags: vec!["avionics".into()],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "default".into(),
                            name: "Default".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec!["V = 28 V".into(), "I = 2 A".into(), "P = V * I".into()],
                            note: None,
                        }],
                        active_tab: "default".into(),
                        symbols: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            }],
        })
        .unwrap();

        // Export to canonical JSON format
        let exported = export_workspace_with_assets(
            eng.document(),
            eng.assets(),
            ExportFormat::Json,
            None,
        )
        .unwrap();
        assert!(exported.ends_with('\n'));
        assert!(exported.contains("\"format\": \"manifold-json-v2\""));

        // Save to a temp .manifold.json path, load transparently, and evaluate (inspect)
        let tmp_dir = std::env::temp_dir();
        let pid = std::process::id();
        let json_path = tmp_dir.join(format!("manifold-test-{pid}.manifold.json"));
        let zip_path = tmp_dir.join(format!("manifold-test-{pid}.manifold"));
        let noext_json_path = tmp_dir.join(format!("manifold-test-{pid}-autodetect"));

        save_workspace(&eng, &json_path).unwrap();
        let raw_json = std::fs::read_to_string(&json_path).unwrap();
        assert_eq!(raw_json, exported);

        let loaded_json = load_workspace(&json_path).unwrap();
        assert_eq!(loaded_json.document(), eng.document());
        let snap = evaluate_document(loaded_json.document(), None);
        assert!(snap.cards["c1"].symbols.contains_key("P"));

        // Auto-detect leading '{' even without a .json extension
        write_file_atomic(&noext_json_path, exported.as_bytes()).unwrap();
        let loaded_auto = load_workspace(&noext_json_path).unwrap();
        assert_eq!(loaded_auto.document(), eng.document());

        // ZIP path still saves/loads binary archive transparently
        save_workspace(&eng, &zip_path).unwrap();
        let loaded_zip = load_workspace(&zip_path).unwrap();
        assert_eq!(loaded_zip.document(), eng.document());

        let _ = std::fs::remove_file(&json_path);
        let _ = std::fs::remove_file(&zip_path);
        let _ = std::fs::remove_file(&noext_json_path);
    }

    #[test]
    fn export_html_self_contained_topology_budgets_gates_and_xss_escaping() {
        use manifold_protocol::{
            Case, CaseKind, CaseStatus, Link, LinkAnchor, LinkKind, MultiplicityScale, RollupKind,
            SymbolLock, SymbolMeta,
        };

        let xss_payload = "</script><script>alert('xss')</script>";
        let mut eng = GraphEngine::new(format!("review-{xss_payload}"));
        let mut syms = BTreeMap::new();
        syms.insert(
            "m".into(),
            SymbolMeta {
                unit: Some("kg".into()),
                rollup: Some(RollupKind::Sum),
                bus_op: None,
                scale_by: MultiplicityScale::InstalledCount,
                lock: SymbolLock::Sacred,
                provenance: None,
            },
        );
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Build HTML export test workspace".into()),
            commands: vec![
                Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "c1".into(),
                        name: format!("Source <img src=x onerror=alert(1)> {xss_payload}"),
                        parent_id: None,
                        revision: 0,
                        bounds: Rect {
                            x: 0.0,
                            y: 0.0,
                            width: 240.0,
                            height: 120.0,
                        },
                        planes: [
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                        ],
                        tags: vec!["sub-a".into(), "<script>tag</script>".into()],
                        muted: false,
                        count: 2.0,
                        active_count: Some(2.0),
                        visual: None,
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "default".into(),
                                name: "Default".into(),
                                fidelity: TabFidelity::Equations,
                                lines: vec![
                                    "m = 5 kg".into(),
                                    "P_out = 100 W".into(),
                                    "P_out >= 80 W".into(),
                                ],
                                note: None,
                            }],
                            active_tab: "default".into(),
                            symbols: syms,
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                },
                Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "c2".into(),
                        name: "Load Stage".into(),
                        parent_id: None,
                        revision: 0,
                        bounds: Rect {
                            x: 340.0,
                            y: 20.0,
                            width: 240.0,
                            height: 120.0,
                        },
                        planes: [
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                        ],
                        tags: vec!["sub-b".into()],
                        muted: false,
                        count: 1.0,
                        active_count: None,
                        visual: None,
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "default".into(),
                                name: "Default".into(),
                                fidelity: TabFidelity::Equations,
                                lines: vec!["P_in <= 90 W".into()],
                                note: None,
                            }],
                            active_tab: "default".into(),
                            symbols: BTreeMap::new(),
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                },
                Command::AddLink {
                    alias: None,
                    link: Link {
                        id: "l1".into(),
                        from: LinkAnchor::Symbol {
                            card_id: "c1".into(),
                            symbol: "P_out".into(),
                        },
                        to: LinkAnchor::Symbol {
                            card_id: "c2".into(),
                            symbol: "P_in".into(),
                        },
                        kind: LinkKind::Flow {
                            label: Some("bus".into()),
                        },
                        muted: false,
                        waypoints: vec![],
                    },
                },
                Command::UpsertCase {
                    case: Case {
                        id: "derated".into(),
                        name: "Derated Mode".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("c1.P_out".into(), "85 W".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
            ],
        })
        .unwrap();

        let html = export_workspace(eng.document(), ExportFormat::Html, None).unwrap();

        // 1. Self-contained valid HTML with dark/light Studio Slate CSS and zero external URLs
        assert!(html.starts_with("<!DOCTYPE html>"));
        assert!(html.contains("@media (prefers-color-scheme: light)"));
        assert!(!html.contains("http://"));
        assert!(!html.contains("https://"));

        // 2. Strict XSS escaping in both SSR HTML and embedded JSON script tag
        assert!(
            !html.contains(xss_payload),
            "raw XSS payload must never appear unescaped in HTML output"
        );
        assert!(!html.contains("<script>alert('xss')</script>"));
        assert!(!html.contains("<img src=x onerror=alert(1)>"));
        assert!(html.contains("&lt;/script&gt;&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;"));
        assert!(html.contains("\\u003c/script\\u003e"));

        // 3. Inline SVG topology + directional flow link + budget table + case switcher + gates
        assert!(html.contains("<svg id=\"topology-svg\""));
        assert!(html.contains("class=\"topo-link flow\""));
        assert!(html.contains("class=\"topo-node state-pass\""));
        assert!(html.contains("class=\"topo-node state-fail\""));
        assert!(html.contains("Rolled-Up Budget Comparison"));
        assert!(html.contains("Derated Mode"));
        assert!(html.contains("Failing Gates"));
        assert!(html.contains("PASS"));
        assert!(html.contains("FAIL"));
    }

    #[test]
    fn thermal_transient_python_plugin_returns_axis_series_svg_and_warnings() {
        let registry_path =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/registry.json");
        let reg = PluginRegistry::load_file(&registry_path).expect("load registry.json");
        assert!(
            reg.get("thermal.transient_rc").is_some(),
            "thermal.transient_rc must be registered in plugins/registry.json"
        );

        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/thermal_transient.py");
        let args = vec![script.to_string_lossy().to_string()];

        // 1. Describe
        let manifest = describe_plugin("python3", &args).expect("describe thermal_transient");
        assert_eq!(manifest.id, "thermal.transient_rc");
        assert_eq!(manifest.inputs.len(), 6);
        assert_eq!(manifest.outputs.len(), 4);

        // 2. Evaluate with T_amb in degC and a large tau_th so steady-state warning fires
        let mut inputs = BTreeMap::new();
        inputs.insert("P_pulse".into(), Quantity::from_unit(120.0, "W").unwrap());
        inputs.insert("duty".into(), Quantity::from_unit(0.4, "1").unwrap());
        inputs.insert("period".into(), Quantity::from_unit(10.0, "s").unwrap());
        inputs.insert("R_th".into(), Quantity::from_unit(0.8, "K/W").unwrap());
        inputs.insert("C_th".into(), Quantity::from_unit(25.0, "J/K").unwrap());
        inputs.insert("T_amb".into(), Quantity::from_unit(25.0, "degC").unwrap());

        let mut cache = PluginResultStore::new();
        let (_hash, resp, hit) = run_plugin_cached(
            "python3",
            &args,
            "thermal.transient_rc",
            "nominal",
            &inputs,
            5_000,
            &mut cache,
        )
        .expect("evaluate thermal_transient");
        assert!(!hit);

        // Scalars present and physically reasonable (T_peak > T_amb = 25 C)
        match resp.outputs.get("T_peak") {
            Some(manifold_protocol::Value::Scalar { value, unit, .. }) => {
                assert_eq!(unit, "degC");
                assert!(*value > 40.0 && *value < 150.0, "unexpected T_peak={value}");
            }
            other => panic!("expected scalar T_peak, got {other:?}"),
        }
        // AxisSeries present with 201 points
        match resp.outputs.get("T_j_curve") {
            Some(manifold_protocol::Value::AxisSeries {
                axis,
                x_unit,
                x_values,
                values,
                unit,
                ..
            }) => {
                assert_eq!(axis, "time");
                assert_eq!(x_unit.as_deref(), Some("s"));
                assert_eq!(unit, "degC");
                assert_eq!(x_values.len(), 201);
                assert_eq!(values.len(), 201);
            }
            other => panic!("expected AxisSeries T_j_curve, got {other:?}"),
        }
        // SVG artifact validated by plugin_host security gate
        assert_eq!(resp.artifacts.len(), 1);
        assert_eq!(resp.artifacts[0].mime, "image/svg+xml");
        assert_eq!(resp.artifacts[0].name, "thermal_transient.svg");
        // Warning triggered because 5 * 10s = 50s < 3 * (0.8 * 25) = 60s
        assert!(
            !resp.warnings.is_empty(),
            "expected transient steady-state warning"
        );
    }
}
