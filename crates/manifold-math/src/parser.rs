//! Recursive-descent parser for Manifold equations, inequalities, and functions.

use std::collections::HashSet;

use manifold_units::{is_bracket_only_unit, is_known_unit, parse_unit_expression};

use crate::ast::{
    canonicalize_unit_token, is_reserved_unit_name, BinaryOp, Expr, MathError, Relation, Statement,
};
use crate::builtins::{builtin_arity, is_builtin_function, lookup_constant};

const MAX_SOURCE_LEN: usize = 1200;
const MAX_TOKENS: usize = 256;
const MAX_DEPTH: usize = 32;

fn is_reserved_js_name(name: &str) -> bool {
    matches!(name, "__proto__" | "constructor" | "prototype")
}

fn is_ident_start(c: char) -> bool {
    c.is_alphabetic() || c == '_' || matches!(c, 'µ' | 'μ' | 'Ω' | 'Ω')
}

fn is_ident_continue(c: char) -> bool {
    c.is_alphabetic() || c.is_ascii_digit() || c == '_' || matches!(c, 'µ' | 'μ' | 'Ω' | 'Ω')
}

fn is_valid_ident(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if is_ident_start(c) => {}
        _ => return false,
    }
    chars.all(is_ident_continue)
}

/// Strip inline `# ...` or `// ...` comments from a calculation line.
pub fn strip_comment(text: &str) -> &str {
    let hash_pos = text.find('#');
    let slash_pos = text.find("//");
    let cut = match (hash_pos, slash_pos) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };
    match cut {
        Some(idx) => &text[..idx],
        None => text,
    }
}

/// True when a line is empty or consists solely of a `# ...` / `// ...` comment.
pub fn is_comment_or_blank(text: &str) -> bool {
    strip_comment(text).trim().is_empty()
}

fn superscript_char(c: char) -> Option<char> {
    match c {
        '⁺' => Some('+'),
        '⁻' => Some('-'),
        '⁰' => Some('0'),
        '¹' => Some('1'),
        '²' => Some('2'),
        '³' => Some('3'),
        '⁴' => Some('4'),
        '⁵' => Some('5'),
        '⁶' => Some('6'),
        '⁷' => Some('7'),
        '⁸' => Some('8'),
        '⁹' => Some('9'),
        _ => None,
    }
}

fn expand_unicode_superscripts(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(first) = superscript_char(c) {
            if !out.ends_with('^') {
                out.push('^');
            }
            out.push(first);
            while let Some(&next) = chars.peek() {
                if let Some(mapped) = superscript_char(next) {
                    out.push(mapped);
                    chars.next();
                } else {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Collapse formatted scientific literals like `4 × 10^-2` or `1.5 × 10^(-3)` into `4e-2` / `1.5e-3`,
/// while converting all other `×` glyphs to `*`.
fn collapse_sci_times_ten(s: &str) -> String {
    if !s.contains('×') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let ch = s[i..].chars().next().unwrap();
        if ch == '×' {
            let after_idx = i + ch.len_utf8();
            if let Some((trim_len, exp_str, consumed_after)) =
                try_match_sci_times_ten(&out, &s[after_idx..])
            {
                out.truncate(trim_len);
                out.push('e');
                out.push_str(&exp_str);
                i = after_idx + consumed_after;
                continue;
            }
            out.push('*');
            i = after_idx;
        } else {
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

fn try_match_sci_times_ten(before: &str, after: &str) -> Option<(usize, String, usize)> {
    // 1. Inspect the token immediately preceding `×` (skipping spaces/tabs).
    let trimmed = before.trim_end_matches([' ', '\t']);
    if trimmed.is_empty() {
        return None;
    }
    let bytes = trimmed.as_bytes();
    let mut num_start = bytes.len();
    let mut dot_count = 0usize;
    let mut has_digit = false;
    while num_start > 0 {
        let b = bytes[num_start - 1];
        if b.is_ascii_digit() {
            has_digit = true;
            num_start -= 1;
        } else if b == b'.' && dot_count == 0 {
            dot_count += 1;
            num_start -= 1;
        } else {
            break;
        }
    }
    if !has_digit {
        return None;
    }
    // Reject if the number is actually part of an identifier, exponent, or existing scientific literal.
    if num_start > 0 {
        let prefix = &trimmed[..num_start];
        let prev_char = prefix.chars().next_back().unwrap();
        if is_ident_continue(prev_char) || prev_char == '.' || prev_char == '^' {
            return None;
        }
        if prev_char == '+' || prev_char == '-' {
            let before_sign = &prefix[..prefix.len() - prev_char.len_utf8()];
            if let Some(e_char) = before_sign.chars().next_back() {
                if e_char == 'e' || e_char == 'E' {
                    let before_e = &before_sign[..before_sign.len() - e_char.len_utf8()];
                    if let Some(d) = before_e.chars().next_back() {
                        if d.is_ascii_digit() || d == '.' {
                            return None;
                        }
                    }
                }
            }
        }
        if let Some(prev_non_ws) = prefix.trim_end_matches([' ', '\t']).chars().next_back() {
            if prev_non_ws == '^' {
                return None;
            }
        }
    }

    // 2. Match `[ws] 10 [ws] ^ [ws] [( [ws]] [+-]? [0-9]+ [[ws] )]`.
    let ab = after.as_bytes();
    let mut p = 0;
    while p < ab.len() && (ab[p] == b' ' || ab[p] == b'\t') {
        p += 1;
    }
    if !after[p..].starts_with("10") {
        return None;
    }
    p += 2;
    while p < ab.len() && (ab[p] == b' ' || ab[p] == b'\t') {
        p += 1;
    }
    if p >= ab.len() || ab[p] != b'^' {
        return None;
    }
    p += 1;
    while p < ab.len() && (ab[p] == b' ' || ab[p] == b'\t') {
        p += 1;
    }
    let has_paren = if p < ab.len() && ab[p] == b'(' {
        p += 1;
        while p < ab.len() && (ab[p] == b' ' || ab[p] == b'\t') {
            p += 1;
        }
        true
    } else {
        false
    };
    let mut exp = String::new();
    if p < ab.len() && (ab[p] == b'+' || ab[p] == b'-') {
        exp.push(ab[p] as char);
        p += 1;
    }
    let digits_start = p;
    while p < ab.len() && ab[p].is_ascii_digit() {
        exp.push(ab[p] as char);
        p += 1;
    }
    if p == digits_start {
        return None;
    }
    if has_paren {
        while p < ab.len() && (ab[p] == b' ' || ab[p] == b'\t') {
            p += 1;
        }
        if p >= ab.len() || ab[p] != b')' {
            return None;
        }
        p += 1;
    } else if p < ab.len() && (ab[p] == b'.' || ab[p].is_ascii_digit()) {
        return None;
    }
    // Reject if followed by `^` (right-associative power chain like `1 × 10^2^3`).
    let mut lookahead = p;
    while lookahead < ab.len() && (ab[lookahead] == b' ' || ab[lookahead] == b'\t') {
        lookahead += 1;
    }
    if lookahead < ab.len() && ab[lookahead] == b'^' {
        return None;
    }

    Some((trimmed.len(), exp, p))
}

fn normalize_source(text: &str) -> String {
    let basic = strip_comment(text)
        .trim()
        .replace('≤', "<=")
        .replace('≥', ">=")
        .replace(":=", "=")
        .replace('·', "*")
        .replace('−', "-")
        .replace("°C", "degC")
        .replace("°F", "degF")
        .replace("+-", "±");
    let expanded = expand_unicode_superscripts(&basic);
    collapse_sci_times_ten(&expanded)
}

/// Parse a named statement (`Q := 800 W`, `T <= 100 °C`, `fn f(x) = x^2`).
pub fn parse_statement(text: &str) -> Result<Statement, MathError> {
    parse_statement_inner(text, true)
}

fn parse_statement_inner(text: &str, allow_user_calls: bool) -> Result<Statement, MathError> {
    let raw = normalize_source(text);
    if raw.len() > MAX_SOURCE_LEN {
        return Err(MathError::Parse(
            "Keep each calculation under 1,200 characters.".to_string(),
        ));
    }

    let mut params: Option<Vec<String>> = None;
    let mut param_set: HashSet<String> = HashSet::new();

    let (name, relation, body) = if raw.starts_with("fn ") || raw.starts_with("fn\t") {
        let rest = raw[2..].trim_start();
        let open = rest
            .find('(')
            .ok_or_else(|| MathError::Parse("Write a function definition like fn f(x, y) = x + y.".to_string()))?;
        let close = rest[open + 1..]
            .find(')')
            .map(|i| open + 1 + i)
            .ok_or_else(|| MathError::Parse("Write a function definition like fn f(x, y) = x + y.".to_string()))?;
        let fn_name = rest[..open].trim();
        if !is_valid_ident(fn_name) {
            return Err(MathError::Parse(
                "Write a function definition like fn f(x, y) = x + y.".to_string(),
            ));
        }
        if fn_name == "fn" {
            return Err(MathError::Parse("That name is reserved.".to_string()));
        }
        let param_str = rest[open + 1..close].trim();
        if param_str.is_empty() {
            return Err(MathError::Parse(
                "Function definitions need 1 to 8 parameters.".to_string(),
            ));
        }
        let parsed_params: Vec<String> = param_str
            .split(',')
            .map(|p| p.trim().to_string())
            .collect();
        if parsed_params.len() > 8 {
            return Err(MathError::Parse(
                "Keep function definitions within 8 parameters.".to_string(),
            ));
        }
        for p in &parsed_params {
            if !is_valid_ident(p) {
                return Err(MathError::Parse(
                    "Use valid parameter names in function definitions.".to_string(),
                ));
            }
            if is_reserved_js_name(p)
                || is_reserved_unit_name(p)
                || lookup_constant(p).is_some()
                || is_builtin_function(p)
            {
                return Err(MathError::Parse(format!(
                    "{p} is reserved and cannot be used as a parameter name."
                )));
            }
            if !param_set.insert(p.clone()) {
                return Err(MathError::Parse(format!(
                    "Duplicate parameter {p} in function {fn_name}."
                )));
            }
        }
        let after = rest[close + 1..].trim_start();
        let (rel, body) = split_relation(after).ok_or_else(|| {
            MathError::Parse("Write a function definition like fn f(x, y) = x + y.".to_string())
        })?;
        if rel != Relation::Assign {
            return Err(MathError::Parse(
                "Function definitions must use = or :=.".to_string(),
            ));
        }
        params = Some(parsed_params);
        (fn_name.to_string(), rel, body)
    } else {
        let (lhs, rel, body) = split_named_statement(&raw).ok_or_else(|| {
            MathError::Parse("Write a named equation, for example Q := 800 W.".to_string())
        })?;
        (lhs, rel, body)
    };

    if is_reserved_js_name(&name) || name.starts_with("__expr_") {
        return Err(MathError::Parse("That name is reserved.".to_string()));
    }
    if is_reserved_unit_name(&name) {
        return Err(MathError::Parse(format!("{name} is reserved for a unit.")));
    }
    if lookup_constant(&name).is_some() || is_builtin_function(&name) {
        return Err(MathError::Parse(format!(
            "{name} is reserved for scientific mathematics."
        )));
    }

    let (expr_body, display_unit) = if relation == Relation::Assign && params.is_none() {
        split_display_unit(body)
    } else {
        (body, None)
    };

    let tokens = tokenize(expr_body)?;
    let mut parser = Parser {
        tokens,
        pos: 0,
        depth: 0,
        deferred_function: false,
        in_uncertain_spread: false,
        param_set,
        can_call_user_functions: allow_user_calls || params.is_some(),
    };
    let expr = parser.parse_sum()?;
    if parser.pos != parser.tokens.len() {
        return Err(MathError::Parse(
            "Unexpected notation after the expression.".to_string(),
        ));
    }
    if parser.deferred_function {
        check_deferred_functions(&expr)?;
    }

    Ok(Statement {
        name,
        relation,
        expression: expr,
        raw: text.to_string(),
        anonymous: false,
        params,
        display_unit,
    })
}

fn is_valid_display_unit(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }
    let first = trimmed.chars().next().unwrap();
    if matches!(first, '+' | '-' | '*' | '/' | '^') {
        return false;
    }
    if !trimmed
        .chars()
        .any(|c| c.is_alphabetic() || matches!(c, 'µ' | 'μ' | 'Ω' | 'Ω' | '°' | 'Å'))
    {
        return false;
    }
    matches!(trimmed, "degC" | "degF" | "°C" | "°F") || parse_unit_expression(trimmed).is_ok()
}

/// Split an optional trailing `in <unit_expr>` display clause from an assignment RHS.
///
/// Disambiguates safely against `in` as inches (`L = 10 in`, `A = 10 in^2`, `tau = 20 lbf*in`,
/// `L = 10 in in mm`, `L = 50 mm in in`) by scanning standalone `in` tokens at paren depth 0
/// from right to left and requiring:
/// 1. The text before `in` is non-empty and does not end in an incomplete operator.
/// 2. The text after `in` is a valid non-empty unit expression running to end-of-line.
fn split_display_unit(body: &str) -> (&str, Option<String>) {
    let bytes = body.as_bytes();
    let mut depth = 0usize;
    let mut candidates = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'(' => depth += 1,
            b')' => depth = depth.saturating_sub(1),
            b'i' if depth == 0
                && i > 0
                && i + 2 < bytes.len()
                && bytes[i + 1] == b'n'
                && bytes[i - 1].is_ascii_whitespace()
                && bytes[i + 2].is_ascii_whitespace() =>
            {
                candidates.push(i);
            }
            _ => {}
        }
        i += 1;
    }

    for pos in candidates.into_iter().rev() {
        let lhs = body[..pos].trim_end();
        let rhs = body[pos + 2..].trim();
        if lhs.is_empty() || rhs.is_empty() {
            continue;
        }
        if let Some(last_ch) = lhs.chars().next_back() {
            if matches!(last_ch, '+' | '-' | '*' | '/' | '^' | '(' | ',' | '±') {
                continue;
            }
        }
        if is_valid_display_unit(rhs) {
            return (lhs, Some(rhs.to_string()));
        }
    }
    (body, None)
}

fn split_relation(s: &str) -> Option<(Relation, &str)> {
    let (rel, rest) = if let Some(r) = s.strip_prefix("<=") {
        (Relation::Le, r)
    } else if let Some(r) = s.strip_prefix(">=") {
        (Relation::Ge, r)
    } else if let Some(r) = s.strip_prefix('<') {
        (Relation::Lt, r)
    } else if let Some(r) = s.strip_prefix('>') {
        (Relation::Gt, r)
    } else {
        let r = s.strip_prefix('=')?;
        (Relation::Assign, r)
    };
    let body = rest.trim();
    if body.is_empty() {
        return None;
    }
    Some((rel, body))
}

fn split_named_statement(raw: &str) -> Option<(String, Relation, &str)> {
    let mut chars = raw.char_indices();
    let (_, first) = chars.next()?;
    if !is_ident_start(first) {
        return None;
    }
    let mut idx = first.len_utf8();
    for (pos, ch) in chars {
        if is_ident_continue(ch) {
            idx = pos + ch.len_utf8();
        } else {
            break;
        }
    }
    let name = raw[..idx].to_string();
    let rest = raw[idx..].trim_start();
    let (rel, body) = split_relation(rest)?;
    Some((name, rel, body))
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Number(f64),
    Ident(String),
    BracketUnit(String),
    Plus,
    Minus,
    PlusMinus,
    Percent,
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
    Comma,
}

fn tokenize(body: &str) -> Result<Vec<Token>, MathError> {
    let mut tokens = Vec::new();
    let bytes = body.as_bytes();
    let mut i = 0;
    while i < body.len() {
        let ch = body[i..].chars().next().unwrap();
        if ch.is_whitespace() {
            i += ch.len_utf8();
            continue;
        }
        let tok = match ch {
            '+' => {
                i += 1;
                Token::Plus
            }
            '-' => {
                i += 1;
                Token::Minus
            }
            '%' => {
                i += 1;
                Token::Percent
            }
            '±' => {
                i += ch.len_utf8();
                Token::PlusMinus
            }
            '*' => {
                i += 1;
                Token::Star
            }
            '/' => {
                i += 1;
                Token::Slash
            }
            '^' => {
                i += 1;
                Token::Caret
            }
            '(' => {
                i += 1;
                Token::LParen
            }
            ')' => {
                i += 1;
                Token::RParen
            }
            ',' => {
                i += 1;
                Token::Comma
            }
            '[' => {
                let start = i + 1;
                let mut end = start;
                while end < bytes.len() && bytes[end] != b']' {
                    end += 1;
                }
                if end >= bytes.len() {
                    let snippet: String = body[i..].chars().take(12).collect();
                    return Err(MathError::Parse(format!(
                        "Unrecognized notation near “{snippet}”."
                    )));
                }
                let inner = &body[start..end];
                if !is_valid_ident(inner) {
                    return Err(MathError::Parse(
                        "Unsupported engineering unit.".to_string(),
                    ));
                }
                i = end + 1;
                Token::BracketUnit(inner.to_string())
            }
            '0'..='9' | '.' => {
                let start = i;
                let mut has_dot = false;
                let mut has_digit = false;
                while i < bytes.len() {
                    match bytes[i] {
                        b'0'..=b'9' => {
                            has_digit = true;
                            i += 1;
                        }
                        b'.' if !has_dot => {
                            has_dot = true;
                            i += 1;
                        }
                        _ => break,
                    }
                }
                if !has_digit {
                    let snippet: String = body[start..].chars().take(12).collect();
                    return Err(MathError::Parse(format!(
                        "Unrecognized notation near “{snippet}”."
                    )));
                }
                if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
                    let exp_start = i;
                    i += 1;
                    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
                        i += 1;
                    }
                    let digits_start = i;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                    if i == digits_start {
                        // Not a valid exponent; backtrack so `e` is parsed as identifier/constant
                        i = exp_start;
                    }
                }
                let num_str = &body[start..i];
                let val = num_str.parse::<f64>().map_err(|_| {
                    MathError::Parse(format!("Invalid number literal: {num_str}"))
                })?;
                Token::Number(val)
            }
            c if is_ident_start(c) => {
                let start = i;
                i += c.len_utf8();
                while i < body.len() {
                    let next = body[i..].chars().next().unwrap();
                    if is_ident_continue(next) {
                        i += next.len_utf8();
                    } else {
                        break;
                    }
                }
                Token::Ident(body[start..i].to_string())
            }
            _ => {
                let snippet: String = body[i..].chars().take(12).collect();
                return Err(MathError::Parse(format!(
                    "Unrecognized notation near “{snippet}”. Use scalar arithmetic and supported scientific functions."
                )));
            }
        };
        tokens.push(tok);
        if tokens.len() > MAX_TOKENS {
            return Err(MathError::Parse(
                "Keep expressions within 256 tokens.".to_string(),
            ));
        }
    }
    Ok(tokens)
}

struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    depth: usize,
    deferred_function: bool,
    in_uncertain_spread: bool,
    param_set: HashSet<String>,
    can_call_user_functions: bool,
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn is_suffix_unit(&self, name: &str) -> bool {
        if self.param_set.contains(name) {
            return false;
        }
        let canon = canonicalize_unit_token(name);
        is_known_unit(&canon) && !is_bracket_only_unit(&canon)
    }

    fn is_unit_tree(&self, e: &Expr) -> bool {
        match e {
            Expr::Unit(_) => true,
            Expr::Name { name, .. } => {
                self.is_suffix_unit(name) || name == "degC" || name == "degF"
            }
            Expr::Binary {
                op: BinaryOp::Pow,
                left,
                right,
            } => self.is_unit_tree(left) && is_num_expr(right),
            Expr::Binary {
                op: BinaryOp::Mul | BinaryOp::Div,
                left,
                right,
            } => self.is_unit_tree(left) && self.is_unit_tree(right),
            _ => false,
        }
    }

    fn is_literal(&self, e: &Expr) -> bool {
        if is_num_expr(e) || matches!(e, Expr::Constant(_)) {
            return true;
        }
        match e {
            Expr::UnaryNeg(inner) => self.is_literal(inner),
            Expr::Binary {
                op: BinaryOp::Pow,
                left,
                right,
            } => is_num_expr(left) && is_num_expr(right),
            Expr::Binary {
                op: BinaryOp::Mul | BinaryOp::Div,
                left,
                right,
            } => self.is_literal(left) && self.is_unit_tree(right),
            _ => false,
        }
    }

    fn is_trailing_literal(&self, e: &Expr) -> bool {
        if self.is_literal(e) {
            return true;
        }
        match e {
            Expr::UnaryNeg(inner) => self.is_trailing_literal(inner),
            Expr::Binary {
                op: BinaryOp::Mul,
                left,
                right,
            } => {
                self.is_trailing_literal(right)
                    || (self.is_trailing_literal(left) && self.is_unit_tree(right))
            }
            Expr::Binary {
                op: BinaryOp::Div,
                left,
                right,
            } => self.is_trailing_literal(left) && self.is_unit_tree(right),
            _ => false,
        }
    }

    /// True when `e` ends in a numeric literal that already has at least one unit attached
    /// (e.g. `0.115 Nm`, `60 km`, `10 V`, `20 lbf`, `60 W/(m^2*K)`), so trailing `*`/`/`
    /// unit chains like `0.115 Nm/A` or `20 lbf*in` resolve as compound units without turning
    /// plain variable expressions like `2 * m`, `1 / h`, or `P / A` into units.
    fn is_trailing_unit_literal(&self, e: &Expr) -> bool {
        match e {
            Expr::UnaryNeg(inner) => self.is_trailing_unit_literal(inner),
            Expr::Binary {
                op: BinaryOp::Mul | BinaryOp::Div,
                left,
                right,
            } => self.is_trailing_literal(left) && self.is_unit_tree(right),
            _ => false,
        }
    }

    fn parse_sum(&mut self) -> Result<Expr, MathError> {
        let mut left = self.parse_uncertain()?;
        while let Some(tok) = self.peek() {
            let op = match tok {
                Token::Plus => BinaryOp::Add,
                Token::Minus => BinaryOp::Sub,
                _ => break,
            };
            self.pos += 1;
            let right = self.parse_uncertain()?;
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    /// Parse `nominal ± spread` or `nominal ± pct%` (e.g. `1.2 ± 0.15 K/W`, `25 mOhm ± 10%`).
    fn parse_uncertain(&mut self) -> Result<Expr, MathError> {
        let left = self.parse_product()?;
        if matches!(self.peek(), Some(Token::PlusMinus)) {
            self.pos += 1;
            let prev = self.in_uncertain_spread;
            self.in_uncertain_spread = true;
            let spread_res = self.parse_product();
            self.in_uncertain_spread = prev;
            let spread = spread_res?;
            let is_percent = if matches!(self.peek(), Some(Token::Percent)) {
                self.pos += 1;
                true
            } else {
                false
            };
            // If nominal is bare number and spread carries a trailing unit (e.g. `1.2 ± 0.15 K/W`),
            // lift the unit onto the nominal value cleanly during evaluation.
            return Ok(Expr::Uncertain {
                nominal: Box::new(left),
                spread: Box::new(spread),
                is_percent,
            });
        }
        Ok(left)
    }

    fn parse_product(&mut self) -> Result<Expr, MathError> {
        let mut left = self.parse_power()?;
        while let Some(tok) = self.peek() {
            let (op, implicit) = match tok {
                Token::Star => {
                    self.pos += 1;
                    (BinaryOp::Mul, false)
                }
                Token::Slash => {
                    self.pos += 1;
                    (BinaryOp::Div, false)
                }
                Token::LParen | Token::BracketUnit(_) | Token::Ident(_) | Token::Number(_) => {
                    (BinaryOp::Mul, true)
                }
                _ => break,
            };
            let mut right = self.parse_power()?;
            if ((implicit && self.is_trailing_literal(&left))
                || (!implicit && self.is_trailing_unit_literal(&left))
                || (self.deferred_function && has_function_unit(&right) && self.is_literal(&left)))
                && self.is_unit_tree(&right)
            {
                right = mark_units(right);
            }
            left = Expr::Binary {
                op,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        Ok(left)
    }

    fn parse_power(&mut self) -> Result<Expr, MathError> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(MathError::Parse(
                "Keep expression nesting within 32 levels.".to_string(),
            ));
        }
        let mut left = self.parse_primary()?;
        if matches!(self.peek(), Some(Token::Caret)) {
            self.pos += 1;
            let right = self.parse_power()?;
            left = Expr::Binary {
                op: BinaryOp::Pow,
                left: Box::new(left),
                right: Box::new(right),
            };
        }
        self.depth -= 1;
        Ok(left)
    }

    fn parse_primary(&mut self) -> Result<Expr, MathError> {
        let tok = self
            .tokens
            .get(self.pos)
            .cloned()
            .ok_or_else(|| MathError::Parse("Expected a number, variable, or parenthesis.".to_string()))?;
        self.pos += 1;

        match tok {
            Token::Minus => Ok(Expr::UnaryNeg(Box::new(self.parse_power()?))),
            Token::Plus => self.parse_primary(),
            Token::LParen => {
                let prev = self.in_uncertain_spread;
                self.in_uncertain_spread = false;
                let value_res = self.parse_sum();
                self.in_uncertain_spread = prev;
                let value = value_res?;
                if !matches!(self.peek(), Some(Token::RParen)) {
                    return Err(MathError::Parse(
                        "A closing parenthesis is missing.".to_string(),
                    ));
                }
                self.pos += 1;
                if !self.in_uncertain_spread && matches!(self.peek(), Some(Token::Percent)) {
                    self.pos += 1;
                    return Ok(Expr::Binary {
                        op: BinaryOp::Div,
                        left: Box::new(value),
                        right: Box::new(Expr::Number(100.0)),
                    });
                }
                Ok(value)
            }
            Token::Number(n) => {
                if !self.in_uncertain_spread && matches!(self.peek(), Some(Token::Percent)) {
                    self.pos += 1;
                    Ok(Expr::Number(n / 100.0))
                } else {
                    Ok(Expr::Number(n))
                }
            }
            Token::BracketUnit(unit_name) => {
                let canon = canonicalize_unit_token(&unit_name);
                if !is_known_unit(&canon) && canon != "degC" && canon != "degF" {
                    return Err(MathError::Parse(
                        "Unsupported engineering unit.".to_string(),
                    ));
                }
                Ok(Expr::Unit(canon.into_owned()))
            }
            Token::Ident(name) => {
                if is_reserved_js_name(&name) {
                    return Err(MathError::Parse("That name is reserved.".to_string()));
                }
                if let Some((low, high)) = builtin_arity(&name) {
                    if matches!(self.peek(), Some(Token::LParen)) {
                        self.pos += 1;
                        let mut args = Vec::new();
                        if !matches!(self.peek(), Some(Token::RParen)) {
                            args.push(self.parse_sum()?);
                            while matches!(self.peek(), Some(Token::Comma)) {
                                self.pos += 1;
                                args.push(self.parse_sum()?);
                            }
                        }
                        if !matches!(self.peek(), Some(Token::RParen)) {
                            return Err(MathError::Parse(
                                "A closing parenthesis is missing.".to_string(),
                            ));
                        }
                        self.pos += 1;
                        if args.len() < low || args.len() > high {
                            let range = if low == high {
                                low.to_string()
                            } else {
                                format!("{low}–{high}")
                            };
                            return Err(MathError::Parse(format!(
                                "Use {range} arguments for {name}."
                            )));
                        }
                        if name == "solve" {
                            let valid_var = matches!(
                                &args[1],
                                Expr::Name { name: v, .. }
                                    if !is_reserved_unit_name(v)
                                        && lookup_constant(v).is_none()
                                        && !is_builtin_function(v)
                            );
                            if !valid_var {
                                return Err(MathError::Parse(
                                    "solve(residual, var, guess[, lo[, hi]]) requires a variable name as its second argument."
                                        .to_string(),
                                ));
                            }
                        } else if name == "prev" {
                            let valid_sym = matches!(
                                &args[0],
                                Expr::Name { name: s, .. }
                                    if !is_reserved_unit_name(s)
                                        && lookup_constant(s).is_none()
                                        && !is_builtin_function(s)
                            );
                            if !valid_sym {
                                return Err(MathError::Parse(
                                    "prev(symbol, init) requires a symbol name as its first argument."
                                        .to_string(),
                                ));
                            }
                        }
                        return Ok(Expr::Call { name, args });
                    }
                    if !is_known_unit(&canonicalize_unit_token(&name)) {
                        return Err(MathError::Parse(format!(
                            "Use parentheses and arguments for {name}."
                        )));
                    }
                    self.deferred_function = true;
                }

                if matches!(self.peek(), Some(Token::LParen)) {
                    if matches!(self.tokens.get(self.pos + 1), Some(Token::RParen)) {
                        return Err(MathError::Parse(format!(
                            "Unsupported scientific function {name}."
                        )));
                    }
                    let mut nesting = 0usize;
                    let mut has_comma = false;
                    for t in &self.tokens[self.pos..] {
                        match t {
                            Token::LParen => nesting += 1,
                            Token::RParen => {
                                nesting -= 1;
                                if nesting == 0 {
                                    break;
                                }
                            }
                            Token::Comma if nesting == 1 => has_comma = true,
                            _ => {}
                        }
                    }
                    let can_be_user_fn = self.can_call_user_functions
                        && !self.param_set.contains(&name)
                        && !is_reserved_unit_name(&name)
                        && lookup_constant(&name).is_none();
                    let preceded_by_number = self.pos >= 2
                        && matches!(self.tokens.get(self.pos - 2), Some(Token::Number(_)));

                    if has_comma {
                        if !can_be_user_fn {
                            return Err(MathError::Parse(format!(
                                "Unsupported scientific function {name}."
                            )));
                        }
                        self.pos += 1;
                        let mut args = vec![self.parse_sum()?];
                        while matches!(self.peek(), Some(Token::Comma)) {
                            self.pos += 1;
                            args.push(self.parse_sum()?);
                        }
                        if !matches!(self.peek(), Some(Token::RParen)) {
                            return Err(MathError::Parse(
                                "A closing parenthesis is missing.".to_string(),
                            ));
                        }
                        self.pos += 1;
                        if args.len() > 8 {
                            return Err(MathError::Parse(
                                "Keep function calls within 8 arguments.".to_string(),
                            ));
                        }
                        return Ok(Expr::Call { name, args });
                    }
                    if can_be_user_fn && !(self.is_suffix_unit(&name) && preceded_by_number) {
                        self.pos += 1;
                        let arg = self.parse_sum()?;
                        if !matches!(self.peek(), Some(Token::RParen)) {
                            return Err(MathError::Parse(
                                "A closing parenthesis is missing.".to_string(),
                            ));
                        }
                        self.pos += 1;
                        return Ok(Expr::Call {
                            name,
                            args: vec![arg],
                        });
                    }
                }

                if lookup_constant(&name).is_some() {
                    return Ok(Expr::Constant(name));
                }
                let param = self.param_set.contains(&name);
                Ok(Expr::Name { name, param })
            }
            _ => Err(MathError::Parse(
                "Expected a number, variable, or parenthesis.".to_string(),
            )),
        }
    }
}

fn is_num_expr(e: &Expr) -> bool {
    match e {
        Expr::Number(_) => true,
        Expr::UnaryNeg(inner) => is_num_expr(inner),
        _ => false,
    }
}

fn has_function_unit(e: &Expr) -> bool {
    match e {
        Expr::Name { name, .. } => {
            is_known_unit(&canonicalize_unit_token(name)) && is_builtin_function(name)
        }
        Expr::Binary { left, right, .. } => has_function_unit(left) || has_function_unit(right),
        _ => false,
    }
}

fn mark_units(e: Expr) -> Expr {
    match e {
        Expr::Name { name, .. } => Expr::Unit(canonicalize_unit_token(&name).into_owned()),
        Expr::Binary { op, left, right } => Expr::Binary {
            op,
            left: Box::new(mark_units(*left)),
            right: if op == BinaryOp::Pow {
                right
            } else {
                Box::new(mark_units(*right))
            },
        },
        other => other,
    }
}

fn check_deferred_functions(e: &Expr) -> Result<(), MathError> {
    match e {
        Expr::Name { name, .. } if is_builtin_function(name) => Err(MathError::Parse(format!(
            "Use parentheses and arguments for {name}."
        ))),
        Expr::UnaryNeg(inner) => check_deferred_functions(inner),
        Expr::Uncertain {
            nominal, spread, ..
        } => {
            check_deferred_functions(nominal)?;
            check_deferred_functions(spread)
        }
        Expr::Binary { left, right, .. } => {
            check_deferred_functions(left)?;
            check_deferred_functions(right)
        }
        Expr::Call { args, .. } => {
            for a in args {
                check_deferred_functions(a)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
