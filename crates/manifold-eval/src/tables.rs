//! Universal CSV/TSV `DataLayer` parser & table/series expression evaluator (`lookup`, `interp`,
//! `interp2d`, `min`, `max`, `mean`, `at`) for `Card.data` and `Value::AxisSeries`.
//! Zero domain hardcoding: units come directly from `DataColumn.unit` or `[unit]` / `(unit)` headers.

use std::collections::{BTreeMap, HashSet};

use manifold_protocol::{DataLayer, Value};
use manifold_units::{display, parse_unit_expression, Quantity};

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
        let delim = detect_delimiter(header_line);
        let raw_headers = split_delimited_line(header_line, delim);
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
            let cells = split_delimited_line(line, delim);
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
        let val = parse_numeric_cell(raw)?;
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
        if !x_val.value.is_finite() {
            return Err(format!("Non-finite query x-value for interp({x_col}, {y_col})"));
        }
        let xi = self
            .col_index(x_col)
            .ok_or_else(|| format!("Unknown x column '{x_col}'"))?;
        let yi = self
            .col_index(y_col)
            .ok_or_else(|| format!("Unknown y column '{y_col}'"))?;

        let mut pts: Vec<(Quantity, Quantity)> = Vec::new();
        for r in 0..self.rows.len() {
            if let (Ok(xq), Ok(yq)) = (self.cell_quantity(r, xi), self.cell_quantity(r, yi)) {
                if xq.value.is_finite() && yq.value.is_finite() {
                    pts.push((xq, yq));
                }
            }
        }
        if pts.is_empty() {
            return Err(format!("No numeric rows for interp({x_col}, {y_col})"));
        }
        if !pts[0].0.dimension.same(x_val.dimension) || pts[0].0.absolute != x_val.absolute {
            return Err(format!(
                "Dimension mismatch in interp x-axis for column '{x_col}'"
            ));
        }
        pts.sort_by(|a, b| a.0.value.total_cmp(&b.0.value));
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
                let eps = 1e-15 * x0.value.abs().max(x1.value.abs()).max(1e-30);
                let t = if span <= eps {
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

    /// 2D bilinear interpolation over tabular `(x_col, y_col, z_col)` data (with normalized IDW
    /// fallback if the rows form scattered points rather than a grid/curve family).
    pub fn interp2d(
        &self,
        x_col: &str,
        x_val: Quantity,
        y_col: &str,
        y_val: Quantity,
        z_col: &str,
    ) -> Result<Quantity, String> {
        if !x_val.value.is_finite() || !y_val.value.is_finite() {
            return Err(format!(
                "Non-finite query coordinates for interp2d({x_col}, {y_col}, {z_col})"
            ));
        }
        let xi = self
            .col_index(x_col)
            .ok_or_else(|| format!("Unknown x column '{x_col}'"))?;
        let yi = self
            .col_index(y_col)
            .ok_or_else(|| format!("Unknown y column '{y_col}'"))?;
        let zi = self
            .col_index(z_col)
            .ok_or_else(|| format!("Unknown z column '{z_col}'"))?;

        let mut pts: Vec<(Quantity, Quantity, Quantity)> = Vec::new();
        for r in 0..self.rows.len() {
            if let (Ok(xq), Ok(yq), Ok(zq)) = (
                self.cell_quantity(r, xi),
                self.cell_quantity(r, yi),
                self.cell_quantity(r, zi),
            ) {
                if xq.value.is_finite() && yq.value.is_finite() && zq.value.is_finite() {
                    pts.push((xq, yq, zq));
                }
            }
        }
        if pts.is_empty() {
            return Err(format!(
                "No numeric rows for interp2d({x_col}, {y_col}, {z_col})"
            ));
        }
        if !pts[0].0.dimension.same(x_val.dimension) || pts[0].0.absolute != x_val.absolute {
            return Err(format!(
                "Dimension mismatch in interp2d x-axis for column '{x_col}'"
            ));
        }
        if !pts[0].1.dimension.same(y_val.dimension) || pts[0].1.absolute != y_val.absolute {
            return Err(format!(
                "Dimension mismatch in interp2d y-axis for column '{y_col}'"
            ));
        }
        let z_dim = pts[0].2.dimension;
        let z_abs = pts[0].2.absolute;

        // Group rows into sorted unique x-levels (within 1e-9 relative tolerance)
        pts.sort_by(|a, b| {
            a.0.value
                .total_cmp(&b.0.value)
                .then_with(|| a.1.value.total_cmp(&b.1.value))
        });

        let x_scale = pts
            .iter()
            .map(|p| p.0.value.abs())
            .fold(0.0_f64, f64::max)
            .max(1e-30);
        let x_tol = 1e-9 * x_scale;

        let mut x_groups: Vec<(f64, Vec<(f64, f64)>)> = Vec::new();
        for &(xq, yq, zq) in &pts {
            if let Some(last) = x_groups.last_mut() {
                if (xq.value - last.0).abs() <= x_tol {
                    last.1.push((yq.value, zq.value));
                    continue;
                }
            }
            x_groups.push((xq.value, vec![(yq.value, zq.value)]));
        }

        let max_per_x = x_groups.iter().map(|(_, ys)| ys.len()).max().unwrap_or(0);
        let y_min = pts.iter().map(|p| p.1.value).fold(f64::INFINITY, f64::min);
        let y_max = pts
            .iter()
            .map(|p| p.1.value)
            .fold(f64::NEG_INFINITY, f64::max);
        let y_span = (y_max - y_min).abs();

        // Scattered 2D points fallback (every row has a distinct x while y varies)
        if max_per_x <= 1 && x_groups.len() > 1 && y_span > 1e-15 * y_min.abs().max(y_max.abs()).max(1e-30) {
            let x_min = x_groups.first().map(|g| g.0).unwrap_or(0.0);
            let x_max = x_groups.last().map(|g| g.0).unwrap_or(0.0);
            let x_span = (x_max - x_min).abs().max(1e-30);
            let mut w_sum = 0.0_f64;
            let mut wz_sum = 0.0_f64;
            let mut nearest_d2 = f64::INFINITY;
            let mut nearest_z = pts[0].2;
            for &(xq, yq, zq) in &pts {
                let dx = (x_val.value - xq.value) / x_span;
                let dy = (y_val.value - yq.value) / y_span;
                let d2 = dx * dx + dy * dy;
                if d2 < nearest_d2 {
                    nearest_d2 = d2;
                    nearest_z = zq;
                }
                if d2 < 1e-24 {
                    return Ok(zq);
                }
                let w = 1.0 / d2;
                if w.is_finite() {
                    w_sum += w;
                    wz_sum += w * zq.value;
                }
            }
            if w_sum > 0.0 && w_sum.is_finite() && wz_sum.is_finite() {
                return Ok(Quantity {
                    value: wz_sum / w_sum,
                    dimension: z_dim,
                    absolute: z_abs,
                });
            }
            return Ok(nearest_z);
        }

        // Separable 2-stage linear interpolation (exact bilinear on grids & smooth on curve families)
        let interp_1d_slice = |slice: &[(f64, f64)], target_y: f64| -> f64 {
            if slice.len() == 1 || target_y <= slice[0].0 {
                return slice[0].1;
            }
            if target_y >= slice[slice.len() - 1].0 {
                return slice[slice.len() - 1].1;
            }
            for w in slice.windows(2) {
                let (y0, z0) = w[0];
                let (y1, z1) = w[1];
                if target_y >= y0 && target_y <= y1 {
                    let span = (y1 - y0).abs();
                    let eps = 1e-15 * y0.abs().max(y1.abs()).max(1e-30);
                    let t = if span <= eps {
                        0.0
                    } else {
                        (target_y - y0) / (y1 - y0)
                    };
                    return z0 + t * (z1 - z0);
                }
            }
            slice[slice.len() - 1].1
        };

        let xv = x_val.value;
        let yv = y_val.value;
        let z_val = if x_groups.len() == 1 || xv <= x_groups[0].0 {
            interp_1d_slice(&x_groups[0].1, yv)
        } else if xv >= x_groups[x_groups.len() - 1].0 {
            interp_1d_slice(&x_groups[x_groups.len() - 1].1, yv)
        } else {
            let mut out = interp_1d_slice(&x_groups[x_groups.len() - 1].1, yv);
            for w in x_groups.windows(2) {
                let (x0, ref ys0) = w[0];
                let (x1, ref ys1) = w[1];
                if xv >= x0 && xv <= x1 {
                    let z0 = interp_1d_slice(ys0, yv);
                    let z1 = interp_1d_slice(ys1, yv);
                    let span = (x1 - x0).abs();
                    let eps = 1e-15 * x0.abs().max(x1.abs()).max(1e-30);
                    let tx = if span <= eps { 0.0 } else { (xv - x0) / (x1 - x0) };
                    out = z0 + tx * (z1 - z0);
                    break;
                }
            }
            out
        };

        Ok(Quantity {
            value: z_val,
            dimension: z_dim,
            absolute: z_abs,
        })
    }
}

fn detect_delimiter(header_line: &str) -> char {
    let mut tabs = 0usize;
    let mut semis = 0usize;
    let mut commas = 0usize;
    let mut in_quotes = false;
    for ch in header_line.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '\t' if !in_quotes => tabs += 1,
            ';' if !in_quotes => semis += 1,
            ',' if !in_quotes => commas += 1,
            _ => {}
        }
    }
    if tabs > 0 && tabs >= semis && tabs >= commas {
        '\t'
    } else if semis > 0 && semis >= commas {
        ';'
    } else {
        ','
    }
}

fn split_delimited_line(line: &str, delim: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '"' {
            if in_quotes && chars.peek() == Some(&'"') {
                cur.push('"');
                chars.next();
            } else {
                in_quotes = !in_quotes;
            }
        } else if ch == delim && !in_quotes {
            out.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    out.push(cur.trim().to_string());
    out
}

fn is_valid_unit_spec(unit: &str) -> bool {
    let u = unit.trim();
    if u.is_empty() {
        return false;
    }
    matches!(u, "°C" | "degC" | "°F" | "degF") || parse_unit_expression(u).is_ok()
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
    if s.ends_with(')') {
        let mut depth = 0usize;
        let mut open_idx = None;
        for (idx, ch) in s.char_indices().rev() {
            match ch {
                ')' => depth += 1,
                '(' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        open_idx = Some(idx);
                        break;
                    }
                }
                _ => {}
            }
        }
        if let Some(l) = open_idx {
            let name = s[..l].trim();
            let unit = s[l + 1..s.len() - 1].trim();
            if !name.is_empty() && is_valid_unit_spec(unit) {
                return (name.to_string(), Some(unit.to_string()));
            }
        }
    }
    (s.to_string(), None)
}

fn strip_currency(s: &str) -> &str {
    s.trim()
        .trim_start_matches(['$', '€', '£', '¥'])
        .trim_end_matches(['$', '€', '£', '¥'])
        .trim()
}

fn strip_thousands_commas(s: &str) -> Option<String> {
    if !s.contains(',') {
        return Some(s.to_string());
    }
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        ("-", r)
    } else if let Some(r) = s.strip_prefix('+') {
        ("+", r)
    } else {
        ("", s)
    };
    let (int_part, frac_part) = match rest.split_once('.') {
        Some((i, f)) => {
            if f.contains(',') {
                return None;
            }
            (i, Some(f))
        }
        None => (rest, None),
    };
    let groups: Vec<&str> = int_part.split(',').collect();
    if groups.len() < 2
        || groups[0].is_empty()
        || groups[0].len() > 3
        || !groups[0].chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    for g in &groups[1..] {
        if g.len() != 3 || !g.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
    }
    let mut cleaned = String::with_capacity(s.len());
    cleaned.push_str(sign);
    for g in groups {
        cleaned.push_str(g);
    }
    if let Some(f) = frac_part {
        cleaned.push('.');
        cleaned.push_str(f);
    }
    Some(cleaned)
}

fn parse_numeric_cell(raw: &str) -> Result<f64, String> {
    let trimmed = raw.trim().replace('−', "-");
    // Support both `-$1,250.50` and `$-1,250.50` and `€99.50`
    let normalized = if let Some(rest) = trimmed.strip_prefix('-') {
        format!("-{}", strip_currency(rest))
    } else if let Some(rest) = trimmed.strip_prefix('+') {
        strip_currency(rest).to_string()
    } else {
        strip_currency(&trimmed).to_string()
    };
    let cleaned = strip_thousands_commas(&normalized)
        .ok_or_else(|| format!("Cell '{raw}' is not numeric"))?;
    let val: f64 = cleaned
        .parse()
        .map_err(|_| format!("Cell '{raw}' is not numeric"))?;
    if !val.is_finite() {
        return Err(format!("Cell '{raw}' is not finite"));
    }
    Ok(val)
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

/// True if a card equation line may reference a table or `AxisSeries` function.
pub fn line_mentions_table_or_series(line: &str) -> bool {
    line.contains("lookup(")
        || line.contains("interp(")
        || line.contains("interp2d(")
        || line.contains("min(")
        || line.contains("max(")
        || line.contains("mean(")
        || line.contains("at(")
}

/// Evaluate universal `AxisSeries` reducers (`min`, `max`, `mean`, `at`) and `DataLayer` table
/// functions (`lookup`, `interp`, `interp2d`) in card equation lines via a fixed-point loop
/// (up to 4 passes for chained calls), binding resolved SI `Quantity` values losslessly into
/// `overrides`.
pub fn expand_series_and_table_calls(
    lines: &[(String, String)],
    series_map: &BTreeMap<String, Value>,
    tables: &BTreeMap<String, ParsedTable>,
    overrides: &mut BTreeMap<String, Quantity>,
) -> Vec<(String, String)> {
    expand_series_and_table_calls_with_errors(lines, series_map, tables, overrides).0
}

/// Variant of `expand_series_and_table_calls` that also returns explicit per-line errors
/// (e.g. missing table name, unknown column/key, or dimension mismatch).
pub fn expand_series_and_table_calls_with_errors(
    lines: &[(String, String)],
    series_map: &BTreeMap<String, Value>,
    tables: &BTreeMap<String, ParsedTable>,
    overrides: &mut BTreeMap<String, Quantity>,
) -> (Vec<(String, String)>, BTreeMap<String, String>) {
    if !lines.iter().any(|(_, l)| line_mentions_table_or_series(l)) {
        return (lines.to_vec(), BTreeMap::new());
    }

    let mut user_fn_names: HashSet<String> = HashSet::new();
    for (_, line) in lines {
        if let Ok(stmt) = manifold_math::parse_statement(line) {
            if stmt.params.is_some() {
                user_fn_names.insert(stmt.name);
            }
        }
    }

    let mut cur_lines: Vec<(String, String)> = lines.to_vec();
    let mut known_scalars = overrides.clone();
    let mut tmp_idx = 0usize;
    let mut final_errors: BTreeMap<String, String> = BTreeMap::new();

    for _pass in 0..4 {
        let pre = manifold_math::solve_lines(&cur_lines, &known_scalars);
        for (k, v) in pre.values {
            known_scalars.insert(k, v);
        }

        let mut changed = false;
        let mut pass_errors = BTreeMap::new();
        for (id, line) in &mut cur_lines {
            let (rewritten, line_changed, line_err) = rewrite_line_calls(
                line,
                series_map,
                tables,
                &known_scalars,
                overrides,
                &mut tmp_idx,
                &user_fn_names,
            );
            if line_changed {
                *line = rewritten;
                changed = true;
            }
            if let Some(err) = line_err {
                pass_errors.insert(id.clone(), err);
            }
        }
        for (k, &v) in overrides.iter() {
            known_scalars.insert(k.clone(), v);
        }
        final_errors = pass_errors;
        if !changed {
            break;
        }
    }

    (cur_lines, final_errors)
}

enum CallEval {
    NotApplicable,
    Resolved(Quantity),
    Error(String),
}

fn rewrite_line_calls(
    line: &str,
    series_map: &BTreeMap<String, Value>,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
    overrides: &mut BTreeMap<String, Quantity>,
    tmp_idx: &mut usize,
    user_fn_names: &HashSet<String>,
) -> (String, bool, Option<String>) {
    let mut out = line.to_string();
    let mut changed = false;
    let mut first_error: Option<String> = None;

    for fn_name in ["lookup", "interp2d", "interp", "min", "max", "mean", "at"] {
        if user_fn_names.contains(fn_name) {
            continue;
        }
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
                "lookup" => CallEval::Error(format!(
                    "lookup() expects 3 arguments: lookup(table, row_or_key, column), got {}.",
                    args.len()
                )),
                "interp" if args.len() == 4 => {
                    eval_table_interp(&args[0], &args[1], &args[2], &args[3], tables, scalars)
                }
                "interp2d" if args.len() == 6 => eval_table_interp2d(
                    &args[0], &args[1], &args[2], &args[3], &args[4], &args[5], tables, scalars,
                ),
                "interp2d" => CallEval::Error(format!(
                    "interp2d() expects 6 arguments: interp2d(table, x_col, x, y_col, y, z_col), got {}.",
                    args.len()
                )),
                _ => CallEval::NotApplicable,
            };
            match evaluated {
                CallEval::Resolved(q) => {
                    let sym = format!("__m_{}", *tmp_idx);
                    *tmp_idx += 1;
                    overrides.insert(sym.clone(), q);
                    out.replace_range(start..=close_idx, &sym);
                    search_from = start + sym.len();
                    changed = true;
                }
                CallEval::Error(err) => {
                    if first_error.is_none() {
                        first_error = Some(err);
                    }
                    // Advance inside args so nested calls of the same function still expand!
                    search_from = args_start;
                }
                CallEval::NotApplicable => {
                    search_from = args_start;
                }
            }
        }
    }
    (out, changed, first_error)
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

fn resolve_table<'a>(
    tables: &'a BTreeMap<String, ParsedTable>,
    table_arg: &str,
) -> Result<&'a ParsedTable, String> {
    let t_name = table_arg.trim().trim_matches('"').trim_matches('\'');
    if let Some(t) = tables.get(t_name) {
        return Ok(t);
    }
    if let Some((_, t)) = tables
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(t_name))
    {
        return Ok(t);
    }
    if tables.is_empty() {
        Err(format!(
            "Table '{t_name}' not found (no data tables attached or linked to this card)."
        ))
    } else {
        let mut avail: Vec<&str> = tables.keys().map(String::as_str).collect();
        avail.sort_unstable();
        avail.dedup();
        Err(format!(
            "Table '{t_name}' not found. Available tables: {}.",
            avail.join(", ")
        ))
    }
}

fn eval_series_reducer(
    op: &str,
    sym: &str,
    series_map: &BTreeMap<String, Value>,
) -> CallEval {
    let Some(Value::AxisSeries { values, unit, .. }) = series_map.get(sym) else {
        return CallEval::NotApplicable;
    };
    if values.is_empty() {
        return CallEval::Error(format!("Series '{sym}' is empty."));
    }
    let v = match op {
        "min" => values.iter().copied().fold(f64::INFINITY, f64::min),
        "max" => values.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        "mean" => values.iter().sum::<f64>() / (values.len() as f64),
        _ => return CallEval::NotApplicable,
    };
    match Quantity::from_unit(v, unit) {
        Ok(q) => CallEval::Resolved(q),
        Err(e) => CallEval::Error(format!("{op}({sym}): {e}")),
    }
}

fn eval_series_at(
    sym: &str,
    x_expr: &str,
    series_map: &BTreeMap<String, Value>,
    scalars: &BTreeMap<String, Quantity>,
) -> CallEval {
    let Some(Value::AxisSeries {
        x_values,
        values,
        unit,
        x_unit,
        ..
    }) = series_map.get(sym)
    else {
        return CallEval::Error(format!("Series '{sym}' not found for at({sym}, {x_expr})."));
    };
    if x_values.is_empty() || x_values.len() != values.len() {
        return CallEval::Error(format!("Series '{sym}' has invalid or empty axis data."));
    }
    let Some(x_q) = eval_scalar_expr(x_expr, scalars) else {
        return CallEval::Error(format!("Could not evaluate x argument '{x_expr}' in at({sym}, ...)."));
    };
    let target_x = if let Some(xu) = x_unit.as_deref().filter(|u| !u.is_empty()) {
        match x_q.to_unit(xu) {
            Ok(v) => v,
            Err(e) => return CallEval::Error(format!("at({sym}, {x_expr}): {e}")),
        }
    } else if x_q.absolute {
        x_q.value - 273.15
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
                let eps = 1e-15 * x0.abs().max(x1.abs()).max(1e-30);
                let t = if span <= eps {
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
    match Quantity::from_unit(y, unit) {
        Ok(q) => CallEval::Resolved(q),
        Err(e) => CallEval::Error(format!("at({sym}, ...): {e}")),
    }
}

fn eval_table_lookup(
    table_arg: &str,
    row_or_key_arg: &str,
    col_arg: &str,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
) -> CallEval {
    let tbl = match resolve_table(tables, table_arg) {
        Ok(t) => t,
        Err(e) => return CallEval::Error(e),
    };
    let rk = row_or_key_arg.trim();
    if rk.starts_with('"') || rk.starts_with('\'') {
        return match tbl.lookup_by_key(rk, col_arg) {
            Ok(q) => CallEval::Resolved(q),
            Err(e) => CallEval::Error(e),
        };
    }
    if let Some(q) = eval_scalar_expr(rk, scalars) {
        if q.value.is_finite() && q.value >= 0.0 {
            return match tbl.lookup_by_index(q.value.round() as usize, col_arg) {
                Ok(q) => CallEval::Resolved(q),
                Err(e) => CallEval::Error(e),
            };
        }
    }
    match tbl.lookup_by_key(rk, col_arg) {
        Ok(q) => CallEval::Resolved(q),
        Err(e) => CallEval::Error(e),
    }
}

fn eval_table_interp(
    table_arg: &str,
    x_col_arg: &str,
    x_expr_arg: &str,
    y_col_arg: &str,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
) -> CallEval {
    let tbl = match resolve_table(tables, table_arg) {
        Ok(t) => t,
        Err(e) => return CallEval::Error(e),
    };
    let Some(x_q) = eval_scalar_expr(x_expr_arg, scalars) else {
        return CallEval::Error(format!(
            "Could not evaluate x argument '{x_expr_arg}' in interp()."
        ));
    };
    match tbl.interp(x_col_arg, x_q, y_col_arg) {
        Ok(q) => CallEval::Resolved(q),
        Err(e) => CallEval::Error(e),
    }
}

#[allow(clippy::too_many_arguments)]
fn eval_table_interp2d(
    table_arg: &str,
    x_col_arg: &str,
    x_expr_arg: &str,
    y_col_arg: &str,
    y_expr_arg: &str,
    z_col_arg: &str,
    tables: &BTreeMap<String, ParsedTable>,
    scalars: &BTreeMap<String, Quantity>,
) -> CallEval {
    let tbl = match resolve_table(tables, table_arg) {
        Ok(t) => t,
        Err(e) => return CallEval::Error(e),
    };
    let Some(x_q) = eval_scalar_expr(x_expr_arg, scalars) else {
        return CallEval::Error(format!(
            "Could not evaluate x argument '{x_expr_arg}' in interp2d()."
        ));
    };
    let Some(y_q) = eval_scalar_expr(y_expr_arg, scalars) else {
        return CallEval::Error(format!(
            "Could not evaluate y argument '{y_expr_arg}' in interp2d()."
        ));
    };
    match tbl.interp2d(x_col_arg, x_q, y_col_arg, y_q, z_col_arg) {
        Ok(q) => CallEval::Resolved(q),
        Err(e) => CallEval::Error(e),
    }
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
        let (expanded, errs) =
            expand_series_and_table_calls_with_errors(&lines, &series, &tables, &mut ov);
        assert!(errs.is_empty(), "unexpected table errors: {errs:?}");
        let solved = manifold_math::solve_lines(&expanded, &ov);
        assert!((solved.values["R_key"].value - 0.020).abs() < 1e-9);
        assert!((solved.values["m_idx"].value - 0.018).abs() < 1e-9);
        assert!((solved.values["k_mid"].value - 175.0).abs() < 1e-6);
        assert!((solved.values["T_peak"].value - 390.0).abs() < 1e-6);
        assert!((solved.values["T_half"].value - 360.0).abs() < 1e-6);
        assert!(solved.constraints["6"].pass);
    }

    #[test]
    fn missing_table_returns_explicit_error_without_silent_fallback() {
        let layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some("part,mass [kg]\nA,10\n".to_string()),
            key_column: Some("part".to_string()),
        };
        let tbl = ParsedTable::from_data_layer(&layer).unwrap();
        let mut tables = BTreeMap::new();
        tables.insert("RealTable".to_string(), tbl);

        let lines = vec![(
            "0".to_string(),
            "m = lookup(\"WrongName\", \"A\", \"mass\")".to_string(),
        )];
        let mut ov = BTreeMap::new();
        let (_expanded, errs) =
            expand_series_and_table_calls_with_errors(&lines, &BTreeMap::new(), &tables, &mut ov);
        assert!(
            errs.get("0")
                .is_some_and(|e| e.contains("WrongName") && e.contains("not found")),
            "expected explicit missing-table error, got {errs:?}"
        );
    }

    #[test]
    fn tsv_semicolon_paren_units_thousands_commas_and_currency() {
        let tsv_layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some(
                "Part (Rev B)\tCost\th (W/(m^2*K))\tT_max (°C)\nUnit-1\t$1,250.50\t60\t85\nUnit-2\t€2,500\t120\t110\n"
                    .to_string(),
            ),
            key_column: None,
        };
        let tsv = ParsedTable::from_data_layer(&tsv_layer).expect("parse tsv");
        assert_eq!(tsv.columns[0].name, "Part (Rev B)");
        assert_eq!(tsv.columns[0].unit, None);
        assert_eq!(tsv.columns[2].name, "h");
        assert_eq!(tsv.columns[2].unit.as_deref(), Some("W/(m^2*K)"));
        assert_eq!(tsv.columns[3].name, "T_max");
        assert_eq!(tsv.columns[3].unit.as_deref(), Some("°C"));
        assert!((tsv.lookup_by_key("Unit-1", "Cost").unwrap().value - 1250.5).abs() < 1e-9);
        assert!((tsv.lookup_by_key("Unit-2", "Cost").unwrap().value - 2500.0).abs() < 1e-9);
        assert!((tsv.lookup_by_key("Unit-1", "h").unwrap().value - 60.0).abs() < 1e-9);
        assert!((tsv.lookup_by_key("Unit-1", "T_max").unwrap().value - (273.15 + 85.0)).abs() < 1e-9);

        let semi_layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some("item;mass (g);price\nBolt;1,500;-$12.50\n".to_string()),
            key_column: Some("item".to_string()),
        };
        let semi = ParsedTable::from_data_layer(&semi_layer).expect("parse semicolon csv");
        assert!((semi.lookup_by_key("Bolt", "mass").unwrap().value - 1.5).abs() < 1e-9);
        assert!((semi.lookup_by_key("Bolt", "price").unwrap().value - (-12.5)).abs() < 1e-9);
    }

    #[test]
    fn chained_lookup_to_interp_and_celsius_at_plus_interp2d() {
        let cat_layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some(
                "part,T_nom (°C),R_ref (mOhm)\nP1,50,10\nP2,100,25\n".to_string(),
            ),
            key_column: Some("part".to_string()),
        };
        let map_layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some(
                "T (°C),I (A),loss (W)\n25,10,10\n25,20,30\n75,10,20\n75,20,60\n".to_string(),
            ),
            key_column: None,
        };
        let mut tables = BTreeMap::new();
        tables.insert("Power Stage Catalog".to_string(), ParsedTable::from_data_layer(&cat_layer).unwrap());
        tables.insert("LossMap".to_string(), ParsedTable::from_data_layer(&map_layer).unwrap());

        let mut series = BTreeMap::new();
        series.insert(
            "derate".to_string(),
            Value::AxisSeries {
                axis: "temp".to_string(),
                x_unit: Some("°C".to_string()),
                x_values: vec![0.0, 50.0, 100.0],
                values: vec![1.0, 0.8, 0.4],
                unit: "1".to_string(),
                label: None,
            },
        );

        // Cross-line chaining + case-insensitive table name + °C series at() + 2D bilinear interp2d
        let lines = vec![
            ("0".to_string(), "T_op = lookup(\"power stage catalog\", \"P1\", \"T_nom\")".to_string()),
            ("1".to_string(), "R_interp = interp(\"Power Stage Catalog\", \"T_nom\", T_op + 25 K, \"R_ref\")".to_string()),
            ("2".to_string(), "f_derate = at(derate, 25 °C)".to_string()),
            ("3".to_string(), "P_loss = interp2d(\"lossmap\", \"T\", 50 °C, \"I\", 15 A, \"loss\")".to_string()),
            // Intra-line nested lookup inside interp!
            ("4".to_string(), "R_nested = interp(\"Power Stage Catalog\", \"T_nom\", lookup(\"Power Stage Catalog\", \"P1\", \"T_nom\"), \"R_ref\")".to_string()),
        ];
        let mut ov = BTreeMap::new();
        let (expanded, errs) =
            expand_series_and_table_calls_with_errors(&lines, &series, &tables, &mut ov);
        assert!(errs.is_empty(), "unexpected errors: {errs:?}");
        let solved = manifold_math::solve_lines(&expanded, &ov);
        assert!(solved.errors.is_empty(), "math errors: {:?}", solved.errors);

        // T_op = 50 °C -> T_op + 25 K = 75 °C -> halfway between (50, 10mOhm) and (100, 25mOhm) = 17.5 mOhm
        assert!((solved.values["R_interp"].value - 0.0175).abs() < 1e-9);
        // at(derate, 25 °C) -> halfway between (0 °C, 1.0) and (50 °C, 0.8) = 0.9 (NOT Kelvin/274.15!)
        assert!((solved.values["f_derate"].value - 0.9).abs() < 1e-9);
        // Bilinear midpoint of [10, 30; 20, 60] at (50 °C, 15 A) = (10 + 30 + 20 + 60) / 4 = 30 W
        assert!((solved.values["P_loss"].value - 30.0).abs() < 1e-9);
        assert!((solved.values["R_nested"].value - 0.010).abs() < 1e-9);
    }

    #[test]
    fn interp2d_handles_extreme_and_non_finite_edge_cases() {
        let layer = DataLayer {
            asset: String::new(),
            columns: vec![],
            inline_csv: Some("x,y,z\n0,0,0\n1e-18,1e-18,1\n1e18,1e18,2\n".to_string()),
            key_column: None,
        };
        let tbl = ParsedTable::from_data_layer(&layer).unwrap();
        for &(x, y) in &[(0.0, -0.0), (1e-18, 1e-18), (1e18, 1e18)] {
            let res = tbl
                .interp2d("x", Quantity::scalar(x), "y", Quantity::scalar(y), "z")
                .unwrap();
            assert!(res.value.is_finite(), "expected finite result for ({x}, {y})");
        }
        for &(x, y) in &[(f64::NAN, 0.0), (0.0, f64::INFINITY), (f64::NEG_INFINITY, 0.0)] {
            assert!(
                tbl.interp2d("x", Quantity::scalar(x), "y", Quantity::scalar(y), "z")
                    .is_err()
            );
        }
    }
}
