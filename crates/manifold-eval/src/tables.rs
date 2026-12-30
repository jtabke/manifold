//! Universal CSV `DataLayer` parser & table/series expression evaluator (`lookup`, `interp`,
//! `min`, `max`, `mean`, `at`) for `Card.data` and `Value::AxisSeries`.
//! Zero domain hardcoding: units come directly from `DataColumn.unit` or `[unit]` CSV headers.

use std::collections::BTreeMap;

use manifold_protocol::{DataLayer, Value};
use manifold_units::{display, Quantity};

#[derive(Debug, Clone)]
pub struct ParsedColumn {
    pub name: String,
    pub unit: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedTable {
    pub columns: Vec<ParsedColumn>,
    pub rows: Vec<Vec<String>>,
    pub key_col_idx: usize,
}

impl ParsedTable {
    pub fn from_data_layer(layer: &DataLayer) -> Option<Self> {
        let csv = layer.inline_csv.as_deref()?.trim();
        if csv.is_empty() {
            return None;
        }
        let mut lines = csv.lines().map(str::trim).filter(|l| !l.is_empty());
        let header_line = lines.next()?;
        let raw_headers = split_csv_line(header_line);
        if raw_headers.is_empty() {
            return None;
        }

        let mut columns = Vec::with_capacity(raw_headers.len());
        for (i, raw) in raw_headers.into_iter().enumerate() {
            let (name, header_unit) = parse_header_unit(&raw);
            let declared_unit = layer
                .columns
                .iter()
                .find(|c| c.name.eq_ignore_ascii_case(&name))
                .and_then(|c| c.unit.clone())
                .or_else(|| layer.columns.get(i).and_then(|c| c.unit.clone()));
            columns.push(ParsedColumn {
                name,
                unit: declared_unit.or(header_unit),
            });
        }

        let key_col_idx = layer
            .key_column
            .as_deref()
            .and_then(|k| columns.iter().position(|c| c.name.eq_ignore_ascii_case(k)))
            .unwrap_or(0);

        let mut rows = Vec::new();
        for line in lines.take(2_000) {
            let cells = split_csv_line(line);
            if !cells.is_empty() {
                rows.push(cells);
            }
        }
        Some(Self {
            columns,
            rows,
            key_col_idx,
        })
    }

    pub fn row_count(&self) -> usize {
        self.rows.len()
    }

    pub fn col_index(&self, col_name: &str) -> Option<usize> {
        let needle = col_name.trim().trim_matches('"').trim_matches('\'');
        self.columns
            .iter()
            .position(|c| c.name.eq_ignore_ascii_case(needle))
    }

    pub fn cell_quantity(&self, row_idx: usize, col_idx: usize) -> Result<Quantity, String> {
        let row = self
            .rows
            .get(row_idx)
            .ok_or_else(|| format!("Row index {row_idx} out of bounds (0..{})", self.rows.len()))?;
        let raw = row
            .get(col_idx)
            .map(String::as_str)
            .unwrap_or("")
            .trim();
        let val: f64 = raw
            .parse()
            .map_err(|_| format!("Cell '{raw}' is not numeric"))?;
        let unit = self
            .columns
            .get(col_idx)
            .and_then(|c| c.unit.as_deref())
            .unwrap_or("1");
        Quantity::from_unit(val, unit).map_err(|e| e.to_string())
    }

    pub fn lookup_by_index(&self, row_idx: usize, col_name: &str) -> Result<Quantity, String> {
        let c_idx = self
            .col_index(col_name)
            .ok_or_else(|| format!("Unknown column '{col_name}'"))?;
        self.cell_quantity(row_idx, c_idx)
    }

    pub fn lookup_by_key(&self, key: &str, col_name: &str) -> Result<Quantity, String> {
        let needle = key.trim().trim_matches('"').trim_matches('\'');
        let c_idx = self
            .col_index(col_name)
            .ok_or_else(|| format!("Unknown column '{col_name}'"))?;
        let r_idx = self
            .rows
            .iter()
            .position(|r| {
                r.get(self.key_col_idx)
                    .map(|v| v.trim().eq_ignore_ascii_case(needle))
                    .unwrap_or(false)
            })
            .ok_or_else(|| format!("Key '{needle}' not found in table"))?;
        self.cell_quantity(r_idx, c_idx)
    }

    pub fn interp(&self, x_col: &str, x_val: Quantity, y_col: &str) -> Result<Quantity, String> {
        let xi = self
            .col_index(x_col)
            .ok_or_else(|| format!("Unknown x column '{x_col}'"))?;
        let yi = self
            .col_index(y_col)
            .ok_or_else(|| format!("Unknown y column '{y_col}'"))?;

        let mut pts: Vec<(Quantity, Quantity)> = Vec::new();
        for r in 0..self.rows.len() {
            if let (Ok(xq), Ok(yq)) = (self.cell_quantity(r, xi), self.cell_quantity(r, yi)) {
                pts.push((xq, yq));
            }
        }
        if pts.is_empty() {
            return Err(format!("No numeric rows for interp({x_col}, {y_col})"));
        }
        if !pts[0].0.dimension.same(x_val.dimension) {
            return Err(format!(
                "Dimension mismatch in interp x-axis for column '{x_col}'"
            ));
        }
        pts.sort_by(|a, b| {
            a.0.value
                .partial_cmp(&b.0.value)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        if x_val.value <= pts[0].0.value {
            return Ok(pts[0].1);
        }
        if x_val.value >= pts[pts.len() - 1].0.value {
            return Ok(pts[pts.len() - 1].1);
        }
        for w in pts.windows(2) {
            let (x0, y0) = w[0];
            let (x1, y1) = w[1];
            if x_val.value >= x0.value && x_val.value <= x1.value {
                let span = (x1.value - x0.value).abs();
                let t = if span < 1e-12 {
                    0.0
                } else {
                    (x_val.value - x0.value) / (x1.value - x0.value)
                };
                return Ok(Quantity {
                    value: y0.value + t * (y1.value - y0.value),
                    dimension: y0.dimension,
                    absolute: y0.absolute,
                });
            }
        }
        Ok(pts[pts.len() - 1].1)
    }
}

fn split_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    for ch in line.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            ',' if !in_quotes => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    out.push(cur.trim().to_string());
    out
}

fn parse_header_unit(raw: &str) -> (String, Option<String>) {
    let s = raw.trim();
    if let (Some(l), Some(r)) = (s.rfind('['), s.rfind(']')) {
        if r > l {
            let name = s[..l].trim().to_string();
            let unit = s[l + 1..r].trim().to_string();
            if !name.is_empty() && !unit.is_empty() {
                return (name, Some(unit));
            }
        }
    }
    (s.to_string(), None)
}

/// Format a compact, human- and agent-readable 1-line summary of an `AxisSeries`.
pub fn format_axis_series_summary(val: &Value) -> String {
    let Value::AxisSeries {
        x_values,
        values,
        unit,
        x_unit,
        ..
    } = val
    else {
        return "—".to_string();
    };
    if values.is_empty() {
        return "0 pts".to_string();
    }
    let min_v = values.iter().copied().fold(f64::INFINITY, f64::min);
    let max_v = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let x0 = x_values.first().copied().unwrap_or(0.0);
    let x1 = x_values.last().copied().unwrap_or(0.0);
    let xu = x_unit.as_deref().unwrap_or("");
    let min_s = Quantity::from_unit(min_v, unit)
        .map(|q| display(q, None))
        .unwrap_or_else(|_| format!("{min_v:.3} {unit}"));
    let max_s = Quantity::from_unit(max_v, unit)
        .map(|q| display(q, None))
        .unwrap_or_else(|_| format!("{max_v:.3} {unit}"));
    if xu.is_empty() {
        format!("{} pts [{x0:.3}..{x1:.3}], {min_s}..{max_s}", values.len())
    } else {
        format!(
            "{} pts [{x0:.3}..{x1:.3} {xu}], {min_s}..{max_s}",
            values.len()
        )
    }
}

/// Evaluate universal `AxisSeries` reducers (`min`, `max`, `mean`, `at`) and `DataLayer` table
/// functions (`lookup`, `interp`) in card equation lines, binding resolved SI `Quantity` values
/// losslessly into `overrides` (zero float rounding or Unicode unit formatting drift!).
pub fn expand_series_and_table_calls(
    lines: &[(String, String)],
    series_map: &BTreeMap<String, Value>,
    tables: &BTreeMap<String, ParsedTable>,
    overrides: &mut BTreeMap<String, Quantity>,
) -> Vec<(String, String)> {
    if series_map.is_empty() && tables.is_empty() {
        return lines.to_vec();
    }
    let mut known_scalars = overrides.clone();
    let pre = manifold_math::solve_lines(lines, &known_scalars);
    for (k, v) in pre.values {
        known_scalars.entry(k).or_insert(v);
    }

    let mut tmp_idx = 0usize;
    lines
        .iter()
        .map(|(id, line)| {
            let rewritten =
                rewrite_line_calls(line, series_map, tables, &known_scalars, overrides, &mut tmp_idx);
            (id.clone(), rewritten)
        })
        .collect()
}

fn rewrite_line_calls(
    line: &str,
    series_map: &BTreeMap<String, Value>,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
    overrides: &mut BTreeMap<String, Quantity>,
    tmp_idx: &mut usize,
) -> String {
    let mut out = line.to_string();
    for fn_name in ["min", "max", "mean", "at", "lookup", "interp"] {
        let needle = format!("{fn_name}(");
        let mut search_from = 0;
        while let Some(rel) = out[search_from..].find(&needle) {
            let start = search_from + rel;
            if start > 0 {
                let prev = out.as_bytes()[start - 1] as char;
                if prev.is_ascii_alphanumeric() || prev == '_' {
                    search_from = start + needle.len();
                    continue;
                }
            }
            let args_start = start + needle.len();
            let Some(close_idx) = find_matching_paren(&out, args_start) else {
                break;
            };
            let args_str = &out[args_start..close_idx];
            let args = split_args(args_str);
            let evaluated = match fn_name {
                "min" | "max" | "mean" if args.len() == 1 => {
                    eval_series_reducer(fn_name, args[0].trim(), series_map)
                }
                "at" if args.len() == 2 => {
                    eval_series_at(args[0].trim(), args[1].trim(), series_map, scalars)
                }
                "lookup" if args.len() == 3 => {
                    eval_table_lookup(&args[0], &args[1], &args[2], tables, scalars)
                }
                "interp" if args.len() == 4 => {
                    eval_table_interp(&args[0], &args[1], &args[2], &args[3], tables, scalars)
                }
                _ => None,
            };
            if let Some(q) = evaluated {
                let sym = format!("__m_{}", *tmp_idx);
                *tmp_idx += 1;
                overrides.insert(sym.clone(), q);
                out.replace_range(start..=close_idx, &sym);
                search_from = start + sym.len();
            } else {
                search_from = close_idx + 1;
            }
        }
    }
    out
}

fn find_matching_paren(s: &str, from: usize) -> Option<usize> {
    let mut depth = 1usize;
    let mut in_quote: Option<char> = None;
    for (offset, ch) in s[from..].char_indices() {
        if let Some(q) = in_quote {
            if ch == q {
                in_quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => in_quote = Some(ch),
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(from + offset);
                }
            }
            _ => {}
        }
    }
    None
}

fn split_args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut depth = 0usize;
    let mut in_quote: Option<char> = None;
    for ch in s.chars() {
        if let Some(q) = in_quote {
            cur.push(ch);
            if ch == q {
                in_quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => {
                in_quote = Some(ch);
                cur.push(ch);
            }
            '(' => {
                depth += 1;
                cur.push(ch);
            }
            ')' => {
                depth = depth.saturating_sub(1);
                cur.push(ch);
            }
            ',' if depth == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn eval_series_reducer(
    op: &str,
    sym: &str,
    series_map: &BTreeMap<String, Value>,
) -> Option<Quantity> {
    let Value::AxisSeries { values, unit, .. } = series_map.get(sym)? else {
        return None;
    };
    if values.is_empty() {
        return None;
    }
    let v = match op {
        "min" => values.iter().copied().fold(f64::INFINITY, f64::min),
        "max" => values.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        "mean" => values.iter().sum::<f64>() / (values.len() as f64),
        _ => return None,
    };
    Quantity::from_unit(v, unit).ok()
}

fn eval_series_at(
    sym: &str,
    x_expr: &str,
    series_map: &BTreeMap<String, Value>,
    scalars: &BTreeMap<String, Quantity>,
) -> Option<Quantity> {
    let Value::AxisSeries {
        x_values,
        values,
        unit,
        x_unit,
        ..
    } = series_map.get(sym)?
    else {
        return None;
    };
    if x_values.is_empty() || x_values.len() != values.len() {
        return None;
    }
    let x_q = eval_scalar_expr(x_expr, scalars)?;
    let target_x = if let Some(xu) = x_unit.as_deref().filter(|u| !u.is_empty()) {
        // Convert x_q into the series x_unit scale
        let one_xu = Quantity::from_unit(1.0, xu).ok()?;
        if !x_q.dimension.same(one_xu.dimension) || one_xu.value.abs() < 1e-18 {
            return None;
        }
        x_q.value / one_xu.value
    } else {
        x_q.value
    };
    let y = if target_x <= x_values[0] {
        values[0]
    } else if target_x >= x_values[x_values.len() - 1] {
        values[values.len() - 1]
    } else {
        let mut res = values[values.len() - 1];
        for i in 0..x_values.len() - 1 {
            let (x0, x1) = (x_values[i], x_values[i + 1]);
            if target_x >= x0 && target_x <= x1 {
                let span = (x1 - x0).abs();
                let t = if span < 1e-12 {
                    0.0
                } else {
                    (target_x - x0) / (x1 - x0)
                };
                res = values[i] + t * (values[i + 1] - values[i]);
                break;
            }
        }
        res
    };
    Quantity::from_unit(y, unit).ok()
}

fn eval_table_lookup(
    table_arg: &str,
    row_or_key_arg: &str,
    col_arg: &str,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
) -> Option<Quantity> {
    let t_name = table_arg.trim().trim_matches('"').trim_matches('\'');
    let tbl = tables.get(t_name).or_else(|| tables.values().next())?;
    let rk = row_or_key_arg.trim();
    if rk.starts_with('"') || rk.starts_with('\'') {
        return tbl.lookup_by_key(rk, col_arg).ok();
    }
    if let Some(q) = eval_scalar_expr(rk, scalars) {
        if q.value.is_finite() && q.value >= 0.0 {
            return tbl.lookup_by_index(q.value.round() as usize, col_arg).ok();
        }
    }
    tbl.lookup_by_key(rk, col_arg).ok()
}

fn eval_table_interp(
    table_arg: &str,
    x_col_arg: &str,
    x_expr_arg: &str,
    y_col_arg: &str,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
) -> Option<Quantity> {
    let t_name = table_arg.trim().trim_matches('"').trim_matches('\'');
    let tbl = tables.get(t_name).or_else(|| tables.values().next())?;
    let x_q = eval_scalar_expr(x_expr_arg, scalars)?;
    tbl.interp(x_col_arg, x_q, y_col_arg).ok()
}

fn eval_scalar_expr(expr: &str, scalars: &BTreeMap<String, Quantity>) -> Option<Quantity> {
    let solved = manifold_math::solve_lines(
        &[("0".to_string(), format!("__tmp = {expr}"))],
        scalars,
    );
    solved.values.get("__tmp").copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_lookup_by_key_and_index_plus_interp_and_series_reducers() {
        let layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some(
                "part,R_ds_on [mOhm],mass [g],T_op [K],k [W/(m*K)]\nFET-A,20,12,300,150\nFET-B,8,18,400,200\n"
                    .to_string(),
            ),
            key_column: Some("part".to_string()),
        };
        let tbl = ParsedTable::from_data_layer(&layer).expect("parse csv");
        assert_eq!(tbl.row_count(), 2);

        let mut tables = BTreeMap::new();
        tables.insert("cat".to_string(), tbl);

        let mut series = BTreeMap::new();
        series.insert(
            "T_curve".to_string(),
            Value::AxisSeries {
                axis: "time".to_string(),
                x_unit: Some("s".to_string()),
                x_values: vec![0.0, 30.0, 60.0],
                values: vec![300.0, 360.0, 390.0],
                unit: "K".to_string(),
                label: Some("T_j(t)".to_string()),
            },
        );

        let lines = vec![
            ("0".to_string(), "row = 1".to_string()),
            ("1".to_string(), "R_key = lookup(cat, \"FET-A\", \"R_ds_on\")".to_string()),
            ("2".to_string(), "m_idx = lookup(cat, row, \"mass\")".to_string()),
            ("3".to_string(), "k_mid = interp(cat, \"T_op\", 350 K, \"k\")".to_string()),
            ("4".to_string(), "T_peak = max(T_curve)".to_string()),
            ("5".to_string(), "T_half = at(T_curve, 0.5 min)".to_string()),
            ("6".to_string(), "T_peak <= 400 K".to_string()),
        ];
        let mut ov = BTreeMap::new();
        let expanded = expand_series_and_table_calls(&lines, &series, &tables, &mut ov);
        let solved = manifold_math::solve_lines(&expanded, &ov);
        assert!((solved.values["R_key"].value - 0.020).abs() < 1e-9);
        assert!((solved.values["m_idx"].value - 0.018).abs() < 1e-9);
        assert!((solved.values["k_mid"].value - 175.0).abs() < 1e-6);
        assert!((solved.values["T_peak"].value - 390.0).abs() < 1e-6);
        assert!((solved.values["T_half"].value - 360.0).abs() < 1e-6);
        assert!(solved.constraints["6"].pass);
    }
}
