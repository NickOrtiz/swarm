// Window rectangles for perching (M9.2, docs/DESKTOP.md "Perching"). The page asks for them while
// perching is on and Mote is out; this runs the window helper (macOS: windows/main.swift, bundled as
// `mote-windows`) and passes each poll to the page with where the overlay sits. On Linux under
// Hyprland, src/hyprland.rs reads Hyprland's IPC instead (L3) and sends a `kind: "hyprland"` message.
//
// Privacy: the helper reads rectangles, layers and window numbers only: never titles or app names, so
// no Screen Recording prompt. Mote's own windows are left out by process id. What reaches the page is
// rebuilt here from numeric fields only, as JSON data passed to window.__swarmDesktop.environment;
// nothing from the helper is ever run as code. Nothing is stored. Privacy stop, dismiss, quitting and
// the page's stop each end the helper at once.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::WebviewWindow;

/// Whether this desktop can give window rectangles: macOS, or Linux under Hyprland.
pub fn available() -> bool {
    #[cfg(target_os = "linux")]
    {
        super::hyprland::available()
    }
    #[cfg(not(target_os = "linux"))]
    {
        cfg!(target_os = "macos")
    }
}

/// Linux: whether the Hyprland watch is on.
static WATCHING_IPC: AtomicBool = AtomicBool::new(false);

/// Polls a second: enough to follow a dragged window, cheap (about 1.4 ms a poll in the spike).
const HZ: &str = "4";

static RUNNING: Mutex<Option<(Child, u32)>> = Mutex::new(None);
static SESSION: Mutex<u32> = Mutex::new(0);

/// Stop watching now. Safe to call when nothing runs.
pub fn stop() {
    #[cfg(target_os = "linux")]
    {
        super::hyprland::stop();
    }
    WATCHING_IPC.store(false, Ordering::Relaxed);
    let taken = RUNNING.lock().ok().and_then(|mut r| r.take());
    if let Some((mut child, _)) = taken {
        let _ = child.kill();
        std::thread::spawn(move || {
            let _ = child.wait();
        });
    }
}

/// Whether the helper runs (for the self-test).
pub fn running() -> bool {
    WATCHING_IPC.load(Ordering::Relaxed) || RUNNING.lock().map(|r| r.is_some()).unwrap_or(false)
}

fn helper() -> Option<std::path::PathBuf> {
    let p = std::env::current_exe().ok()?.parent()?.join("mote-windows");
    p.exists().then_some(p)
}

fn rect(v: &Value) -> Option<Value> {
    let n = |k: &str| v.get(k).and_then(Value::as_f64).filter(|x| x.is_finite() && x.abs() < 1e6);
    Some(json!({ "x": n("x")?, "y": n("y")?, "w": n("w")?.max(0.0), "h": n("h")?.max(0.0) }))
}

/// One poll from the helper, rebuilt from numbers only, with the overlay's place (logical points).
fn sanitize(line: &str, overlay: &Value) -> Option<Value> {
    let v: Value = serde_json::from_str(line).ok()?;
    let displays: Vec<Value> = v.get("displays")?.as_array()?.iter().take(16).filter_map(rect).collect();
    let windows: Vec<Value> = v
        .get("windows")?
        .as_array()?
        .iter()
        .take(300)
        .filter_map(|w| {
            Some(json!({
                "id": w.get("id").and_then(Value::as_i64).unwrap_or(0),
                "layer": w.get("layer")?.as_i64()?,
                "rect": rect(w.get("rect")?)?,
            }))
        })
        .collect();
    Some(json!({ "overlay": overlay, "displays": displays, "windows": windows }))
}

fn overlay(window: &WebviewWindow) -> Option<Value> {
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(json!({
        "origin": { "x": pos.x as f64 / scale, "y": pos.y as f64 / scale },
        "size": { "w": size.width as f64 / scale, "h": size.height as f64 / scale },
        "workAreas": [{ "x": pos.x as f64 / scale, "y": pos.y as f64 / scale, "w": size.width as f64 / scale, "h": size.height as f64 / scale }],
    }))
}

/// Start (or stop) watching window rectangles for the page.
#[tauri::command]
pub fn environment_watch(window: WebviewWindow, on: bool) {
    stop();
    if !on || !available() {
        return;
    }
    #[cfg(target_os = "linux")]
    {
        let w = window.clone();
        let on = super::hyprland::watch(move |msg| {
            if std::env::var("MOTE_SELFTEST").is_ok() {
                let n = msg["clients"].as_array().map_or(0, Vec::len);
                println!("ENV hyprland clients={n}");
            }
            let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.environment({msg})"));
        });
        WATCHING_IPC.store(on, Ordering::Relaxed);
        if !on {
            eprintln!("mote: couldn't read Hyprland's events; perching has nothing to stand on");
        }
        return;
    }
    #[cfg_attr(target_os = "linux", allow(unreachable_code))]
    let Some(path) = helper() else {
        eprintln!("mote: no window helper next to the app; perching has nothing to stand on");
        return;
    };
    let Some(place) = overlay(&window) else { return };
    let child = Command::new(path)
        .args(["--hz", HZ, "--exclude-pid", &std::process::id().to_string()])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return };
    let Some(out) = child.stdout.take() else { return };
    let session = {
        let mut s = SESSION.lock().unwrap_or_else(|e| e.into_inner());
        *s += 1;
        *s
    };
    if let Ok(mut r) = RUNNING.lock() {
        *r = Some((child, session));
    }
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines() {
            let Ok(line) = line else { break };
            // A newer session (or a stop) means this reader is stale.
            let current = RUNNING.lock().ok().and_then(|r| r.as_ref().map(|(_, s)| *s));
            if current != Some(session) {
                break;
            }
            if let Some(msg) = sanitize(&line, &place) {
                if std::env::var("MOTE_SELFTEST").is_ok() {
                    let n = msg["windows"].as_array().map_or(0, Vec::len);
                    println!("ENV windows={n}");
                }
                let _ = window.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.environment({msg})"));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_numbers_only() {
        let line = r#"{"displays":[{"x":0,"y":0,"w":1440,"h":900}],"windows":[{"id":7,"layer":0,"rect":{"x":10,"y":20,"w":300,"h":200},"name":"secret"},{"layer":"x","rect":{}}]}"#;
        let msg = sanitize(line, &json!({"origin":{"x":0,"y":25}})).unwrap();
        assert_eq!(msg["windows"].as_array().unwrap().len(), 1);
        assert!(!msg.to_string().contains("secret"));
        assert!(sanitize("not json", &json!({})).is_none());
    }
}
