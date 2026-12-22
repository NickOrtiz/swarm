// Events from other programs (M10.1, docs/CHANNEL.md): for now, Claude Code's hooks. Off until the owner
// turns them on. An event can only make Mote show a sign; nothing here acts on one.

use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::channel;

static SERVER: Mutex<Option<channel::Server>> = Mutex::new(None);

const TYPES: [&str; 5] = ["started", "completed", "failed", "attention", "approval"];

/// Rebuilt from known fields only.
fn sanitize(e: &Value) -> Option<Value> {
    if e["source"] != "claude-code" {
        return None;
    }
    let kind = e["type"].as_str().filter(|t| TYPES.contains(t))?;
    let session = e["session"].as_str().filter(|s| (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))?;
    let project: String = e["project"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(40).collect();
    Some(json!({ "source": "claude-code", "type": kind, "session": session, "project": project }))
}

fn dir(app: &AppHandle) -> Option<PathBuf> {
    // With stand-in settings (the self-test), the channel moves with them.
    if std::env::var_os("MOTE_VAULT_CONFIG").is_some() {
        return super::vault::config_file(app, "x")?.parent().map(PathBuf::from);
    }
    channel::dir()
}

pub fn on() -> bool {
    SERVER.lock().map(|s| s.is_some()).unwrap_or(false)
}

/// Turn listening on or off, and remember it.
pub fn set(app: &AppHandle, want: bool) -> Result<(), String> {
    let mark = super::vault::config_file(app, "hear-claude-code").ok_or("no config folder")?;
    let mut server = SERVER.lock().map_err(|_| "busy")?;
    if !want {
        *server = None;
        let _ = std::fs::remove_file(mark);
        return Ok(());
    }
    if server.is_none() {
        let handle = app.clone();
        *server = Some(channel::serve(&dir(app).ok_or("nowhere to listen")?, move |m| {
            let event = sanitize(&m["event"]).ok_or("not something I listen to")?;
            // During privacy stop nothing is taken in, not even to show later.
            if handle.state::<super::Shell>().status.lock().map(|s| s.stopped).unwrap_or(true) {
                return Err("privacy stop is on".into());
            }
            if let Some(w) = handle.get_webview_window(super::MOTE) {
                let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.contextEvent({event})"));
            }
            Ok(())
        })?);
        std::fs::write(mark, "").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// As it was left last time.
pub fn restore(app: &AppHandle) {
    if super::vault::config_file(app, "hear-claude-code").is_some_and(|p| p.exists()) {
        if let Err(e) = set(app, true) {
            eprintln!("mote: not listening for Claude Code: {e}");
        }
    }
}

/// Quitting: close the socket, keep the setting.
pub fn close() {
    if let Ok(mut s) = SERVER.lock() {
        *s = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_sources_types_and_fields_only() {
        let ok = json!({ "source": "claude-code", "type": "completed", "session": "ab-1", "project": "SW\nARM", "message": "secret" });
        assert_eq!(sanitize(&ok), Some(json!({ "source": "claude-code", "type": "completed", "session": "ab-1", "project": "SWARM" })));
        for (k, v) in [("source", "other"), ("type", "run"), ("session", "a b"), ("session", "")] {
            let mut bad = ok.clone();
            bad[k] = json!(v);
            assert_eq!(sanitize(&bad), None, "{k}={v}");
        }
    }
}
