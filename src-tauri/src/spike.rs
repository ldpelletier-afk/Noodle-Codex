//! TEMPORARY — Phase 0 compatibility spike for the built-in reader
//! (docs/plans/built-in-reader.md). Lets a self-running test page inside the
//! real app window report back to a file, widen the asset-protocol scope at
//! runtime, and sample web-view memory. Deleted in Phase 1.

use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|s| !s.is_empty())
}

/// True when the app was started as a spike run (the output path is set).
pub fn is_spike_run() -> bool {
    env("CODEX_SPIKE_OUT").is_some()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpikeConfig {
    out: String,
    big_pdf: Option<String>,
    outside_pdf: Option<String>,
    epub: Option<String>,
    platform: &'static str,
}

#[tauri::command]
pub fn spike_config() -> Option<SpikeConfig> {
    Some(SpikeConfig {
        out: env("CODEX_SPIKE_OUT")?,
        big_pdf: env("CODEX_SPIKE_BIG_PDF"),
        outside_pdf: env("CODEX_SPIKE_OUTSIDE_PDF"),
        epub: env("CODEX_SPIKE_EPUB"),
        platform: if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "macos" } else { "other" },
    })
}

/// Adds a directory (recursively) to the asset protocol's allowed scope — what
/// Codex would do for each tracked folder so files outside `$HOME` can load.
#[tauri::command]
pub fn spike_allow_dir(app: AppHandle, path: String) -> Result<(), String> {
    app.asset_protocol_scope()
        .allow_directory(PathBuf::from(path), true)
        .map_err(|e| e.to_string())
}

/// Total resident memory, in MB, of this app's web-view processes (plus the
/// app itself). On macOS the WebKit content processes aren't attributable to
/// one app, so this includes other apps' — compare before/after samples, don't
/// read the absolute value.
#[tauri::command]
pub fn spike_memory() -> f64 {
    #[cfg(windows)]
    let kb: f64 = {
        let out = std::process::Command::new("tasklist")
            .args(["/FO", "CSV", "/NH"])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        out.lines()
            .filter(|l| {
                let l = l.to_lowercase();
                l.contains("msedgewebview2") || l.starts_with("\"codex.exe\"")
            })
            .filter_map(|l| l.rsplit("\",\"").next())
            .filter_map(|mem| {
                mem.trim_end_matches('"')
                    .replace(|c: char| !c.is_ascii_digit(), "")
                    .parse::<f64>()
                    .ok()
            })
            .sum()
    };
    #[cfg(not(windows))]
    let kb: f64 = {
        let out = std::process::Command::new("ps")
            .args(["-axo", "rss=,comm="])
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        out.lines()
            .filter(|l| l.contains("WebContent") || l.contains("MacOS/codex") || l.contains("release/codex"))
            .filter_map(|l| l.split_whitespace().next()?.parse::<f64>().ok())
            .sum()
    };
    (kb / 1024.0 * 10.0).round() / 10.0
}

/// Overwrites `<out>.partial` with the results so far, so a run that hangs
/// still shows how far it got.
#[tauri::command]
pub fn spike_progress(json: String) -> Result<(), String> {
    let out = env("CODEX_SPIKE_OUT").ok_or("not a spike run")?;
    std::fs::write(format!("{out}.partial"), json).map_err(|e| e.to_string())
}

/// Writes the finished report and quits. Exits the process directly: on a
/// Windows runner the graceful `app.exit` left the app idle after the report.
#[tauri::command]
pub fn spike_report(json: String) -> Result<(), String> {
    let out = env("CODEX_SPIKE_OUT").ok_or("not a spike run")?;
    std::fs::write(&out, json).map_err(|e| e.to_string())?;
    std::process::exit(0)
}
