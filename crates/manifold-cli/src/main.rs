//! `manifold` — Unified native CLI, `manifoldd` HTTP+WS daemon, MCP server, and Plugin runner.

mod daemon;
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

use crate::mcp::McpContext;
use crate::plugin_host::{describe_plugin, run_plugin_cached, PluginRegistry};
use crate::storage::{load_existing, write_file_atomic};

#[derive(Parser)]
#[command(
    name = "manifold",
    version,
    about = "Manifold v2 — Rust-native spatial engineering engine, MCP server, and compute plugin host"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Create a new `.manifold` v2 archive workspace.
    Init {
        file: PathBuf,
        #[arg(long, default_value = "manifold-workspace")]
        id: String,
        #[arg(long)]
        force: bool,
    },
    /// Evaluate and print a structured JSON summary of a `.manifold` workspace.
    Inspect { file: PathBuf },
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
        load_existing(path)
    } else {
        eprintln!("Creating new workspace at {}", path.display());
        let eng = GraphEngine::new(
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("workspace"),
        );
        let bytes = eng.save_archive().map_err(|e| e.to_string())?;
        write_file_atomic(path, &bytes)?;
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
                eng.save_archive()
                    .map_err(|e| e.to_string())
                    .and_then(|bytes| write_file_atomic(&file, &bytes))
            }
        }
        Commands::Inspect { file } => load_existing(&file).and_then(|eng| {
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
        Commands::Prepare { file, batch } => load_existing(&file).and_then(|eng| {
            let b = parse_batch_arg(&batch)?;
            let prop = prepare_edit(&eng, &b);
            println!(
                "{}",
                serde_json::to_string_pretty(&prop).map_err(|e| e.to_string())?
            );
            Ok(())
        }),
        Commands::Apply { file, batch } => load_existing(&file).and_then(|mut eng| {
            let b = parse_batch_arg(&batch)?;
            let applied = eng.apply_batch(&b).map_err(|e| e.to_string())?;
            let bytes = eng.save_archive().map_err(|e| e.to_string())?;
            write_file_atomic(&file, &bytes)?;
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
}
