// Events from other programs (M10.1, docs/CHANNEL.md): for now, Claude Code's hooks. Off until the owner
// turns them on. An event can only make Mote show a sign; nothing here acts on one.
//
// The channel itself opens here too. On Linux it is open while the app runs, for Mote's own commands
// (control.rs), and events are still refused while they're off. On macOS it is open only while they're on.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::channel;

static SERVER: Mutex<Option<channel::Server>> = Mutex::new(None);
static ON: AtomicBool = AtomicBool::new(false);
const ALWAYS_OPEN: bool = cfg!(target_os = "linux");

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

/// Where the channel is. With stand-in settings (the self-test) it moves beside them.
pub fn dir(app: &AppHandle) -> Option<PathBuf> {
    match std::env::var_os("MOTE_VAULT_CONFIG") {
        Some(_) => super::vault::config_file(app, "channel"),
        None => channel::dir(),
    }
}

pub fn on() -> bool {
    ON.load(Ordering::Relaxed)
}

/// Open the channel, if it isn't yet.
fn open(app: &AppHandle) -> Result<(), String> {
    let mut server = SERVER.lock().map_err(|_| "busy")?;
    if server.is_some() {
        return Ok(());
    }
    let handle = app.clone();
    let event = move |m: &Value| {
        if !on() {
            return Err("Mote isn't listening for Claude Code".to_string());
        }
        let event = sanitize(&m["event"]).ok_or("not something I listen to")?;
        // During privacy stop nothing is taken in, not even to show later.
        if handle.state::<super::Shell>().status.lock().map(|s| s.stopped).unwrap_or(true) {
            return Err("privacy stop is on".into());
        }
        if let Some(w) = handle.get_webview_window(super::MOTE) {
            let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.contextEvent({event})"));
        }
        Ok(())
    };
    #[cfg(target_os = "linux")]
    let command = super::commands(app);
    #[cfg(not(target_os = "linux"))]
    let command = |_: &str, mut c: std::os::unix::net::UnixStream| std::io::Write::write_all(&mut c, b"error: commands are for Linux; use the menu or the shortcuts here\n");
    *server = Some(channel::serve(&dir(app).ok_or("nowhere to listen")?, event, command)?);
    Ok(())
}

/// Turn hearing Claude Code on or off, and remember it.
pub fn set(app: &AppHandle, want: bool) -> Result<(), String> {
    let mark = super::vault::config_file(app, "hear-claude-code").ok_or("no config folder")?;
    if want {
        open(app)?;
        // The config folder may not exist yet (nothing else saved so far, as on a fresh Linux install).
        if let Some(folder) = mark.parent() {
            std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        }
        std::fs::write(mark, "").map_err(|e| e.to_string())?;
        ON.store(true, Ordering::Relaxed);
    } else {
        ON.store(false, Ordering::Relaxed);
        let _ = std::fs::remove_file(mark);
        if !ALWAYS_OPEN {
            close();
        }
    }
    Ok(())
}

/// At the start: open the channel if it's needed, and hear Claude Code if that was left on.
pub fn restore(app: &AppHandle) {
    let was_on = super::vault::config_file(app, "hear-claude-code").is_some_and(|p| p.exists());
    if !was_on && !ALWAYS_OPEN {
        return;
    }
    match open(app) {
        Ok(()) => ON.store(was_on, Ordering::Relaxed),
        Err(e) => eprintln!("mote: the local channel didn't open ({e}); {} won't reach Mote", if ALWAYS_OPEN { "key bindings, Waybar and Claude Code" } else { "Claude Code" }),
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
