//! Manifold v2 engineering math kernel: expression AST, parser, evaluator, and gates.

pub mod ast;
pub mod builtins;
pub mod eval;
pub mod interval;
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

        // Kelvin and °C/°F temperatures can be compared directly (both stored in Kelvin).
        let k_vs_c_pass = solve_lines(&rows(&["T := 300 K", "T <= 100 °C"]), &BTreeMap::new());
        assert!(k_vs_c_pass.errors.is_empty(), "{:?}", k_vs_c_pass.errors);
        assert!(k_vs_c_pass.constraints["1"].pass);

        let k_vs_c_fail = solve_lines(&rows(&["T := 400 K", "T <= 100 °C"]), &BTreeMap::new());
        assert!(k_vs_c_fail.errors.is_empty(), "{:?}", k_vs_c_fail.errors);
        assert!(!k_vs_c_fail.constraints["1"].pass);

        let c_vs_k_pass = solve_lines(&rows(&["T := 25 °C", "T < 300 K"]), &BTreeMap::new());
        assert!(c_vs_k_pass.errors.is_empty(), "{:?}", c_vs_k_pass.errors);
        assert!(c_vs_k_pass.constraints["1"].pass);

        let c_vs_k_fail = solve_lines(&rows(&["T := 25 °C", "T < 30 K"]), &BTreeMap::new());
        assert!(c_vs_k_fail.errors.is_empty(), "{:?}", c_vs_k_fail.errors);
        assert!(!c_vs_k_fail.constraints["1"].pass);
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
            &["x := (2 m)^99"][..],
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

    #[test]
    fn compound_unit_parsing_and_variable_disambiguation() {
        let lines = rows(&[
            "kt = 0.115 Nm/A",
            "v = 60 km/h",
            "slew = 10 V/us",
            "kv = 100 rpm/V",
            "sens = 50 mV/A",
            "tau = 20 lbf*in",
            "cap = 500 mA*h",
            "r_th = 1.5 K/mW",
            "e_dens = 250 Wh/g",
            "h_c = 100 W/(cm^2*h)",
            "rate = 120 m/min",
            // Variables on RHS of `/` or `*` MUST stay variables, NOT units!
            "P = 100 W",
            "A = 2 m^2",
            "flux = P / A",
            "A2 = 2 * A",
            "h = 60 W/(m^2*K)",
            "inv_h = 1 / h",
            "dT = P / (h * A)",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert!((solved.values["kt"].value - 0.115).abs() < 1e-12);
        assert_eq!(
            solved.values["kt"].dimension,
            Dimension::ENERGY.div_dim(Dimension::CURRENT)
        );
        assert!((solved.values["v"].value - 60_000.0 / 3600.0).abs() < 1e-12);
        assert_eq!(solved.values["v"].dimension, Dimension::VELOCITY);
        assert!((solved.values["slew"].value - 10e6).abs() < 1e-6);
        assert_eq!(
            solved.values["slew"].dimension,
            Dimension::VOLTAGE.div_dim(Dimension::TIME)
        );
        assert!((solved.values["kv"].value - 100.0 * std::f64::consts::PI / 30.0).abs() < 1e-12);
        assert!((solved.values["sens"].value - 0.05).abs() < 1e-12);
        assert_eq!(solved.values["sens"].dimension, Dimension::RESISTANCE);
        let expected_tau = 20.0 * 0.45359237 * 9.80665 * 0.0254;
        assert!((solved.values["tau"].value - expected_tau).abs() < 1e-10);
        assert_eq!(solved.values["tau"].dimension, Dimension::ENERGY);
        assert!((solved.values["cap"].value - 1800.0).abs() < 1e-12);
        assert_eq!(solved.values["cap"].dimension, Dimension::CHARGE);
        assert!((solved.values["r_th"].value - 1500.0).abs() < 1e-12);
        assert_eq!(
            solved.values["r_th"].dimension,
            Dimension::TEMPERATURE.div_dim(Dimension::POWER)
        );
        assert!((solved.values["e_dens"].value - 250.0 * 3600.0 / 1e-3).abs() < 1e-6);
        assert_eq!(
            solved.values["e_dens"].dimension,
            Dimension::ENERGY.div_dim(Dimension::MASS)
        );
        assert!((solved.values["h_c"].value - 100.0 / (1e-4 * 3600.0)).abs() < 1e-9);
        assert!((solved.values["rate"].value - 2.0).abs() < 1e-12);

        // Variable disambiguation checks
        assert!((solved.values["flux"].value - 50.0).abs() < 1e-12);
        assert_eq!(
            solved.values["flux"].dimension,
            Dimension::POWER.div_dim(Dimension::from_4(0.0, 2.0, 0.0, 0.0))
        );
        assert!((solved.values["A2"].value - 4.0).abs() < 1e-12);
        assert_eq!(
            solved.values["A2"].dimension,
            Dimension::from_4(0.0, 2.0, 0.0, 0.0)
        );
        assert!((solved.values["inv_h"].value - 1.0 / 60.0).abs() < 1e-12);
        assert!((solved.values["dT"].value - 100.0 / (60.0 * 2.0)).abs() < 1e-12);
        assert_eq!(solved.values["dT"].dimension, Dimension::TEMPERATURE);

        // Quantity literal classification & references
        for lit in [
            "0.115 Nm/A",
            "60 km/h",
            "10 V/us",
            "100 rpm/V",
            "50 mV/A",
            "20 lbf*in",
            "500 mA*h",
            "1.5 K/mW",
            "250 Wh/g",
        ] {
            let stmt = parse_statement(&format!("x = {lit}")).unwrap();
            assert!(is_quantity_literal(&stmt.expression), "expected literal: {lit}");
            assert!(
                references(&stmt.expression).is_empty(),
                "expected no variable refs in {lit}: {:?}",
                references(&stmt.expression)
            );
        }
        let pa = parse_statement("flux = P / A").unwrap();
        assert!(!is_quantity_literal(&pa.expression));
        assert_eq!(references(&pa.expression), vec!["A".to_string(), "P".to_string()]);
    }

    #[test]
    fn unicode_units_superscripts_percentages_and_greek_identifiers() {
        let lines = rows(&[
            "R1 = 180 mΩ",
            "R2 = 180 mΩ",
            "C1 = 10 µF",
            "C2 = 10 μF",
            "λ1 = 1.55 µm",
            "λ2 = 1.55 μm",
            "a = 4 × 10⁻² m",
            "b = 40 × 10⁻³ m",
            "tiny = 1 × 10⁻²¹",
            "zero_exp = 1.23 × 10⁰",
            "sigma = 5.670374 × 10⁻⁸ W/(m²·K⁴)",
            "pow_guard = 2^3 × 10^2",
            "sci_guard = 1e-2 × 10^3",
            "big_pow = 2^99",
            "η = 94%",
            "P_out = 100 W * 85%",
            "loss = (1 - 94%) * 100 W",
            "sq_pct = 50%^2",
            "paren_pct = (50 + 35)%",
            "η <= 95%",
            "ΔT = 40 K",
            "σ = 250 MPa",
            "ρ = 2700 kg/m³",
            "ω = 100 rad/s",
            "τ = 10 Nm",
            "ε = 0.85",
            "φ = 30 deg",
            "θ = 45 deg",
            "P_mech = τ * ω * η",
            "fn η_carnot(T_c, T_h) = 1 - T_c / T_h",
            "η_c = η_carnot(300 K, 600 K)",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert!((solved.values["R1"].value - 0.18).abs() < 1e-12);
        assert_eq!(solved.values["R1"].dimension, Dimension::RESISTANCE);
        assert!((solved.values["R2"].value - 0.18).abs() < 1e-12);
        assert!((solved.values["C1"].value - 10e-6).abs() < 1e-15);
        assert!((solved.values["C2"].value - 10e-6).abs() < 1e-15);
        assert!((solved.values["λ1"].value - 1.55e-6).abs() < 1e-15);
        assert!((solved.values["λ2"].value - 1.55e-6).abs() < 1e-15);
        assert!((solved.values["a"].value - 0.04).abs() < 1e-12);
        assert!((solved.values["b"].value - 0.04).abs() < 1e-12);
        assert!((solved.values["tiny"].value - 1e-21).abs() < 1e-35);
        assert!((solved.values["zero_exp"].value - 1.23).abs() < 1e-12);
        assert!((solved.values["sigma"].value - 5.670374e-8).abs() < 1e-18);
        assert!((solved.values["pow_guard"].value - 800.0).abs() < 1e-12);
        assert!((solved.values["sci_guard"].value - 10.0).abs() < 1e-12);
        assert!((solved.values["big_pow"].value - 2.0_f64.powi(99)).abs() < 1e18);
        assert!((solved.values["η"].value - 0.94).abs() < 1e-12);
        assert!((solved.values["P_out"].value - 85.0).abs() < 1e-12);
        assert!((solved.values["loss"].value - 6.0).abs() < 1e-12);
        assert!((solved.values["sq_pct"].value - 0.25).abs() < 1e-12);
        assert!((solved.values["paren_pct"].value - 0.85).abs() < 1e-12);
        assert!(solved.constraints["19"].pass);
        assert!((solved.values["P_mech"].value - 940.0).abs() < 1e-10);
        assert!((solved.values["η_c"].value - 0.5).abs() < 1e-12);

        // Percentage literal combined with ± percentage uncertainty
        let unc = rows(&["eta = 90% ± 5%", "R_ds = 25 mOhm ± 10%"]);
        let nom = solve_lines_draw(&unc, &BTreeMap::new(), 0, 10, 11);
        let lo = solve_lines_draw(&unc, &BTreeMap::new(), 1, 10, 11);
        let hi = solve_lines_draw(&unc, &BTreeMap::new(), 2, 10, 11);
        assert!(nom.errors.is_empty(), "{:?}", nom.errors);
        assert!(lo.errors.is_empty(), "{:?}", lo.errors);
        assert!(hi.errors.is_empty(), "{:?}", hi.errors);
        assert!((nom.values["eta"].value - 0.90).abs() < 1e-12);
        assert!((lo.values["eta"].value - 0.855).abs() < 1e-12);
        assert!((hi.values["eta"].value - 0.945).abs() < 1e-12);
        assert!((lo.values["R_ds"].value - 0.0225).abs() < 1e-12);
        assert!((hi.values["R_ds"].value - 0.0275).abs() < 1e-12);

        // Formatted scientific strings round-trip cleanly
        for q in [
            Quantity::scalar(1e-21),
            Quantity::new(0.04, Dimension::LENGTH),
            Quantity::new(4700.0, Dimension::RESISTANCE),
            Quantity::new(1.55e-6, Dimension::LENGTH),
        ] {
            let formatted = display(q, Some(manifold_units::NumberFormat::scientific(4)));
            let rt = solve_lines(&rows(&[&format!("v = {formatted}")]), &BTreeMap::new());
            assert!(rt.errors.is_empty(), "roundtrip failed for `{formatted}`: {:?}", rt.errors);
            let rel_err = (rt.values["v"].value - q.value).abs() / q.value.abs();
            assert!(rel_err < 1e-3, "roundtrip mismatch for `{formatted}`: got {}", rt.values["v"].value);
            assert_eq!(rt.values["v"].dimension, q.dimension);
        }
    }

    #[test]
    fn single_letter_physics_variables_coexist_with_trailing_units() {
        let lines = rows(&[
            "m = 5 kg",
            "N = 4",
            "J = 0.02 kg*m^2",
            "K = 10",
            "W = 50 mm",
            "s = 10 m",
            // Trailing units on the SAME card still parse as units
            "L = 5 m",
            "P = 10 W",
            "t = 2 s",
            "k = 100 N/m",
            "E_kin = 0.5 * m * (s / t)^2",
            "E_rot = 0.5 * J * (10 rad/s)^2",
            "area = W * L",
            "scaled = K * N",
            "P_each = P / N",
            "omega_n = sqrt(k / m)",
            "fn ke(m, v) = 0.5 * m * v^2",
            "E_fn = ke(m, 4 m/s)",
            "m_sol = solve(m * 10 m/s^2 - 50 N, m, 1 kg)",
            "m <= 10 kg",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert!((solved.values["m"].value - 5.0).abs() < 1e-12);
        assert_eq!(solved.values["m"].dimension, Dimension::MASS);
        assert!((solved.values["L"].value - 5.0).abs() < 1e-12);
        assert_eq!(solved.values["L"].dimension, Dimension::LENGTH);
        assert!((solved.values["P"].value - 10.0).abs() < 1e-12);
        assert_eq!(solved.values["P"].dimension, Dimension::POWER);
        assert!((solved.values["t"].value - 2.0).abs() < 1e-12);
        assert_eq!(solved.values["t"].dimension, Dimension::TIME);
        assert!((solved.values["E_kin"].value - 62.5).abs() < 1e-12);
        assert_eq!(solved.values["E_kin"].dimension, Dimension::ENERGY);
        assert!((solved.values["E_rot"].value - 1.0).abs() < 1e-12);
        assert!((solved.values["area"].value - 0.25).abs() < 1e-12);
        assert!((solved.values["scaled"].value - 40.0).abs() < 1e-12);
        assert!((solved.values["P_each"].value - 2.5).abs() < 1e-12);
        assert!((solved.values["omega_n"].value - (20.0_f64).sqrt()).abs() < 1e-12);
        assert!((solved.values["E_fn"].value - 40.0).abs() < 1e-12);
        assert!((solved.values["m_sol"].value - 5.0).abs() < 1e-11);
        assert!(solved.constraints["19"].pass);

        // Multi-letter core units remain reserved on LHS
        for reserved in ["kg = 5", "mm = 10", "kW = 2", "degC = 25"] {
            assert!(parse_statement(reserved).is_err(), "expected error for {reserved}");
        }

        // Backward compat: `0.05 / K` still works when `K` is not defined as a variable
        let compat = solve_lines(
            &rows(&["T_j = 45 °C", "P_in = 1000 W / (1 + 0.05 / K * (T_j - 25 °C))"]),
            &BTreeMap::new(),
        );
        assert!(compat.errors.is_empty(), "{:?}", compat.errors);
        assert!((compat.values["P_in"].value - 500.0).abs() < 1e-12);
    }

    #[test]
    fn short_circuit_conditionals_logic_and_conversion_builtins() {
        let lines = rows(&[
            "x = 0",
            "d = -4",
            "inv_safe = if_gt(x, 0, 1/x, 0)",
            "sqrt_safe = if_ge(d, 0, sqrt(d), 0)",
            "lt_safe = if_lt(2, 1, 1/0, 42 W)",
            "le_safe = if_le(x, 0, 7 m, 1/x)",
            "sel_false = select(0, 1/0, 99 V)",
            "sel_true = select(1, 99 V, sqrt(-1))",
            "a1 = and(1, 1)",
            "a2 = and(1, 0)",
            "a3 = and(0, 1/0)",
            "a4 = and(-2, 3)",
            "o1 = or(0, 0)",
            "o2 = or(0, -5)",
            "o3 = or(1, 1/0)",
            "n1 = not(0)",
            "n2 = not(5)",
            "n3 = not(-0.5)",
            "Tk = abs_K(25 °C)",
            "Tk4 = abs_K(25 °C)^4",
            "Tk_from_F = abs_K(77 °F)",
            "Tk_from_K = abs_K(300 K)",
            "tc1 = to_C(300 K)",
            "tc2 = to_C(25 °C)",
            "tc3 = to_C(32 °F)",
            "tf1 = to_F(25 °C)",
            "tf2 = to_F(100 °C)",
            "tf3 = to_F(273.15 K)",
            "u20 = undb20(20)",
            "u20_rt = undb20(db20(3.5))",
            "u10 = undb10(10)",
            "u10_rt = undb10(db10(5))",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert_eq!(solved.values["inv_safe"].value, 0.0);
        assert_eq!(solved.values["sqrt_safe"].value, 0.0);
        assert_eq!(solved.values["lt_safe"].value, 42.0);
        assert_eq!(solved.values["le_safe"].value, 7.0);
        assert_eq!(solved.values["sel_false"].value, 99.0);
        assert_eq!(solved.values["sel_true"].value, 99.0);
        assert_eq!(solved.values["a1"].value, 1.0);
        assert_eq!(solved.values["a2"].value, 0.0);
        assert_eq!(solved.values["a3"].value, 0.0);
        assert_eq!(solved.values["a4"].value, 1.0);
        assert_eq!(solved.values["o1"].value, 0.0);
        assert_eq!(solved.values["o2"].value, 1.0);
        assert_eq!(solved.values["o3"].value, 1.0);
        assert_eq!(solved.values["n1"].value, 1.0);
        assert_eq!(solved.values["n2"].value, 0.0);
        assert_eq!(solved.values["n3"].value, 0.0);

        assert!((solved.values["Tk"].value - 298.15).abs() < 1e-12);
        assert!(!solved.values["Tk"].absolute);
        assert!((solved.values["Tk4"].value - 298.15_f64.powi(4)).abs() < 1e-3);
        assert!((solved.values["Tk_from_F"].value - 298.15).abs() < 1e-12);
        assert!((solved.values["Tk_from_K"].value - 300.0).abs() < 1e-12);
        assert!((solved.values["tc1"].value - 26.85).abs() < 1e-12);
        assert!((solved.values["tc2"].value - 25.0).abs() < 1e-12);
        assert!(solved.values["tc3"].value.abs() < 1e-12);
        assert!((solved.values["tf1"].value - 77.0).abs() < 1e-12);
        assert!((solved.values["tf2"].value - 212.0).abs() < 1e-12);
        assert!((solved.values["tf3"].value - 32.0).abs() < 1e-12);
        assert!((solved.values["u20"].value - 10.0).abs() < 1e-12);
        assert!((solved.values["u20_rt"].value - 3.5).abs() < 1e-12);
        assert!((solved.values["u10"].value - 10.0).abs() < 1e-12);
        assert!((solved.values["u10_rt"].value - 5.0).abs() < 1e-12);

        // Also verify short-circuiting through evaluate_expr and evaluate_expr_draw
        let stmt = parse_statement("y = if_gt(x, 0, 1/x, 0)").unwrap();
        let q = evaluate_expr(
            &stmt.expression,
            &mut |_| Ok(Quantity::scalar(0.0)),
            &mut |_, _| Ok(None),
        )
        .unwrap();
        assert_eq!(q.value, 0.0);
        let qd = evaluate_expr_draw(
            &stmt.expression,
            1,
            10,
            42,
            &mut |_| Ok(Quantity::scalar(0.0)),
            &mut |_, _| Ok(None),
        )
        .unwrap();
        assert_eq!(qd.value, 0.0);
    }

    #[test]
    fn affine_temperature_builtins_uncertainties_and_comparisons() {
        let lines = rows(&[
            "T_j = 75 degC",
            "T_hi = clamp(150 degC, -40 degC, 125 degC)",
            "T_lo = clamp(-60 degC, -40 degC, 125 degC)",
            "T_min = min(25 degC, -10 degC, 80 degC)",
            "T_max = max(25 degC, -10 degC, 80 degC)",
            "R_on = interp(T_j, 25 degC, 20 mOhm, 125 degC, 36 mOhm)",
            "R_on_K = interp(348.15 K, 25 degC, 20 mOhm, 125 degC, 36 mOhm)",
            "T_curve = interp(50 W, 0 W, 25 degC, 100 W, 125 degC)",
            "T_solved = solve(interp(T, 25 degC, 20 mOhm, 125 degC, 36 mOhm) - 28 mOhm, T, 50 degC)",
            "T_lin = solve(T - 100 degC, T, 25 degC)",
            "T_k = 300 K",
            "T_k <= 100 degC",
            "T_k <= 86 degF",
            "cmp_flag = if_le(300 K, 100 degC, 1, 0)",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert_eq!(display(solved.values["T_hi"], None), "125 °C");
        assert!(solved.values["T_hi"].absolute);
        assert_eq!(display(solved.values["T_lo"], None), "-40 °C");
        assert_eq!(display(solved.values["T_min"], None), "-10 °C");
        assert_eq!(display(solved.values["T_max"], None), "80 °C");
        assert!((solved.values["R_on"].value - 0.028).abs() < 1e-12);
        assert!((solved.values["R_on_K"].value - 0.028).abs() < 1e-12);
        assert_eq!(display(solved.values["T_curve"], None), "75 °C");
        assert!(solved.values["T_curve"].absolute);
        assert!((solved.values["T_solved"].value - 348.15).abs() < 1e-8);
        assert!(solved.values["T_solved"].absolute);
        assert!((solved.values["T_lin"].value - 373.15).abs() < 1e-8);
        assert!(solved.values["T_lin"].absolute);
        assert!(solved.constraints["11"].pass);
        assert!(solved.constraints["12"].pass);
        assert_eq!(solved.values["cmp_flag"].value, 1.0);

        // Affine ± temperature spread (`25 ± 5 degC`, `25 degC ± 5 degC`, `77 ± 9 degF`, `-25 ± 5 degC`)
        // plus compound unit spread lifting (`10 ± 2 km/h`)
        let unc = rows(&[
            "T1 = 25 ± 5 degC",
            "T2 = 25 degC ± 5 degC",
            "T3 = 25 degC ± 5 K",
            "T4 = 77 ± 9 degF",
            "T5 = -25 ± 5 degC",
            "Tk = 300 K ± 10%",
            "v = 10 ± 2 km/h",
        ]);
        let nom = solve_lines_draw(&unc, &BTreeMap::new(), 0, 10, 7);
        let lo = solve_lines_draw(&unc, &BTreeMap::new(), 1, 10, 7);
        let hi = solve_lines_draw(&unc, &BTreeMap::new(), 2, 10, 7);
        assert!(nom.errors.is_empty(), "{:?}", nom.errors);
        assert!(lo.errors.is_empty(), "{:?}", lo.errors);
        assert!(hi.errors.is_empty(), "{:?}", hi.errors);

        for key in ["T1", "T2", "T3", "T4"] {
            assert!(nom.values[key].absolute, "{key} should be absolute");
            assert!((nom.values[key].value - 298.15).abs() < 1e-12, "{key} nom");
            assert!((lo.values[key].value - 293.15).abs() < 1e-12, "{key} lo");
            assert!((hi.values[key].value - 303.15).abs() < 1e-12, "{key} hi");
        }
        assert!((nom.values["T5"].value - 248.15).abs() < 1e-12);
        assert!((lo.values["T5"].value - 243.15).abs() < 1e-12);
        assert!((hi.values["T5"].value - 253.15).abs() < 1e-12);
        assert!((lo.values["Tk"].value - 270.0).abs() < 1e-12);
        assert!((hi.values["Tk"].value - 330.0).abs() < 1e-12);
        assert!((nom.values["v"].value - 10_000.0 / 3600.0).abs() < 1e-12);
        assert!((lo.values["v"].value - 8_000.0 / 3600.0).abs() < 1e-12);
        assert!((hi.values["v"].value - 12_000.0 / 3600.0).abs() < 1e-12);

        // Percentage tolerance on affine °C/°F is rejected cleanly in both nominal and draw modes
        let bad_pct_nom = solve_lines(&rows(&["T = 25 degC ± 10%"]), &BTreeMap::new());
        assert!(!bad_pct_nom.errors.is_empty());
        let bad_pct_draw = solve_lines_draw(&rows(&["T = 25 degC ± 10%"]), &BTreeMap::new(), 1, 10, 7);
        assert!(!bad_pct_draw.errors.is_empty());
    }

    #[test]
    fn scale_relative_solve_and_optional_bounds() {
        let lines = rows(&[
            "I_sol = solve(I - 5 pA, I, 1 pA)",
            "C_sol = solve(C - 22 pF, C, 10 pF)",
            "C_rf = solve(1 / (2 * pi * 1 GHz * C) - 50 ohm, C, 1 pF, 0.01 pF, 100 pF)",
            "L_nm = solve(L^2 - (500 nm)^2, L, 100 nm)",
            "tiny = solve(x - 3e-15, x, 1e-15)",
            "x_ln = solve(ln(x) - 2, x, 0.5, 0, 100)",
            "x_ln_small = solve(ln(x) + 10, x, 1, 0, 100)",
            "x_sqrt = solve(sqrt(x) - 3, x, 0.5, 0, 100)",
            "x_lo_only = solve(ln(x) - 3, x, 1, 1e-12)",
            "x_quintic = solve(x^5 - 2, x, 0)",
            "I_s = 1 pA",
            "V_t = 25.85 mV",
            "I_target = 10 mA",
            "V_d = solve(I_s * (exp(V / V_t) - 1) - I_target, V, 0.6 V, 0 V, 1.2 V)",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        assert!(((solved.values["I_sol"].value - 5e-12) / 5e-12).abs() < 1e-10);
        assert!(((solved.values["C_sol"].value - 22e-12) / 22e-12).abs() < 1e-10);
        let expected_c_rf = 1.0 / (2.0 * std::f64::consts::PI * 1e9 * 50.0);
        assert!(((solved.values["C_rf"].value - expected_c_rf) / expected_c_rf).abs() < 1e-9);
        assert!(((solved.values["L_nm"].value - 500e-9) / 500e-9).abs() < 1e-10);
        assert!(((solved.values["tiny"].value - 3e-15) / 3e-15).abs() < 1e-10);
        assert!((solved.values["x_ln"].value - 2.0_f64.exp()).abs() < 1e-9);
        assert!(((solved.values["x_ln_small"].value - (-10.0_f64).exp()) / (-10.0_f64).exp()).abs() < 1e-8);
        assert!((solved.values["x_sqrt"].value - 9.0).abs() < 1e-9);
        assert!((solved.values["x_lo_only"].value - 3.0_f64.exp()).abs() < 1e-9);
        assert!((solved.values["x_quintic"].value - 2.0_f64.powf(0.2)).abs() < 1e-9);
        let expected_vd = 0.02585 * (1.0_f64 + 1e10).ln();
        assert!((solved.values["V_d"].value - expected_vd).abs() < 1e-9);
        assert_eq!(solved.values["V_d"].dimension, Dimension::VOLTAGE);

        // Non-converging / impossible roots MUST error rather than silently returning x0
        for bad in [
            "x = solve(v^2 + 1, v, 0)",
            "x = solve(v^2 + 1e-12, v, 0)",
            "x = solve(1e-12, v, 1)",
            "x = solve(1 / (v - 1), v, 0.5)",
            "x = solve(v - 5 m, v, 1 m, 0 s, 10 m)",
            "x = solve(v - 5, v, 1, 10, 5)",
        ] {
            let res = solve_lines(&rows(&[bad]), &BTreeMap::new());
            assert!(!res.errors.is_empty(), "Expected error for `{bad}`");
        }
    }

    #[test]
    fn cycle_diagnostics_report_full_chain() {
        let cyc3 = solve_lines(
            &rows(&["a = b + 1", "b = c + 1", "c = a + 1"]),
            &BTreeMap::new(),
        );
        assert_eq!(
            cyc3.errors.get("0").map(String::as_str),
            Some("Circular dependency: a -> b -> c -> a")
        );

        let cyc_prefix = solve_lines(
            &rows(&["x = a + 1", "a = b + 1", "b = a + 1"]),
            &BTreeMap::new(),
        );
        assert_eq!(
            cyc_prefix.errors.get("0").map(String::as_str),
            Some("Circular dependency: a -> b -> a")
        );

        let self_cyc = solve_lines(&rows(&["a = a + 1"]), &BTreeMap::new());
        assert_eq!(
            self_cyc.errors.get("0").map(String::as_str),
            Some("Circular dependency: a -> a")
        );

        let fn_cyc = solve_lines(
            &rows(&["fn f(x) = g(x)", "fn g(x) = f(x)"]),
            &BTreeMap::new(),
        );
        assert_eq!(
            fn_cyc.errors.get("0").map(String::as_str),
            Some("Circular function definition: f -> g -> f")
        );
    }

    #[test]
    fn inline_display_unit_syntax_and_inches_disambiguation() {
        use manifold_units::display_in_unit;

        let lines = rows(&[
            "L1 = 10 in",
            "A1 = 10 in^2",
            "tau1 = 20 lbf*in",
            "L2 = 50 mm in in",
            "L3 = 10 in in mm",
            "P = 10 Nm * 3000 rpm in hp",
            "T = 25 degC in degF",
            "v = 60 km/h in m/s # speed",
            "k = 20 lbf/in in N/mm",
            "sum_in = 10 in + 5 in",
        ]);
        let solved = solve_lines(&lines, &BTreeMap::new());
        assert!(solved.errors.is_empty(), "{:?}", solved.errors);

        // `in` as inches (no display_unit clause)
        assert!(!solved.display_units.contains_key("L1"));
        assert!((solved.values["L1"].value - 0.254).abs() < 1e-12);
        assert!(!solved.display_units.contains_key("A1"));
        assert!((solved.values["A1"].value - 10.0 * 0.0254 * 0.0254).abs() < 1e-12);
        assert!(!solved.display_units.contains_key("tau1"));
        assert!(!solved.display_units.contains_key("sum_in"));
        assert!((solved.values["sum_in"].value - 15.0 * 0.0254).abs() < 1e-12);

        // `in <unit>` display clauses
        assert_eq!(solved.display_units.get("L2").map(String::as_str), Some("in"));
        assert_eq!(
            display_in_unit(solved.values["L2"], "in", None).unwrap(),
            "1.969 in"
        );
        assert_eq!(solved.display_units.get("L3").map(String::as_str), Some("mm"));
        assert_eq!(
            display_in_unit(solved.values["L3"], "mm", None).unwrap(),
            "254 mm"
        );
        assert_eq!(solved.display_units.get("P").map(String::as_str), Some("hp"));
        let expected_hp = (10.0 * 3000.0 * std::f64::consts::PI / 30.0) / 745.6998715822702;
        assert!((solved.values["P"].to_unit("hp").unwrap() - expected_hp).abs() < 1e-9);
        assert_eq!(solved.display_units.get("T").map(String::as_str), Some("degF"));
        assert_eq!(
            display_in_unit(solved.values["T"], "degF", None).unwrap(),
            "77 °F"
        );
        assert_eq!(solved.display_units.get("v").map(String::as_str), Some("m/s"));
        assert_eq!(solved.display_units.get("k").map(String::as_str), Some("N/mm"));

        // Incompatible display unit produces a clear error
        let bad = solve_lines(&rows(&["P = 10 W in kg"]), &BTreeMap::new());
        assert_eq!(
            bad.errors.get("0").map(String::as_str),
            Some("Cannot display 'W' in 'kg' (incompatible dimensions).")
        );
        assert!(!bad.display_units.contains_key("P"));
    }
}
