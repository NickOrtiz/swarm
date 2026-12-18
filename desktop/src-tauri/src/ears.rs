// Mote's ears in the desktop app (docs/DESKTOP.md, "Ears"): the owner turns them on in the page or the
// menu, the page (World) asks for them only while Mote is out, and this runs the on-device recognizer
// helper (macOS: ears/main.swift, bundled as `mote-ears`) and passes what it heard to the page.
//
// Privacy: the helper recognizes on-device only and refuses otherwise; audio never reaches this process
// or the page, only text. Nothing is written anywhere. Privacy stop, quitting, the page's stop and the
// helper's own stdin closing each end it at once. Only one runs at a time.
//
// What reaches the page is rebuilt here from known fields (kind, text cut to 300 characters, a reason),
// as JSON data passed to window.__swarmEars; nothing from the helper is ever run as code.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::WebviewWindow;

/// Whether this platform has ears yet (Linux: a local recognizer is future work, docs/spikes/LINUX.md).
pub const AVAILABLE: bool = cfg!(target_os = "macos");

struct Running {
    child: Child,
    session: u32,
}

static RUNNING: Mutex<Option<Running>> = Mutex::new(None);

/// Stop listening now (privacy stop, quit, the page's stop). Safe to call when nothing runs.
pub fn stop() {
    let taken = RUNNING.lock().ok().and_then(|mut r| r.take());
    if let Some(mut r) = taken {
        let _ = r.child.kill();
        std::thread::spawn(move || {
            let _ = r.child.wait();
        });
    }
}

fn helper() -> Option<std::path::PathBuf> {
    // Development builds only: a stand-in helper, to check the plumbing without a microphone.
    if cfg!(debug_assertions) {
        if let Ok(p) = std::env::var("MOTE_EARS_HELPER") {
            return Some(p.into());
        }
    }
    let p = std::env::current_exe().ok()?.parent()?.join("mote-ears");
    p.exists().then_some(p)
}

fn send(window: &WebviewWindow, event: Value) {
    let _ = window.eval(&format!("window.__swarmEars && window.__swarmEars({event})"));
}

/// One line from the helper, as the page may see it (or None if it isn't one of the known kinds).
fn sanitize(session: u32, line: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(line).ok()?;
    let text = |k: &str| v.get(k).and_then(Value::as_str).map(|t| t.chars().take(300).collect::<String>());
    match v.get("kind")?.as_str()? {
        "capturing" => Some(json!({ "session": session, "kind": "capturing", "on": v.get("on")?.as_bool()? })),
        "interim" => Some(json!({ "session": session, "kind": "interim", "text": text("text")? })),
        "phrase" => Some(json!({ "session": session, "kind": "phrase", "text": text("text")? })),
        "end" => Some(json!({ "session": session, "kind": "end", "reason": text("reason")? })),
        _ => None,
    }
}

/// Start listening (one at a time: a new session replaces the old). Fails with a reason the page shows.
#[tauri::command]
pub fn ears_start(window: WebviewWindow, session: u32, interim: bool) -> Result<(), String> {
    if window.label() != "mote" {
        return Err("Not Mote's window.".into());
    }
    if !AVAILABLE {
        return Err("Ears need native speech recognition, which the desktop app has on macOS only for now.".into());
    }
    let Some(path) = helper() else {
        return Err("Mote's ears (mote-ears) are missing from the app.".into());
    };
    stop();
    let mut cmd = Command::new(path);
    if interim {
        cmd.arg("--interim");
    }
    let mut child = cmd
        .stdin(Stdio::piped()) // closing it (or this app going away) stops the helper
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Mote's ears could not start ({e})."))?;
    let stdout = child.stdout.take().expect("piped stdout");
    if let Ok(mut r) = RUNNING.lock() {
        *r = Some(Running { child, session });
    }
    std::thread::spawn(move || {
        let mut ended = false;
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let current = RUNNING.lock().ok().and_then(|r| r.as_ref().map(|r| r.session)) == Some(session);
            if !current {
                return; // stopped or replaced: say nothing more
            }
            if let Some(event) = sanitize(session, &line) {
                ended |= event["kind"] == "end";
                send(&window, event);
            }
        }
        // The helper is gone. If nobody stopped it, tell the page why listening ended.
        let current = RUNNING.lock().ok().map(|mut r| {
            let mine = r.as_ref().map(|r| r.session) == Some(session);
            if mine {
                r.take();
            }
            mine
        });
        if current == Some(true) && !ended {
            send(&window, json!({ "session": session, "kind": "end", "reason": "Listening stopped unexpectedly." }));
        }
    });
    Ok(())
}

/// Stop listening (the page's stop: ears turned off, Mote dismissed or asleep).
#[tauri::command]
pub fn ears_stop() {
    stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_kinds_and_fields_reach_the_page() {
        assert_eq!(sanitize(3, r#"{"kind":"phrase","text":"mote come here","extra":"x"}"#), Some(json!({"session":3,"kind":"phrase","text":"mote come here"})));
        assert_eq!(sanitize(3, r#"{"kind":"capturing","on":true}"#), Some(json!({"session":3,"kind":"capturing","on":true})));
        assert_eq!(sanitize(3, r#"{"kind":"run","code":"alert(1)"}"#), None);
        assert_eq!(sanitize(3, r#"{"kind":"phrase"}"#), None);
        assert_eq!(sanitize(3, "not json"), None);
        let long = format!(r#"{{"kind":"phrase","text":"{}"}}"#, "a".repeat(1000));
        assert_eq!(sanitize(3, &long).unwrap()["text"].as_str().unwrap().len(), 300);
        // Text that looks like code stays a JSON string.
        let v = sanitize(1, r#"{"kind":"phrase","text":"'); alert(1); ('"}"#).unwrap();
        assert_eq!(format!("{v}"), r#"{"kind":"phrase","session":1,"text":"'); alert(1); ('"}"#);
    }
}
