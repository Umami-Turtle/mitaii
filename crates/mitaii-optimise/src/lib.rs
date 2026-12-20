//! SRS-02: the FSRS optimiser as a WebAssembly module of its own.
//!
//! Fitting adds about 400 KB to the engine, for something run about once a
//! month; kept apart, it is only loaded by the page that fits, in a worker.

use mitaii_core::srs::optimise::{self, History};
use wasm_bindgen::prelude::*;

/// FSRS parameters fitted to the learner's own reviews. `histories` is a JSON
/// array of `{ reviews: [{ at, rating }] }`, one per card, each from its first
/// answer; `current` the parameters in use (empty for the defaults). The
/// answer is `Fitted` as JSON (see `mitaii_core::srs::optimise`).
#[wasm_bindgen(js_name = optimiseParameters)]
pub fn optimise_parameters(histories: &str, current: &[f32]) -> Result<String, JsError> {
    let histories: Vec<History> = serde_json::from_str(histories).map_err(|e| JsError::new(&e.to_string()))?;
    let fitted = optimise::optimise(&histories, current).map_err(|e| JsError::new(&e.to_string()))?;
    serde_json::to_string(&fitted).map_err(|e| JsError::new(&e.to_string()))
}

/// Reviews needed before the fit is offered.
#[wasm_bindgen(js_name = minReviews)]
pub fn min_reviews() -> u32 {
    optimise::MIN_REVIEWS as u32
}
