//! Manifold v2 engineering math kernel: expression AST, parser, evaluator, and gates.

pub mod ast;
pub mod builtins;
pub mod eval;
pub mod parser;

pub use ast::{
    is_quantity_literal, is_unit_expression, references, BinaryOp, CheckedConstraint, Expr,
    MathError, Relation, Statement,
};
pub use eval::{
    evaluate_expr, evaluate_expr_draw, has_uncertainty, parse_lines, solve_lines, solve_lines_draw,
    solve_parsed_fast, solve_parsed_fast_draw, FastSolved, ParsedLines, Solved,
};
pub use parser::{is_comment_or_blank, parse_statement, strip_comment};

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use manifold_units::{display, Dimension, Quantity};

    use super::*;

    fn rows(lines: &[&str]) -> Vec<(String, String)> {
        lines
            .iter()
            .enumerate()
            .map(|(i, s)| (i.to_string(), (*s).to_string()))
            .collect()
    }

    #[test]
    fn thermal_balance_and_gate_parity() {
        let thermal = rows(&[
            "T_ambient := 25 °C",
            "Q := 800 W",
            "h := 60 W/(m^2 K)",
            "A := 0.2 m^2",
            "T := T_ambient + Q/(h A)",
            "T <= 100 °C",
        ]);
        let solved = solve_lines(&thermal, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);
        assert_eq!(display(solved.values["T"], None), "91.67 °C");
        assert!(solved.constraints["5"].pass);
        assert!(
            (solved.values["T"].value - 273.15 - (25.0 + 800.0 / (60.0 * 0.2))).abs() < 1e-10
        );

        let minimum = 800.0 / (60.0 * (100.0 - 25.0));
        for (area, expected_pass) in [
            (minimum - 1e-6, false),
            (minimum, true),
            (minimum + 1e-6, true),
        ] {
            let mut ov = BTreeMap::new();
            ov.insert("A".to_string(), Quantity::new(area, Dimension::from_4(0.0, 2.0, 0.0, 0.0)));
            let res = solve_lines(&thermal, &ov);
            assert_eq!(res.constraints["5"].pass, expected_pass);
        }

        let mut alt_ov = BTreeMap::new();
        alt_ov.insert(
            "h".to_string(),
            Quantity::new(40.0, Dimension::from_4(1.0, 0.0, -3.0, -1.0)),
        );
        let alt = solve_lines(&thermal, &alt_ov);
        assert_eq!(display(alt.values["T"], None), "125 °C");
        assert!(!alt.constraints["5"].pass);
    }

    #[test]
    fn precedence_units_and_forward_references() {
        let s = solve_lines(&rows(&["A := 2000 cm^2"]), &BTreeMap::new());
        assert_eq!(display(s.values["A"], None), "0.2 m²");

        let s = solve_lines(&rows(&["T := -20 °C + 5 K"]), &BTreeMap::new());
        assert_eq!(display(s.values["T"], None), "-15 °C");

        let s = solve_lines(&rows(&["delta := 100 °C - 25 °C"]), &BTreeMap::new());
        assert_eq!(display(s.values["delta"], None), "75 K");

        let s = solve_lines(&rows(&["answer := -2^2"]), &BTreeMap::new());
        assert_eq!(display(s.values["answer"], None), "-4");

        let s = solve_lines(&rows(&["answer := 2^3^2"]), &BTreeMap::new());
        assert_eq!(display(s.values["answer"], None), "512");

        let s = solve_lines(
            &rows(&[
                "T := 25 °C + Q/(h*A)",
                "A := .2 m^2",
                "h := 60 W/(m^2 K)",
                "Q := 800 W",
            ]),
            &BTreeMap::new(),
        );
        assert_eq!(display(s.values["T"], None), "91.67 °C");
    }

    #[test]
    fn boundary_coincidence_and_unit_mismatch_diagnostics() {
        let close = solve_lines(&rows(&["p = 1.0004 W", "p <= 1 W"]), &BTreeMap::new());
        assert_eq!(display(close.values["p"], None), "1 W");
        assert_eq!(close.values["p"].value, 1.0004);
        assert!(!close.constraints["1"].pass);
        let boundary = close.constraints["1"].boundary.as_deref().unwrap();
        assert!(boundary.contains("Actual 1.0004, limit 1"), "{boundary}");

        let mismatch = solve_lines(
            &rows(&["x := 4 s", "k := 10 N/mm", "F = k*x", "F < 30 N"]),
            &BTreeMap::new(),
        );
        assert_eq!(
            mismatch.errors["3"],
            "The result F has units kg·s^-1, but its limit has units N. Check the units of F and its inputs."
        );
        assert!(!mismatch.constraints.contains_key("3"));

        let scalar_mismatch = solve_lines(&rows(&["x := 1", "x < 2 m"]), &BTreeMap::new());
        assert_eq!(
            scalar_mismatch.errors["1"],
            "The result x has units 1, but its limit has units m. Check the units of x and its inputs."
        );

        for pair in [
            ["T := 25 °C", "T < 30 K"],
            ["T := 25 K", "T < 30 °C"],
        ] {
            let m = solve_lines(&rows(&pair), &BTreeMap::new());
            assert_eq!(
                m.errors["1"],
                "The result T and its limit mix absolute temperature and a temperature difference. Use matching temperature conventions."
            );
            assert!(m.constraints.is_empty());
        }
    }

    #[test]
    fn invalid_inputs_and_security_guards() {
        for bad in [
            &["x := 1 m + 1 W"][..],
            &["x := 25 °C + 30 °C"][..],
            &["x := 25 °C * 2"][..],
            &["x := 1/0"][..],
            &["x := y + 1", "y := x + 1"][..],
            &["x := 1", "x := 2"][..],
            &["x := missing"][..],
            &["x := 1e999"][..],
            &["x := 1 m", "x <= 1 W"][..],
            &["x := 1", "x <= 25 °C"][..],
            &["x := 2^99"][..],
        ] {
            let res = solve_lines(&rows(bad), &BTreeMap::new());
            assert!(!res.errors.is_empty(), "Expected error for {:?}", bad);
        }

        for payload in [
            "x := globalThis.alert(1)",
            "x := __proto__.constructor",
            "x := import('x')",
        ] {
            assert!(parse_statement(payload).is_err(), "Should reject {payload}");
        }
    }

    #[test]
    fn system_blocks_v1_mosfet_thermal_and_corners_parity() {
        // Power Stage: MOSFET A (budget) vs SiC MOSFET B (equations)
        let mosfet_a = solve_lines(
            &rows(&["Q_heat = 65 W", "mass = 0.8 kg"]),
            &BTreeMap::new(),
        );
        assert!(mosfet_a.errors.is_empty());
        assert_eq!(display(mosfet_a.values["Q_heat"], None), "65 W");

        let mosfet_b = solve_lines(
            &rows(&[
                "I_rms = 40 A",
                "R_ds = 0.025 ohm",
                "Q_heat = I_rms^2 * R_ds",
                "mass = 0.6 kg",
            ]),
            &BTreeMap::new(),
        );
        assert!(mosfet_b.errors.is_empty(), "{:?}", mosfet_b.errors);
        assert_eq!(display(mosfet_b.values["Q_heat"], None), "40 W");

        // Thermal Sink with wired Q_heat
        let sink_lines = rows(&[
            "T_amb = 58 °C",
            "R_th = 1.2 K/W",
            "T_j = T_amb + Q_heat * R_th",
            "T_j <= 125 °C",
            "mass = 0.9 kg",
        ]);

        // Baseline: 65 W -> 136 °C -> FAIL
        let mut ov_a = BTreeMap::new();
        ov_a.insert("Q_heat".to_string(), mosfet_a.values["Q_heat"]);
        let sink_a = solve_lines(&sink_lines, &ov_a);
        assert!(sink_a.errors.is_empty(), "{:?}", sink_a.errors);
        assert_eq!(display(sink_a.values["T_j"], None), "136 °C");
        assert!(!sink_a.constraints["3"].pass);

        // SiC upgrade: 40 W -> 106 °C -> PASS
        let mut ov_b = BTreeMap::new();
        ov_b.insert("Q_heat".to_string(), mosfet_b.values["Q_heat"]);
        let sink_b = solve_lines(&sink_lines, &ov_b);
        assert!(sink_b.errors.is_empty(), "{:?}", sink_b.errors);
        assert_eq!(display(sink_b.values["T_j"], None), "106 °C");
        assert!(sink_b.constraints["3"].pass);

        // Operating Corners: Nominal (25 °C) vs Hot-Ambient (58 °C)
        let corner_lines = rows(&["T_j = T_amb + 75 K", "T_j <= 125 °C"]);
        let mut nom_ov = BTreeMap::new();
        nom_ov.insert("T_amb".to_string(), Quantity::from_celsius(25.0));
        let nom = solve_lines(&corner_lines, &nom_ov);
        assert!(nom.constraints["1"].pass);

        let mut hot_ov = BTreeMap::new();
        hot_ov.insert("T_amb".to_string(), Quantity::from_celsius(58.0));
        let hot = solve_lines(&corner_lines, &hot_ov);
        assert!(!hot.constraints["1"].pass);
    }

    #[test]
    fn scientific_functions_and_user_defined_functions() {
        let s = solve_lines(
            &rows(&[
                "fn power(i, r) = i^2 * r",
                "P = power(40 A, 25 mOhm)",
                "z = z_rlc_mag(10 ohm, 1 mH, 100 uF, 1 kHz)",
                "y = interp(2.5, 0, 0 W, 2, 10 W, 4, 30 W)",
                "c = clamp(150 W, 0 W, 100 W)",
                "b = if_gt(120 °C, 100 °C, 1, 0)",
                "d = db20(10)",
            ]),
            &BTreeMap::new(),
        );
        assert!(s.errors.is_empty(), "{:?}", s.errors);
        assert_eq!(display(s.values["P"], None), "40 W");
        assert_eq!(display(s.values["y"], None), "15 W");
        assert_eq!(display(s.values["c"], None), "100 W");
        assert_eq!(s.values["b"].value, 1.0);
        assert!((s.values["d"].value - 20.0).abs() < 1e-12);
        assert_eq!(s.values["z"].dimension, Dimension::RESISTANCE);
    }

    #[test]
    fn quantity_literal_classification_parity() {
        for lit in ["20", "-20", "20 K", "12 W/(m^2*K)", "25 °C"] {
            let stmt = parse_statement(&format!("x = {lit}")).unwrap();
            assert!(is_quantity_literal(&stmt.expression), "expected literal: {lit}");
        }
        for expr in ["2+3", "2*3", "1/3", "2^3", "(2 m)*(3 m)", "a+2"] {
            let stmt = parse_statement(&format!("x = {expr}")).unwrap();
            assert!(!is_quantity_literal(&stmt.expression), "expected non-literal: {expr}");
        }
    }

    #[test]
    fn correlated_ensemble_eliminates_interval_dependency_explosion() {
        let lines = rows(&[
            "R_th = 1.2 ± 0.15 K/W",
            "R_ds = 25 mOhm ± 10%",
            "zero_check = R_th - R_th",
            "ratio = R_ds / (R_ds + R_ds)",
        ]);
        // Draw 0 (nominal), Draw 1 (-1 sigma/bound), Draw 2 (+1 sigma/bound), Draw 3..10 (quasi-random)
        for draw in 0..10 {
            let solved = solve_lines_draw(&lines, &BTreeMap::new(), draw, 10, 42);
            assert!(solved.errors.is_empty(), "draw {draw}: {:?}", solved.errors);
            // x - x == 0 identically on EVERY correlated draw!
            assert!(solved.values["zero_check"].value.abs() < 1e-15);
            // x / (x + x) == 0.5 identically on EVERY correlated draw!
            assert!((solved.values["ratio"].value - 0.5).abs() < 1e-15);
        }
        let low = solve_lines_draw(&lines, &BTreeMap::new(), 1, 10, 42);
        let high = solve_lines_draw(&lines, &BTreeMap::new(), 2, 10, 42);
        assert!((low.values["R_th"].value - 1.05).abs() < 1e-12);
        assert!((high.values["R_th"].value - 1.35).abs() < 1e-12);
        assert!((low.values["R_ds"].value - 0.0225).abs() < 1e-12);
        assert!((high.values["R_ds"].value - 0.0275).abs() < 1e-12);
    }

    #[test]
    fn inline_and_full_line_comments() {
        let lines = rows(&[
            "# Section: Thermal balance",
            "   // Indented comment",
            "fn loss(i, r) = i^2 * r # conduction loss",
            "I = 40 A // RMS current",
            "R = 25 mOhm # on-resistance",
            "Q = loss(I, R) // total dissipation",
            "Q <= 50 W # thermal limit",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);
        assert_eq!(display(solved.values["Q"], None), "40 W");
        assert!(solved.constraints["6"].pass);
    }

    #[test]
    fn user_defined_functions_with_uncertainty_draws() {
        let lines = rows(&[
            "fn power(i, r) = i^2 * r",
            "I = 40 ± 4 A",
            "R = 25 mOhm ± 10%",
            "P = power(I, R)",
            "diff = power(I, R) - P",
            "P <= 55 W",
        ]);
        for draw in 0..10 {
            let solved = solve_lines_draw(&lines, &BTreeMap::new(), draw, 10, 99);
            assert!(solved.errors.is_empty(), "draw {draw}: {:?}", solved.errors);
            // Correlated draw: calling power(I, R) twice yields identical value
            assert!(solved.values["diff"].value.abs() < 1e-12);
        }
        let nom = solve_lines_draw(&lines, &BTreeMap::new(), 0, 10, 99);
        let low = solve_lines_draw(&lines, &BTreeMap::new(), 1, 10, 99);
        let high = solve_lines_draw(&lines, &BTreeMap::new(), 2, 10, 99);
        assert!((nom.values["P"].value - 40.0).abs() < 1e-12);
        // draw 1: I = 36 A, R = 0.0225 ohm -> P = 36^2 * 0.0225 = 29.16 W
        assert!((low.values["P"].value - 29.16).abs() < 1e-12);
        // draw 2: I = 44 A, R = 0.0275 ohm -> P = 44^2 * 0.0275 = 53.24 W
        assert!((high.values["P"].value - 53.24).abs() < 1e-12);
        assert!(high.constraints["5"].pass);
    }

    #[test]
    fn solve_radiative_t4_equilibrium() {
        let lines = rows(&[
            "eps = 0.85",
            "T_s = 3 K",
            "q_in = 400 W/m^2",
            "T_eq = solve(eps * 5.670374e-8 W/(m^2*K^4) * (T^4 - T_s^4) - q_in, T, 300 K)",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);
        let t_eq = solved.values["T_eq"];
        assert_eq!(t_eq.dimension, Dimension::TEMPERATURE);
        assert!(!t_eq.absolute);
        let expected = (400.0_f64 / (0.85 * 5.670374e-8) + 3.0_f64.powi(4)).powf(0.25);
        assert!(
            (t_eq.value - expected).abs() < 1e-7,
            "expected {expected} K, got {} K",
            t_eq.value
        );

        // References must exclude bound solve variable `T`
        let stmt = parse_statement(
            "T_eq = solve(eps * 5.670374e-8 W/(m^2*K^4) * (T^4 - T_s^4) - q_in, T, 300 K)",
        )
        .unwrap();
        let refs = references(&stmt.expression);
        assert!(!refs.contains(&"T".to_string()), "bound var T leaked: {refs:?}");
        assert!(refs.contains(&"q_in".to_string()));

        // Affine °C guess rejected cleanly
        let bad_affine = solve_lines(
            &rows(&["x = solve(T - 300 K, T, 25 °C)"]),
            &BTreeMap::new(),
        );
        assert!(!bad_affine.errors.is_empty());

        // Invalid second arg rejected at parse time
        assert!(parse_statement("x = solve(T - 1, 5, 1)").is_err());
        assert!(parse_statement("x = solve(T - 1, pi, 1)").is_err());
        assert!(parse_statement("x = prev(5, 1)").is_err());
    }

    #[test]
    fn solve_implicit_nonlinear_under_uncertainty_draws() {
        let lines = rows(&[
            "eps = 0.85",
            "T_s = 3 K",
            "q_in = 400 ± 40 W/m^2",
            "T_eq = solve(eps * 5.670374e-8 W/(m^2*K^4) * (T^4 - T_s^4) - q_in, T, 300 K)",
            "check = eps * 5.670374e-8 W/(m^2*K^4) * (T_eq^4 - T_s^4) - q_in",
        ]);
        let nom = solve_lines_draw(&lines, &BTreeMap::new(), 0, 16, 77);
        let lo = solve_lines_draw(&lines, &BTreeMap::new(), 1, 16, 77);
        let hi = solve_lines_draw(&lines, &BTreeMap::new(), 2, 16, 77);
        assert!(nom.errors.is_empty(), "{:?}", nom.errors);
        assert!(lo.errors.is_empty(), "{:?}", lo.errors);
        assert!(hi.errors.is_empty(), "{:?}", hi.errors);

        let exp_lo = (360.0_f64 / (0.85 * 5.670374e-8) + 81.0).powf(0.25);
        let exp_hi = (440.0_f64 / (0.85 * 5.670374e-8) + 81.0).powf(0.25);
        assert!((lo.values["T_eq"].value - exp_lo).abs() < 1e-6);
        assert!((hi.values["T_eq"].value - exp_hi).abs() < 1e-6);
        assert!(lo.values["T_eq"].value < nom.values["T_eq"].value);
        assert!(nom.values["T_eq"].value < hi.values["T_eq"].value);

        // Correlated residual check vanishes on every draw
        for d in 0..16 {
            let s = solve_lines_draw(&lines, &BTreeMap::new(), d, 16, 77);
            assert!(s.errors.is_empty(), "draw {d}: {:?}", s.errors);
            assert!(
                s.values["check"].value.abs() < 1e-5,
                "draw {d} residual = {}",
                s.values["check"].value
            );
        }
    }

    #[test]
    fn state_and_prev_dimensional_validation() {
        let ok = solve_lines(
            &rows(&["E = state(10 J, 2 W)", "x_prev = prev(x, 5 m)"]),
            &BTreeMap::new(),
        );
        assert!(ok.errors.is_empty(), "{:?}", ok.errors);
        assert_eq!(display(ok.values["E"], None), "10 J");
        assert_eq!(display(ok.values["x_prev"], None), "5 m");

        // Self-referential state() rate validates cleanly at t=0 without false cycle
        let self_ref = solve_lines(
            &rows(&[
                "Q_in = 50 W",
                "T_amb = 300 K",
                "R_th = 2 K/W",
                "C_th = 100 J/K",
                "T = state(300 K, (Q_in - (T - T_amb)/R_th) / C_th)",
            ]),
            &BTreeMap::new(),
        );
        assert!(self_ref.errors.is_empty(), "{:?}", self_ref.errors);
        assert!((self_ref.values["T"].value - 300.0).abs() < 1e-12);

        // Dimensional mismatch fails loudly
        let bad = solve_lines(&rows(&["m = state(10 kg, 2 W)"]), &BTreeMap::new());
        assert!(!bad.errors.is_empty(), "expected dimensional mismatch error");

        // prev(sym, init) must not report `sym` as a same-step dependency
        let stmt = parse_statement("x = prev(x, 10 J)").unwrap();
        let refs = references(&stmt.expression);
        assert!(refs.is_empty(), "prev arg 0 should not be a same-step ref: {refs:?}");
    }
}
