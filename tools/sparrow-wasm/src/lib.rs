//! Sparrow strip packing for D's roll layouts (TODO 424a). In: jagua-rs ExtSPInstance JSON. Out: ExtSPSolution JSON.
use jagua_rs::Instant;
use jagua_rs::io::import::Importer;
use jagua_rs::probs::spp::entities::SPSolution;
use jagua_rs::probs::spp::io::ext_repr::ExtSPInstance;
use jagua_rs::probs::spp::io::{export, import_instance};
use rand::SeedableRng;
use rand::rngs::Xoshiro256PlusPlus;
use sparrow::EPOCH;
use sparrow::config::DEFAULT_SPARROW_CONFIG;
use sparrow::consts::{DEFAULT_COMPRESS_TIME_RATIO, DEFAULT_EXPLORE_TIME_RATIO};
use sparrow::optimizer::optimize;
use sparrow::util::listener::{ReportType, SolutionListener};
use sparrow::util::terminator::BasicTerminator;
use std::time::Duration;
use wasm_bindgen::prelude::*;

/// Calls `on_progress` with the solution each time a feasible strip is shorter than the one before.
struct Progress<'a> {
    start: Instant,
    best: f32,
    on_progress: &'a js_sys::Function,
}

impl SolutionListener for Progress<'_> {
    fn report(&mut self, report: ReportType, solution: &SPSolution) {
        if matches!(report, ReportType::ExplFeas | ReportType::CmprFeas | ReportType::Final)
            && solution.strip_width() < self.best
        {
            self.best = solution.strip_width();
            if let Ok(json) = serde_json::to_string(&export(solution, self.start)) {
                let _ = self.on_progress.call1(&JsValue::NULL, &json.into());
            }
        }
    }
}

fn run(input_json: &str, time_limit_ms: u32, seed: u64, on_progress: &js_sys::Function) -> anyhow::Result<String> {
    let _ = *EPOCH; // start the export clock before the run, as the CLI does
    let start = Instant::now();
    let mut config = DEFAULT_SPARROW_CONFIG;
    // 0 = until the caller ends the worker. 85%: a single thread checks the deadline late (13% over, seen in the bench).
    let ms = if time_limit_ms == 0 { u32::MAX } else { time_limit_ms };
    let total = Duration::from_millis(ms as u64).mul_f32(0.85);
    // the same split as the sparrow CLI's -t
    config.expl_cfg.time_limit = total.mul_f32(DEFAULT_EXPLORE_TIME_RATIO);
    config.cmpr_cfg.time_limit = total.mul_f32(DEFAULT_COMPRESS_TIME_RATIO);

    let ext_instance: ExtSPInstance = serde_json::from_str(input_json)?;
    let importer = Importer::new(config.cde_config, config.poly_simpl_tolerance, config.narrow_concavity_cutoff_ratio);
    let instance = import_instance(&importer, &ext_instance)?;

    let solution = optimize(
        instance,
        Xoshiro256PlusPlus::seed_from_u64(seed),
        &mut Progress { start, best: f32::INFINITY, on_progress },
        &mut BasicTerminator::new(),
        &config.expl_cfg,
        &config.cmpr_cfg,
        None,
    )?;
    Ok(serde_json::to_string(&export(&solution, start))?)
}

/// Blocks its thread until done. Returns the best solution, or `{"error": "..."}`.
#[wasm_bindgen]
pub fn solve_cb(input_json: &str, time_limit_ms: u32, seed: u32, on_progress: &js_sys::Function) -> String {
    run(input_json, time_limit_ms, seed as u64, on_progress)
        .unwrap_or_else(|e| serde_json::json!({ "error": format!("{e:#}") }).to_string())
}
