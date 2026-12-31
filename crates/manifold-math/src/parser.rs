//! Recursive-descent parser for Manifold equations, inequalities, and functions.

use std::collections::HashSet;

use manifold_units::{is_bracket_only_unit, is_core_unit, is_known_unit};

use crate::ast::{BinaryOp, Expr, MathError, Relation, Statement};
use crate::builtins::{builtin_arity, is_builtin_function, lookup_constant};

const MAX_SOURCE_LEN: usize = 1200;
const MAX_TOKENS: usize = 256;
const MAX_DEPTH: usize = 32;

fn is_reserved_js_name(name: &str) -> bool {
    matches!(name, "__proto__" | "constructor" | "prototype")
}

fn is_valid_ident(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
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

fn normalize_source(text: &str) -> String {
    strip_comment(text)
        .trim()
        .replace('≤', "<=")
        .replace('≥', ">=")
        .replace(":=", "=")
        .replace('²', "^2")
        .replace('³', "^3")
        .replace(['×', '·'], "*")
        .replace('−', "-")
        .replace("°C", "degC")
        .replace("°F", "degF")
        .replace("+-", "±")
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
                    "Use valid ASCII parameter names in function definitions.".to_string(),
                ));
            }
            if is_reserved_js_name(p)
                || is_core_unit(p)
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
    if is_core_unit(&name) {
        return Err(MathError::Parse(format!("{name} is reserved for a unit.")));
    }
    if lookup_constant(&name).is_some() || is_builtin_function(&name) {
        return Err(MathError::Parse(format!(
            "{name} is reserved for scientific mathematics."
        )));
    }

    let tokens = tokenize(body)?;
    let mut parser = Parser {
        tokens,
        pos: 0,
        depth: 0,
        deferred_function: false,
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
    })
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
    let bytes = raw.as_bytes();
    let mut idx = 0;
    if idx >= bytes.len() || !(bytes[idx].is_ascii_alphabetic() || bytes[idx] == b'_') {
        return None;
    }
    idx += 1;
    while idx < bytes.len() && (bytes[idx].is_ascii_alphanumeric() || bytes[idx] == b'_') {
        idx += 1;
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
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        let tok = match b {
            b'+' => {
                i += 1;
                Token::Plus
            }
            b'-' => {
                i += 1;
                Token::Minus
            }
            b'%' => {
                i += 1;
                Token::Percent
            }
            0xC2 if i + 1 < bytes.len() && bytes[i + 1] == 0xB1 => {
                // UTF-8 encoding of '±' (U+00B1)
                i += 2;
                Token::PlusMinus
            }
            b'*' => {
                i += 1;
                Token::Star
            }
            b'/' => {
                i += 1;
                Token::Slash
            }
            b'^' => {
                i += 1;
                Token::Caret
            }
            b'(' => {
                i += 1;
                Token::LParen
            }
            b')' => {
                i += 1;
                Token::RParen
            }
            b',' => {
                i += 1;
                Token::Comma
            }
            b'[' => {
                let start = i + 1;
                let mut end = start;
                while end < bytes.len() && bytes[end] != b']' {
                    end += 1;
                }
                if end >= bytes.len() {
                    return Err(MathError::Parse(format!(
                        "Unrecognized notation near “{}”.",
                        &body[i..body.len().min(i + 12)]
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
            b'0'..=b'9' | b'.' => {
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
                    return Err(MathError::Parse(format!(
                        "Unrecognized notation near “{}”.",
                        &body[start..body.len().min(start + 12)]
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
            c if c.is_ascii_alphabetic() || c == b'_' => {
                let start = i;
                i += 1;
                while i < bytes.len()
                    && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_')
                {
                    i += 1;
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
    param_set: HashSet<String>,
    can_call_user_functions: bool,
}

impl Parser {
    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn is_suffix_unit(&self, name: &str) -> bool {
        !self.param_set.contains(name) && is_known_unit(name) && !is_bracket_only_unit(name)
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
        matches!(
            e,
            Expr::Binary {
                op: BinaryOp::Mul | BinaryOp::Div,
                left,
                right,
            } if self.is_literal(left) && self.is_unit_tree(right)
        )
    }

    fn is_trailing_literal(&self, e: &Expr) -> bool {
        self.is_literal(e)
            || matches!(
                e,
                Expr::Binary {
                    op: BinaryOp::Mul,
                    right,
                    ..
                } if self.is_trailing_literal(right)
            )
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
            let spread = self.parse_product()?;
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
                let value = self.parse_sum()?;
                if !matches!(self.peek(), Some(Token::RParen)) {
                    return Err(MathError::Parse(
                        "A closing parenthesis is missing.".to_string(),
                    ));
                }
                self.pos += 1;
                Ok(value)
            }
            Token::Number(n) => Ok(Expr::Number(n)),
            Token::BracketUnit(unit_name) => {
                if !is_known_unit(&unit_name) && unit_name != "degC" && unit_name != "degF" {
                    return Err(MathError::Parse(
                        "Unsupported engineering unit.".to_string(),
                    ));
                }
                Ok(Expr::Unit(unit_name))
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
                                    if !is_core_unit(v)
                                        && v != "degC"
                                        && v != "degF"
                                        && lookup_constant(v).is_none()
                                        && !is_builtin_function(v)
                            );
                            if !valid_var {
                                return Err(MathError::Parse(
                                    "solve(residual, var, guess) requires a variable name as its second argument."
                                        .to_string(),
                                ));
                            }
                        } else if name == "prev" {
                            let valid_sym = matches!(
                                &args[0],
                                Expr::Name { name: s, .. }
                                    if !is_core_unit(s)
                                        && s != "degC"
                                        && s != "degF"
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
                    if !is_known_unit(&name) {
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
                        && !is_core_unit(&name)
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
        Expr::Name { name, .. } => is_known_unit(name) && is_builtin_function(name),
        Expr::Binary { left, right, .. } => has_function_unit(left) || has_function_unit(right),
        _ => false,
    }
}

fn mark_units(e: Expr) -> Expr {
    match e {
        Expr::Name { name, .. } => Expr::Unit(name),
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
