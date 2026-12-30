//! Single native Manifold v2 binary: CLI (`init`, `inspect`, `prepare`, `apply`),
//! live HTTP/WS daemon (`serve`), universal MCP server (`mcp`), and Compute Plugin runner (`plugin`).

mod daemon;
mod mcp;
mod plugin_host;

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use clap::{Parser, Subcommand};
use manifold_eval::{evaluate_document, prepare_edit, PluginResultStore};
use manifold_graph::GraphEngine;
use manifold_protocol::CommandBatch;
use manifold_units::Quantity;

#[derive(Parser)]
#[command(name = "manifold", version, about = "Manifold v2 Rust engineering engine CLI, daemon, and MCP server")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Initialize a new `.manifold` v2 archive.
    Init {
        file: PathBuf,
        #[arg(long, default_value = "manifold-v2")]
        id: String,
    },
    /// Inspect and evaluate a `.manifold` archive (JSON output).
    Inspect {
        file: PathBuf,
    },
    /// Stage a CommandBatch against a `.manifold` archive and return a Proposal without mutating.
    Prepare {
        file: PathBuf,
        #[arg(long)]
        batch: String,
    },
    /// Atomically apply a CommandBatch to a `.manifold` archive.
    Apply {
        file: PathBuf,
        #[arg(long)]
        batch: String,
    },
    /// Run the universal JSON-RPC 2.0 MCP server over stdio.
    Mcp {
        file: PathBuf,
    },
    /// Start the live `manifoldd` HTTP + WebSocket daemon.
    Serve {
        file: PathBuf,
        #[arg(long, default_value_t = 7742)]
        port: u16,
    },
    /// Run or describe an out-of-process Compute Plugin (JSON-RPC 2.0 over stdio).
    Plugin {
        #[arg(long)]
        describe: bool,
        #[arg(long, default_value = "custom.plugin")]
        plugin_id: String,
        #[arg(long, default_value = "nominal")]
        corner: String,
        #[arg(long, default_value = "{}")]
        inputs: String,
        #[arg(long, default_value_t = 10000)]
        timeout_ms: u32,
        program: String,
        #[arg(trailing_var_arg = true)]
        args: Vec<String>,
    },
}

fn load_or_create(path: &Path) -> Result<GraphEngine, String> {
    if path.exists() {
        let bytes = fs::read(path).map_err(|e| format!("Failed to read {}: {e}", path.display()))?;
        GraphEngine::load_archive(&bytes).map_err(|e| e.to_string())
    } else {
        Ok(GraphEngine::new(
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("manifold-doc"),
        ))
    }
}

fn parse_batch_arg(raw: &str) -> Result<CommandBatch, String> {
    let text = if Path::new(raw).exists() {
        fs::read_to_string(raw).map_err(|e| format!("Failed to read batch file {raw}: {e}"))?
    } else {
        raw.to_string()
    };
    serde_json::from_str(&text).map_err(|e| format!("Invalid CommandBatch JSON: {e}"))
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    let res: Result<(), String> = match cli.command {
        Commands::Init { file, id } => {
            let eng = GraphEngine::new(id);
            let bytes = eng.save_archive().map_err(|e| e.to_string()).unwrap();
            fs::write(&file, bytes).map_err(|e| e.to_string())
        }
        Commands::Inspect { file } => load_or_create(&file).and_then(|eng| {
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
        Commands::Prepare { file, batch } => load_or_create(&file).and_then(|eng| {
            let b = parse_batch_arg(&batch)?;
            let prop = prepare_edit(&eng, &b);
            println!(
                "{}",
                serde_json::to_string_pretty(&prop).map_err(|e| e.to_string())?
            );
            Ok(())
        }),
        Commands::Apply { file, batch } => load_or_create(&file).and_then(|mut eng| {
            let b = parse_batch_arg(&batch)?;
            let applied = eng.apply_batch(&b).map_err(|e| e.to_string())?;
            let bytes = eng.save_archive().map_err(|e| e.to_string())?;
            fs::write(&file, bytes).map_err(|e| e.to_string())?;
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
        Commands::Mcp { file } => load_or_create(&file).and_then(|mut eng| {
            mcp::run_mcp_stdio(&mut eng, Some(&file)).map_err(|e| e.to_string())
        }),
        Commands::Serve { file, port } => {
            match load_or_create(&file) {
                Ok(eng) => daemon::serve(eng, file, port).await,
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
                plugin_host::describe_plugin(&program, &args).and_then(|m| {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?
                    );
                    Ok(())
                })
            } else {
                let raw: serde_json::Map<String, serde_json::Value> =
                    serde_json::from_str(&inputs).map_err(|e| e.to_string()).unwrap();
                let mut map = BTreeMap::new();
                for (k, v) in raw {
                    let val = v.get("value").and_then(|x| x.as_f64()).unwrap_or(0.0);
                    let unit = v.get("unit").and_then(|x| x.as_str()).unwrap_or("1");
                    map.insert(k, Quantity::from_unit(val, unit).unwrap());
                }
                let mut cache = PluginResultStore::new();
                plugin_host::run_plugin_cached(
                    &program,
                    &args,
                    &plugin_id,
                    &corner,
                    &map,
                    timeout_ms,
                    &mut cache,
                )
                .and_then(|(hash, resp, hit)| {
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

    if let Err(err) = res {
        eprintln!("error: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mcp_schema_is_strictly_under_6kb_and_roundtrips_inspect_and_prepare_edit() {
        let tools_json = serde_json::to_string(&mcp::mcp_tools_list()).unwrap();
        assert!(
            tools_json.len() < 6000,
            "MCP tools/list schema exceeded 6 KB budget: {} bytes",
            tools_json.len()
        );

        let mut eng = GraphEngine::new("mcp-test");
        let mut cache = PluginResultStore::new();

        // 1. tools/list
        let list_resp = mcp::handle_mcp_request(
            &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }),
            &mut eng,
            None,
            &mut cache,
        )
        .unwrap();
        assert_eq!(list_resp["result"]["tools"].as_array().unwrap().len(), 5);

        // 2. prepare_edit stages a new Card without mutating revision
        let prep_resp = mcp::handle_mcp_request(
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "prepare_edit",
                    "arguments": {
                        "batch": {
                            "expectedRevision": 0,
                            "summary": "Add Lunar Radiator",
                            "commands": [{
                                "op": "addCard",
                                "card": {
                                    "id": "rad",
                                    "name": "Radiator",
                                    "bounds": { "x": 100, "y": 100, "width": 240, "height": 140 },
                                    "model": {
                                        "tabs": [{
                                            "id": "default",
                                            "name": "Default",
                                            "fidelity": { "kind": "equations" },
                                            "lines": ["Q = 15 kW", "Q <= 20 kW"]
                                        }],
                                        "activeTab": "default",
                                        "symbols": {}
                                    }
                                }
                            }]
                        }
                    }
                }
            }),
            &mut eng,
            None,
            &mut cache,
        )
        .unwrap();
        let text = prep_resp["result"]["content"][0]["text"].as_str().unwrap();
        let prop: serde_json::Value = serde_json::from_str(text).unwrap();
        assert_eq!(prop["canApply"], true);
        assert_eq!(eng.revision(), 0); // staged only!
    }

    #[test]
    fn python_compute_plugin_end_to_end_describe_eval_cache_and_graph_wiring() {
        let plugin_script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/lunar_radiator.py");
        let args = vec![plugin_script.to_string_lossy().to_string()];

        // 1. Describe manifest
        let manifest = plugin_host::describe_plugin("python3", &args).unwrap();
        assert_eq!(manifest.id, "thermal.lunar_radiator");
        assert_eq!(manifest.outputs.len(), 2);

        // 2. Evaluate with SI inputs + verify cache miss -> cache hit
        let mut inputs = BTreeMap::new();
        inputs.insert("Q_reject".into(), Quantity::from_unit(15.0, "kW").unwrap());
        inputs.insert("T_rad".into(), Quantity::from_unit(330.0, "K").unwrap());
        inputs.insert("T_sink".into(), Quantity::from_unit(250.0, "K").unwrap());
        inputs.insert("emissivity".into(), Quantity::scalar(0.88));

        let mut cache = PluginResultStore::new();
        let (hash1, resp1, hit1) = plugin_host::run_plugin_cached(
            "python3",
            &args,
            &manifest.id,
            "lunar-noon",
            &inputs,
            5_000,
            &mut cache,
        )
        .unwrap();
        assert!(!hit1);
        assert!(resp1.outputs.contains_key("A_rad"));

        let (hash2, _resp2, hit2) = plugin_host::run_plugin_cached(
            "python3",
            &args,
            &manifest.id,
            "lunar-noon",
            &inputs,
            5_000,
            &mut cache,
        )
        .unwrap();
        assert!(hit2);
        assert_eq!(hash1, hash2);
    }
}
