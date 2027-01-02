//! `manifold` — Unified native CLI, `manifoldd` HTTP+WS daemon, MCP server, and Plugin runner.

mod daemon;
mod diff;
mod export;
mod import;
mod mcp;
mod plugin_host;
mod storage;

use std::collections::BTreeMap;
use std::path::PathBuf;

use clap::{Parser, Subcommand};
use manifold_eval::{evaluate_document_with_plugins, prepare_edit, PluginResultStore};
use manifold_graph::GraphEngine;
use manifold_protocol::{CardStatus, CommandBatch, Document, StaleLink};
use manifold_units::Quantity;
use serde::Serialize;

use crate::export::{export_workspace_with_plugins, ExportFormat};
use crate::mcp::McpContext;
use crate::plugin_host::{
    describe_plugin, evaluate_document_plugins, evaluate_workspace_plugins_for_cases,
    run_plugin_cached, PluginRegistry,
};
use crate::storage::{load_workspace, save_workspace, write_file_atomic};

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
    /// Evaluate and print a structured JSON summary of a `.manifold` or `.json` workspace,
    /// or run CI gate & provenance verification with `--check-gates`.
    Inspect {
        file: PathBuf,
        /// Run gate & provenance verification and exit 0 (pass), 1 (gate/math/case/plugin fail), or 2 (stale provenance).
        #[arg(long)]
        check_gates: bool,
        /// Case ID(s) to evaluate (comma-separated or repeatable; use `all` with `--check-gates` to verify every Case).
        #[arg(long, value_delimiter = ',')]
        case: Vec<String>,
        /// Allow stale provenance links during `--check-gates` (still fails on failing gates or errors).
        #[arg(long)]
        allow_stale: bool,
        /// Emit structured machine-readable JSON when `--check-gates` or `--prove-bounds` is set.
        #[arg(long)]
        json: bool,
        /// Run outward-rounded affine bound verification across `±` uncertainty envelopes (exits 1 unless all gates are Proven).
        #[arg(long)]
        prove_bounds: bool,
        /// Run Constraint & Assumption Audit (load-bearing guesses, relaxation counterfactuals, decision reversals).
        #[arg(long)]
        audit: bool,
        /// Optional output path to write a self-contained Lean 4 proof certificate (requires `--prove-bounds`).
        #[arg(long)]
        emit_lean: Option<PathBuf>,
        /// Human-configured compute plugin registry JSON to evaluate plugin-backed cards before inspecting.
        #[arg(long)]
        plugins: Option<PathBuf>,
    },
    /// Export an evaluated workspace as Markdown, CSV, canonical JSON, or interactive HTML.
    Export {
        file: PathBuf,
        #[arg(long, value_enum, default_value_t = ExportFormat::Md)]
        format: ExportFormat,
        #[arg(long)]
        case: Option<String>,
        #[arg(long)]
        out: Option<PathBuf>,
        /// Human-configured compute plugin registry JSON to evaluate plugin-backed cards before exporting.
        #[arg(long)]
        plugins: Option<PathBuf>,
    },
    /// Compute a semantic engineering diff between two workspaces (`.manifold` or `.json`).
    Diff {
        base: PathBuf,
        head: PathBuf,
        #[arg(long, value_enum, default_value_t = diff::DiffFormat::Md)]
        format: diff::DiffFormat,
        #[arg(long, value_delimiter = ',')]
        case: Option<Vec<String>>,
        #[arg(long)]
        out: Option<PathBuf>,
        #[arg(long)]
        fail_on_regression: bool,
        /// Human-configured compute plugin registry JSON to evaluate plugin-backed cards before diffing.
        #[arg(long)]
        plugins: Option<PathBuf>,
    },
    /// Import external hardware data (BOM CSV or CAD mass summary) into a workspace.
    Import {
        file: PathBuf,
        /// Path to a KiCad or generic BOM CSV file to import as a Card with DataLayer + rollup equations.
        #[arg(long, conflicts_with = "cad")]
        bom: Option<PathBuf>,
        /// Optional Card name for BOM import (defaults to BOM filename stem).
        #[arg(long)]
        name: Option<String>,
        /// Path to a CAD mass/CG summary (CSV or JSON) to compare against evaluated rollups/cards.
        #[arg(long, conflicts_with = "bom")]
        cad: Option<PathBuf>,
        /// Fail with exit code 1 if any matched CAD entry's drift exceeds this percentage threshold (for `--cad`).
        #[arg(long)]
        max_drift_pct: Option<f64>,
        /// Emit machine-readable JSON output.
        #[arg(long)]
        json: bool,
    },
    /// Export or stamp portable `$alias` blueprint JSON files.
    Blueprint {
        #[command(subcommand)]
        action: BlueprintAction,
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
        /// Explicitly authorize additional browser origin(s) for CORS/WebSocket (repeatable; localhost is always allowed).
        #[arg(long = "allow-origin")]
        allow_origin: Vec<String>,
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

#[derive(Subcommand)]
enum BlueprintAction {
    /// Export selected cards and their internal links as a portable `$alias` blueprint JSON.
    Export {
        file: PathBuf,
        /// Comma-separated or repeatable Card IDs to include in the blueprint.
        #[arg(long, value_delimiter = ',', required = true)]
        cards: Vec<String>,
        /// Optional output file path (prints to stdout if omitted).
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Stamp a portable blueprint JSON into a target workspace at `(dx, dy)`.
    Stamp {
        file: PathBuf,
        blueprint: PathBuf,
        #[arg(long, default_value_t = 0.0, allow_hyphen_values = true)]
        dx: f64,
        #[arg(long, default_value_t = 0.0, allow_hyphen_values = true)]
        dy: f64,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FailingGateInfo {
    card_id: String,
    card_name: String,
    line_index: u32,
    raw: String,
    actual: String,
    bound: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    margin_pct: Option<f64>,
    fail_prob: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    boundary_note: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CardErrorInfo {
    card_id: String,
    card_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    line_index: Option<u32>,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CaseGateReport {
    case_id: String,
    case_name: String,
    passed: bool,
    passing_gates: u32,
    total_gates: u32,
    failing_gates: Vec<FailingGateInfo>,
    errors: Vec<CardErrorInfo>,
    case_errors: BTreeMap<String, String>,
    stale_links: Vec<StaleLink>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GateCheckReport {
    doc_id: String,
    revision: u64,
    exit_code: i32,
    status: String,
    allow_stale: bool,
    total_cases: usize,
    passing_cases: usize,
    total_gates: u32,
    passing_gates: u32,
    total_errors: usize,
    total_stale_links: usize,
    cases: Vec<CaseGateReport>,
}

fn normalize_case_args(raw: &[String]) -> Vec<String> {
    raw.iter()
        .flat_map(|entry| entry.split(','))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

fn evaluate_case_gate_report(
    doc: &Document,
    case_id: String,
    case_name: String,
    override_cases: Option<&[String]>,
    extra_case_error: Option<(String, String)>,
    plugins: &PluginResultStore,
) -> CaseGateReport {
    let snap = manifold_eval::evaluate_active(doc, override_cases, plugins);
    let mut failing_gates = Vec::new();
    let mut errors = Vec::new();

    for (cid, card_eval) in &snap.cards {
        let card_name = doc
            .cards
            .get(cid)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| cid.clone());

        for gate in &card_eval.gates {
            if !gate.pass {
                failing_gates.push(FailingGateInfo {
                    card_id: cid.clone(),
                    card_name: card_name.clone(),
                    line_index: gate.line_index,
                    raw: gate.raw.clone(),
                    actual: gate.actual_formatted.clone(),
                    bound: gate.bound_formatted.clone(),
                    margin_pct: gate.margin_pct,
                    fail_prob: gate.fail_prob,
                    boundary_note: gate.boundary_note.clone(),
                });
            }
        }

        for (&line_index, message) in &card_eval.errors {
            errors.push(CardErrorInfo {
                card_id: cid.clone(),
                card_name: card_name.clone(),
                line_index: Some(line_index),
                message: message.clone(),
            });
        }

        match &card_eval.status {
            CardStatus::Error { message } => {
                let already_recorded = errors
                    .iter()
                    .any(|e| e.card_id == *cid && e.message == *message);
                if !already_recorded {
                    errors.push(CardErrorInfo {
                        card_id: cid.clone(),
                        card_name: card_name.clone(),
                        line_index: None,
                        message: message.clone(),
                    });
                }
            }
            CardStatus::PendingPlugin {
                plugin_id,
                input_hash,
            } => {
                errors.push(CardErrorInfo {
                    card_id: cid.clone(),
                    card_name: card_name.clone(),
                    line_index: None,
                    message: format!(
                        "Pending compute plugin '{plugin_id}' (hash {input_hash}) not evaluated; pass --plugins <registry.json>"
                    ),
                });
            }
            _ => {}
        }

        for (sym_name, sym_eval) in &card_eval.symbols {
            if let Some(err) = &sym_eval.error {
                let already_recorded = errors
                    .iter()
                    .any(|e| e.card_id == *cid && e.message == *err);
                if !already_recorded {
                    errors.push(CardErrorInfo {
                        card_id: cid.clone(),
                        card_name: card_name.clone(),
                        line_index: None,
                        message: format!("{sym_name}: {err}"),
                    });
                }
            }
        }
    }

    let mut case_errors = snap.case_errors;
    if let Some((k, v)) = extra_case_error {
        case_errors.entry(k).or_insert(v);
    }

    let passed = failing_gates.is_empty()
        && snap.passing_gates == snap.total_gates
        && errors.is_empty()
        && case_errors.is_empty();

    CaseGateReport {
        case_id,
        case_name,
        passed,
        passing_gates: snap.passing_gates,
        total_gates: snap.total_gates,
        failing_gates,
        errors,
        case_errors,
        stale_links: snap.stale_links,
    }
}

/// Evaluate gates, math/case/plugin errors, and provenance staleness across selected cases.
/// Exit codes:
/// - `0`: all checked cases pass all gates, zero math/case/plugin errors, and zero stale provenance links (or `allow_stale`)
/// - `1`: any failing gate, math error, case error, or unevaluated/failing compute plugin card
/// - `2`: all gates pass and zero errors, but one or more stale provenance links exist (and `!allow_stale`)
#[cfg(test)]
fn run_check_gates(
    doc: &Document,
    cases_arg: &[String],
    allow_stale: bool,
) -> (i32, GateCheckReport) {
    run_check_gates_with_plugins(doc, cases_arg, allow_stale, &PluginRegistry::default())
        .expect("default empty plugin registry cannot error")
}

fn run_check_gates_with_plugins(
    doc: &Document,
    cases_arg: &[String],
    allow_stale: bool,
    registry: &PluginRegistry,
) -> Result<(i32, GateCheckReport), String> {
    let normalized = normalize_case_args(cases_arg);
    let mut case_reports = Vec::new();
    let mut plugin_cache = PluginResultStore::new();

    if normalized.is_empty() {
        evaluate_document_plugins(doc, None, registry, &mut plugin_cache)?;
        let active_label = if doc.active_cases.is_empty() {
            "default".to_string()
        } else {
            doc.active_cases.join("+")
        };
        let active_name = if doc.active_cases.is_empty() {
            "Default".to_string()
        } else {
            doc.active_cases
                .iter()
                .map(|id| {
                    doc.cases
                        .iter()
                        .find(|c| c.id == *id)
                        .map(|c| c.name.as_str())
                        .unwrap_or(id.as_str())
                })
                .collect::<Vec<_>>()
                .join(" + ")
        };
        case_reports.push(evaluate_case_gate_report(
            doc,
            active_label,
            active_name,
            None,
            None,
            &plugin_cache,
        ));
    } else if normalized.iter().any(|s| s.eq_ignore_ascii_case("all")) {
        if doc.cases.is_empty() {
            evaluate_document_plugins(doc, None, registry, &mut plugin_cache)?;
            case_reports.push(evaluate_case_gate_report(
                doc,
                "default".to_string(),
                "Default".to_string(),
                None,
                None,
                &plugin_cache,
            ));
        } else {
            for case in &doc.cases {
                let single = [case.id.clone()];
                evaluate_document_plugins(doc, Some(&single), registry, &mut plugin_cache)?;
                case_reports.push(evaluate_case_gate_report(
                    doc,
                    case.id.clone(),
                    case.name.clone(),
                    Some(&single),
                    None,
                    &plugin_cache,
                ));
            }
        }
    } else {
        for case_id in normalized {
            if let Some(case) = doc.cases.iter().find(|c| c.id == case_id) {
                let single = [case.id.clone()];
                evaluate_document_plugins(doc, Some(&single), registry, &mut plugin_cache)?;
                case_reports.push(evaluate_case_gate_report(
                    doc,
                    case.id.clone(),
                    case.name.clone(),
                    Some(&single),
                    None,
                    &plugin_cache,
                ));
            } else {
                let single = [case_id.clone()];
                case_reports.push(evaluate_case_gate_report(
                    doc,
                    case_id.clone(),
                    case_id.clone(),
                    Some(&single),
                    Some((case_id.clone(), format!("Unknown case '{case_id}'"))),
                    &plugin_cache,
                ));
            }
        }
    }

    let total_cases = case_reports.len();
    let passing_cases = case_reports.iter().filter(|c| c.passed).count();
    let total_gates: u32 = case_reports.iter().map(|c| c.total_gates).sum();
    let passing_gates: u32 = case_reports.iter().map(|c| c.passing_gates).sum();
    let total_errors: usize = case_reports
        .iter()
        .map(|c| c.errors.len() + c.case_errors.len())
        .sum();
    let total_stale_links: usize = case_reports.iter().map(|c| c.stale_links.len()).sum();

    let has_hard_failure = case_reports.iter().any(|c| !c.passed);
    let has_stale = total_stale_links > 0;

    let (exit_code, status) = if has_hard_failure {
        (1, "fail".to_string())
    } else if has_stale && !allow_stale {
        (2, "stale".to_string())
    } else {
        (0, "pass".to_string())
    };

    let report = GateCheckReport {
        doc_id: doc.id.clone(),
        revision: doc.revision,
        exit_code,
        status,
        allow_stale,
        total_cases,
        passing_cases,
        total_gates,
        passing_gates,
        total_errors,
        total_stale_links,
        cases: case_reports,
    };

    Ok((exit_code, report))
}

fn format_gate_check_report(report: &GateCheckReport) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "manifold check-gates: {} (rev {}) — {} (exit {})\n",
        report.doc_id,
        report.revision,
        report.status.to_uppercase(),
        report.exit_code
    ));
    for c in &report.cases {
        let state = if !c.passed {
            "FAIL"
        } else if !c.stale_links.is_empty() && !report.allow_stale {
            "STALE"
        } else {
            "PASS"
        };
        out.push_str(&format!(
            "  [{state}] case {} ({}): {}/{} gates passing, {} errors, {} stale links\n",
            c.case_id,
            c.case_name,
            c.passing_gates,
            c.total_gates,
            c.errors.len() + c.case_errors.len(),
            c.stale_links.len()
        ));
        for g in &c.failing_gates {
            let margin = g
                .margin_pct
                .map(|m| format!(", margin {m:+.1}%"))
                .unwrap_or_default();
            out.push_str(&format!(
                "    FAIL {} ({} L{}): {} [actual {}, bound {}{}]\n",
                g.card_name, g.card_id, g.line_index, g.raw, g.actual, g.bound, margin
            ));
        }
        for e in &c.errors {
            let loc = e
                .line_index
                .map(|l| format!(" L{l}"))
                .unwrap_or_default();
            out.push_str(&format!(
                "    ERROR {} ({}{}): {}\n",
                e.card_name, e.card_id, loc, e.message
            ));
        }
        for (k, v) in &c.case_errors {
            out.push_str(&format!("    CASE ERROR {k}: {v}\n"));
        }
        for s in &c.stale_links {
            out.push_str(&format!(
                "    STALE link {}: source {} pinned rev {} != current rev {}\n",
                s.link_id, s.source_card_id, s.pinned_revision, s.current_revision
            ));
        }
    }
    out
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
        Commands::Inspect {
            file,
            check_gates,
            case,
            allow_stale,
            json,
            prove_bounds,
            audit,
            emit_lean,
            plugins,
        } => {
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            registry.and_then(|reg| {
                let eng = load_workspace(&file)?;
                if prove_bounds {
                    let normalized = normalize_case_args(&case);
                    let case_slice = if normalized.is_empty() { None } else { Some(normalized.as_slice()) };
                    let t0 = std::time::Instant::now();
                    let mut res = manifold_eval::verify_bounds(eng.document(), case_slice, None, 64);
                    res.runtime_ms = t0.elapsed().as_secs_f64() * 1000.0;
                    if let Some(lean_path) = emit_lean {
                        let lean = manifold_eval::emit_lean_certificate(&eng.document().id, &res);
                        write_file_atomic(&lean_path, lean.as_bytes())?;
                    }
                    if json {
                        println!("{}", serde_json::to_string_pretty(&res).map_err(|e| e.to_string())?);
                    } else {
                        println!("manifold prove-bounds: {} — {:?} ({}/{} proven, {} refuted, {:.1} ms)", eng.document().id, res.overall_status, res.proven_gates, res.total_gates, res.refuted_gates, res.runtime_ms);
                        for g in &res.gates {
                            println!("  [{:?}] {} ({}): {} [{:.1}%..{:.1}%] ({} boxes)", g.status, g.card_name, g.card_id, g.gate_raw, g.min_margin_pct, g.max_margin_pct, g.sub_boxes_checked);
                        }
                    }
                    if res.overall_status != manifold_protocol::BoundStatus::Proven {
                        std::process::exit(1);
                    }
                    return Ok(());
                }
                if audit {
                    let normalized = normalize_case_args(&case);
                    let case_slice = if normalized.is_empty() {
                        None
                    } else {
                        Some(normalized.as_slice())
                    };
                    let mut plugin_cache = PluginResultStore::new();
                    evaluate_workspace_plugins_for_cases(
                        eng.document(),
                        case_slice,
                        true,
                        &reg,
                        &mut plugin_cache,
                    )?;
                    let res = manifold_eval::audit_constraints_with_plugins(
                        eng.document(),
                        case_slice,
                        None,
                        &plugin_cache,
                    );
                    if json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())?
                        );
                    } else {
                        println!(
                            "manifold audit: {} ({}/{} enforced gates, {} ungrounded hard, {} muted, {} stale)",
                            eng.document().id,
                            res.coverage.passing_enforced_gates,
                            res.coverage.enforced_gates,
                            res.coverage.ungrounded_hard_gates,
                            res.coverage.muted_gates,
                            res.coverage.stale_provenance_links
                        );
                        for q in &res.recommended_questions {
                            println!("  ? {q}");
                        }
                        for dr in res.decision_reversals.iter().take(5) {
                            println!("  ~ {}", dr.summary);
                        }
                    }
                    return Ok(());
                }
                if check_gates {
                    let (exit_code, report) =
                        run_check_gates_with_plugins(eng.document(), &case, allow_stale, &reg)?;
                    if json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
                        );
                    } else {
                        print!("{}", format_gate_check_report(&report));
                    }
                    if exit_code != 0 {
                        std::process::exit(exit_code);
                    }
                    Ok(())
                } else {
                    let normalized = normalize_case_args(&case);
                    let case_slice = if normalized.is_empty() {
                        None
                    } else {
                        Some(normalized.as_slice())
                    };
                    let mut plugin_cache = PluginResultStore::new();
                    evaluate_workspace_plugins_for_cases(
                        eng.document(),
                        case_slice,
                        true,
                        &reg,
                        &mut plugin_cache,
                    )?;
                    let snap =
                        evaluate_document_with_plugins(eng.document(), case_slice, &plugin_cache);
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&serde_json::json!({
                            "document": eng.document(),
                            "snapshot": snap
                        }))
                        .map_err(|e| e.to_string())?
                    );
                    Ok(())
                }
            })
        }
        Commands::Export {
            file,
            format,
            case,
            out,
            plugins,
        } => {
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            registry.and_then(|reg| {
                let eng = load_workspace(&file)?;
                let mut plugin_cache = PluginResultStore::new();
                let req_cases = case.as_ref().map(|c| vec![c.clone()]);
                let include_all = matches!(format, ExportFormat::Html | ExportFormat::Md);
                evaluate_workspace_plugins_for_cases(
                    eng.document(),
                    req_cases.as_deref(),
                    include_all,
                    &reg,
                    &mut plugin_cache,
                )?;
                let rendered = export_workspace_with_plugins(
                    eng.document(),
                    eng.assets(),
                    &plugin_cache,
                    format,
                    case.as_deref(),
                )?;
                if let Some(out_path) = out {
                    write_file_atomic(&out_path, rendered.as_bytes())?;
                } else {
                    print!("{rendered}");
                }
                Ok(())
            })
        }
        Commands::Diff {
            base,
            head,
            format,
            case,
            out,
            fail_on_regression,
            plugins,
        } => {
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            registry.and_then(|reg| {
                let base_eng = load_workspace(&base)?;
                let head_eng = load_workspace(&head)?;
                let normalized = case
                    .as_deref()
                    .map(normalize_case_args)
                    .unwrap_or_default();
                let case_slice = if normalized.is_empty() {
                    None
                } else {
                    Some(normalized.as_slice())
                };
                let mut plugin_cache = PluginResultStore::new();
                evaluate_workspace_plugins_for_cases(
                    base_eng.document(),
                    case_slice,
                    true,
                    &reg,
                    &mut plugin_cache,
                )?;
                evaluate_workspace_plugins_for_cases(
                    head_eng.document(),
                    case_slice,
                    true,
                    &reg,
                    &mut plugin_cache,
                )?;
                let report = diff::compute_workspace_diff_with_plugins(
                    base_eng.document(),
                    head_eng.document(),
                    case_slice,
                    &plugin_cache,
                );
                let rendered = diff::render_diff(&report, format)?;
                if let Some(out_path) = out {
                    write_file_atomic(&out_path, rendered.as_bytes())?;
                } else {
                    print!("{rendered}");
                }
                if fail_on_regression && report.has_regressions {
                    std::process::exit(1);
                }
                Ok(())
            })
        }
        Commands::Import {
            file,
            bom,
            name,
            cad,
            max_drift_pct,
            json,
        } => match (bom, cad) {
            (Some(bom_path), None) => load_workspace(&file).and_then(|mut eng| {
                let csv_text = std::fs::read_to_string(&bom_path).map_err(|e| {
                    format!("Failed reading BOM CSV '{}': {e}", bom_path.display())
                })?;
                let card_name = name.unwrap_or_else(|| {
                    bom_path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("BOM")
                        .to_string()
                });
                let report = import::import_bom_csv(&mut eng, &csv_text, &card_name)?;
                save_workspace(&eng, &file)?;
                if json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
                    );
                } else {
                    print!("{}", import::format_bom_import_report(&report));
                }
                Ok(())
            }),
            (None, Some(cad_path)) => load_workspace(&file).and_then(|eng| {
                if let Some(threshold) = max_drift_pct {
                    if !threshold.is_finite() || threshold < 0.0 {
                        return Err(
                            "--max-drift-pct must be a finite non-negative number.".to_string()
                        );
                    }
                }
                let text = std::fs::read_to_string(&cad_path).map_err(|e| {
                    format!("Failed reading CAD summary '{}': {e}", cad_path.display())
                })?;
                let fmt = match cad_path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(str::to_ascii_lowercase)
                    .as_deref()
                {
                    Some("json") => import::CadFormat::Json,
                    Some("csv") => import::CadFormat::Csv,
                    _ => import::CadFormat::Auto,
                };
                let report = import::import_cad_summary(&eng, &text, fmt)?;
                if json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
                    );
                } else {
                    print!("{}", import::format_cad_drift_report(&report));
                }
                if let Some(threshold) = max_drift_pct {
                    if import::cad_drift_exceeds_threshold(&report, threshold) {
                        eprintln!(
                            "error: CAD max drift {:.2}% exceeds --max-drift-pct threshold {:.2}%",
                            report.max_drift_pct, threshold
                        );
                        std::process::exit(1);
                    }
                }
                Ok(())
            }),
            (None, None) => Err("Specify either --bom <bom.csv> or --cad <cad_mass.csv|json>.".to_string()),
            (Some(_), Some(_)) => Err("Pass only one of --bom or --cad at a time.".to_string()),
        },
        Commands::Blueprint { action } => match action {
            BlueprintAction::Export { file, cards, out } => load_workspace(&file).and_then(|eng| {
                let json = import::export_blueprint_json(eng.document(), &cards)?;
                if let Some(out_path) = out {
                    write_file_atomic(&out_path, json.as_bytes())?;
                } else {
                    println!("{json}");
                }
                Ok(())
            }),
            BlueprintAction::Stamp {
                file,
                blueprint,
                dx,
                dy,
            } => load_workspace(&file).and_then(|mut eng| {
                let json = std::fs::read_to_string(&blueprint).map_err(|e| {
                    format!("Failed reading blueprint '{}': {e}", blueprint.display())
                })?;
                let report = import::stamp_blueprint_json(&mut eng, &json, dx, dy)?;
                save_workspace(&eng, &file)?;
                println!(
                    "{}",
                    serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?
                );
                Ok(())
            }),
        },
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
            allow_origin,
        } => {
            let token = token.or_else(|| std::env::var("MANIFOLD_DAEMON_TOKEN").ok());
            let registry = match plugins {
                Some(p) => PluginRegistry::load_file(&p),
                None => Ok(PluginRegistry::default()),
            };
            match registry.and_then(|reg| load_or_create_for_server(&file).map(|eng| (eng, reg))) {
                Ok((eng, reg)) => daemon::serve(eng, file, port, token, reg, allow_origin).await,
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
    use crate::export::{export_workspace, export_workspace_with_assets};
    use manifold_eval::evaluate_document;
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
                        gates: BTreeMap::new(),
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
                        gates: BTreeMap::new(),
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
                            gates: BTreeMap::new(),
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
                let builtins = parsed["mathBuiltins"].as_array().expect("mathBuiltins array");
                assert!(builtins.iter().any(|v| v == "solve(residual, var, guess)"));
                assert!(builtins.iter().any(|v| v == "state(init, rate)"));
                assert!(builtins.iter().any(|v| v == "prev(sym, init)"));
            }
            if topic == "card" {
                let sm = &parsed["symbolMeta"];
                assert_eq!(sm["lock"], "tunable|sacred");
                assert_eq!(sm["rollup"], "sum|max|min");
                assert_eq!(sm["scaleBy"], "none|installedCount|activeCount");
                let views = parsed["visualViewKinds"]
                    .as_array()
                    .expect("visualViewKinds array");
                assert_eq!(
                    views,
                    &vec![
                        json!("plot"),
                        json!("feasibleMap2D"),
                        json!("feasibleMap3D"),
                        json!("pareto"),
                        json!("tornado"),
                        json!("blueprint2D"),
                        json!("compareMatrix")
                    ]
                );
                assert_eq!(
                    parsed["implicitSolverSyntax"],
                    "x = solve(residual_expr, x, guess_with_unit)"
                );
            }
            if topic == "link" {
                assert!(text.contains("$reactor"));
                assert!(text.contains("$bus"));
            }
            if topic == "case" {
                assert_eq!(parsed["example"]["case"]["kind"]["kind"], "overlay");
                assert!(parsed["example"]["case"]["overrides"].is_object());
                let seq_fns = parsed["sequenceStateFunctions"]
                    .as_array()
                    .expect("sequenceStateFunctions array");
                assert_eq!(
                    seq_fns,
                    &vec![
                        json!("state(init_expr, rate_expr)"),
                        json!("prev(sym, init_expr)")
                    ]
                );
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
                        gates: BTreeMap::new(),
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
                role: manifold_protocol::SymbolRole::Design,
                optimize: None,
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
                            gates: BTreeMap::new(),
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
                        muted_gates: BTreeMap::new(),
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
                        gates: BTreeMap::new(),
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
                role: manifold_protocol::SymbolRole::Design,
                optimize: None,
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
                            gates: BTreeMap::new(),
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
                            gates: BTreeMap::new(),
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
                        muted_gates: BTreeMap::new(),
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

    fn make_simple_card(id: &str, name: &str, lines: Vec<&str>) -> Card {
        Card {
            id: id.into(),
            name: name.into(),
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
                    lines: lines.into_iter().map(str::to_string).collect(),
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn check_gates_passing_returns_exit_0() {
        let mut eng = GraphEngine::new("ci-pass");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add passing card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: make_simple_card("c1", "Stage A", vec!["x = 40 W", "x <= 50 W"]),
            }],
        })
        .unwrap();

        let (code, report) = run_check_gates(eng.document(), &[], false);
        assert_eq!(code, 0);
        assert_eq!(report.exit_code, 0);
        assert_eq!(report.status, "pass");
        assert_eq!(report.total_gates, 1);
        assert_eq!(report.passing_gates, 1);
        assert_eq!(report.total_errors, 0);
        assert_eq!(report.total_stale_links, 0);
        assert!(format_gate_check_report(&report).contains("PASS (exit 0)"));
    }

    #[test]
    fn check_gates_failing_gate_returns_exit_1() {
        let mut eng = GraphEngine::new("ci-fail");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add failing card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: make_simple_card("c1", "Stage B", vec!["x = 65 W", "x <= 50 W"]),
            }],
        })
        .unwrap();

        let (code, report) = run_check_gates(eng.document(), &[], false);
        assert_eq!(code, 1);
        assert_eq!(report.exit_code, 1);
        assert_eq!(report.status, "fail");
        assert_eq!(report.total_gates, 1);
        assert_eq!(report.passing_gates, 0);
        assert_eq!(report.cases.len(), 1);
        assert!(!report.cases[0].passed);
        assert_eq!(report.cases[0].failing_gates.len(), 1);
        assert_eq!(report.cases[0].failing_gates[0].card_id, "c1");
        assert_eq!(report.cases[0].failing_gates[0].raw, "x <= 50 W");
    }

    #[test]
    fn check_gates_stale_provenance_returns_exit_2_and_exit_0_with_allow_stale() {
        use manifold_protocol::{Link, LinkAnchor, LinkKind};

        let mut eng = GraphEngine::new("ci-stale");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add source, consumer, and provenance link".into()),
            commands: vec![
                Command::AddCard {
                    alias: None,
                    card: make_simple_card("src", "Spec Sheet", vec!["limit = 100 W"]),
                },
                Command::AddCard {
                    alias: None,
                    card: make_simple_card("dst", "Unit", vec!["val = 80 W", "val <= 100 W"]),
                },
                Command::AddLink {
                    alias: None,
                    link: Link {
                        id: "prov1".into(),
                        from: LinkAnchor::Card {
                            card_id: "src".into(),
                        },
                        to: LinkAnchor::Card {
                            card_id: "dst".into(),
                        },
                        kind: LinkKind::Provenance {
                            pinned_revision: 1,
                            intent: "verified spec".into(),
                        },
                        muted: false,
                        waypoints: vec![],
                    },
                },
            ],
        })
        .unwrap();

        // Mutate the source card so its revision advances past pinned_revision=1.
        eng.apply_batch(&CommandBatch {
            expected_revision: eng.revision(),
            summary: Some("Update source card".into()),
            commands: vec![Command::PatchTabLines {
                card_id: "src".into(),
                tab_id: "default".into(),
                lines: vec!["limit = 95 W".into()],
            }],
        })
        .unwrap();

        let (code_strict, report_strict) = run_check_gates(eng.document(), &[], false);
        assert_eq!(code_strict, 2, "stale provenance link must exit 2: {report_strict:?}");
        assert_eq!(report_strict.status, "stale");
        assert_eq!(report_strict.total_stale_links, 1);
        assert_eq!(report_strict.cases[0].stale_links[0].link_id, "prov1");

        let (code_allowed, report_allowed) = run_check_gates(eng.document(), &[], true);
        assert_eq!(code_allowed, 0, "--allow-stale must allow exit 0 when gates pass");
        assert_eq!(report_allowed.status, "pass");
        assert_eq!(report_allowed.total_stale_links, 1);
    }

    #[test]
    fn check_gates_case_all_checks_every_case_and_reports_per_case_failures() {
        use manifold_protocol::{Case, CaseKind, CaseStatus};

        let mut eng = GraphEngine::new("ci-all-cases");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add multi-case workspace".into()),
            commands: vec![
                Command::AddCard {
                    alias: None,
                    card: make_simple_card("c1", "Node", vec!["val = 50 W", "val <= 100 W"]),
                },
                Command::UpsertCase {
                    case: Case {
                        id: "nominal".into(),
                        name: "Nominal".into(),
                        status: CaseStatus::Adopted,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("c1.val".into(), "60 W".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
                Command::UpsertCase {
                    case: Case {
                        id: "peak".into(),
                        name: "Peak Corner".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("c1.val".into(), "125 W".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
            ],
        })
        .unwrap();

        let (code, report) = run_check_gates(eng.document(), &["all".into()], false);
        assert_eq!(code, 1);
        assert_eq!(report.total_cases, 2);
        assert_eq!(report.passing_cases, 1);
        assert_eq!(report.total_gates, 2);
        assert_eq!(report.passing_gates, 1);

        let nom = report.cases.iter().find(|c| c.case_id == "nominal").unwrap();
        assert!(nom.passed);
        assert_eq!(nom.passing_gates, 1);
        assert!(nom.failing_gates.is_empty());

        let peak = report.cases.iter().find(|c| c.case_id == "peak").unwrap();
        assert!(!peak.passed);
        assert_eq!(peak.passing_gates, 0);
        assert_eq!(peak.failing_gates.len(), 1);
        assert_eq!(peak.failing_gates[0].card_id, "c1");

        // Checking only the passing case succeeds with exit 0
        let (code_nom, report_nom) = run_check_gates(eng.document(), &["nominal".into()], false);
        assert_eq!(code_nom, 0);
        assert_eq!(report_nom.total_cases, 1);
        assert_eq!(report_nom.passing_cases, 1);
    }

    #[test]
    fn check_gates_flags_pending_plugin_as_exit_1_and_passes_when_plugins_evaluated() {
        let beam_script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/cantilever_beam.py");

        let mut eng = GraphEngine::new("ci-plugin-gates");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add plugin beam card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "beam".into(),
                    parent_id: None,
                    name: "Cantilever Beam".into(),
                    revision: 0,
                    bounds: Rect { x: 0.0, y: 0.0, width: 280.0, height: 180.0 },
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
                            id: "fea".into(),
                            name: "FEA".into(),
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
                        gates: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            }],
        })
        .unwrap();

        // Without --plugins registry: PendingPlugin MUST fail with exit 1 (never falsely pass 0!)
        let (code_no_plug, rep_no_plug) = run_check_gates(eng.document(), &[], false);
        assert_eq!(code_no_plug, 1, "PendingPlugin must exit 1: {rep_no_plug:?}");
        assert_eq!(rep_no_plug.status, "fail");
        assert!(
            rep_no_plug.cases[0]
                .errors
                .iter()
                .any(|e| e.message.contains("Pending compute plugin")),
            "expected PendingPlugin error message: {:?}",
            rep_no_plug.cases[0].errors
        );

        // With --plugins registry: plugin runs and sigma_max <= 100 MPa passes with exit 0!
        let mut reg = PluginRegistry::default();
        reg.plugins.insert(
            "structural.cantilever_beam".into(),
            plugin_host::RegisteredPlugin {
                program: "python3".into(),
                args: vec![beam_script.to_string_lossy().to_string()],
            },
        );
        let (code_with_plug, rep_with_plug) =
            run_check_gates_with_plugins(eng.document(), &[], false, &reg).unwrap();
        assert_eq!(code_with_plug, 0, "evaluated plugin gate must exit 0: {rep_with_plug:?}");
        assert_eq!(rep_with_plug.passing_gates, 1);
        assert_eq!(rep_with_plug.total_gates, 1);
    }
}
