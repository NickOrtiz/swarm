// Hyprland's IPC, read-only (L3, docs/spikes/LINUX.md): window rectangles for perching, from the two
// sockets under $XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/:
// - `.socket.sock` answers queries (`j/monitors`, `j/clients`, `j/activewindow`, `j/layers`), as
//   `hyprctl -j` does;
// - `.socket2.sock` sends `EVENT>>DATA` lines.
//
// Events say *that* something changed (a window opened, closed, went fullscreen, a workspace switched)
// and bring a fresh snapshot at once. They don't report a window being dragged or resized, so while
// watching it also looks 4 times a second; the page hears only when the snapshot differs.
//
// Privacy: what reaches the page is rebuilt here from numbers, flags, window addresses (opaque handles)
// and monitor connector names. Titles and app classes are never copied, and event data isn't read at
// all, only event names. Nothing is stored. Watching runs only while perching is on and Mote is out,
// and stops with dismiss, privacy stop and quitting (environment::stop).

use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

/// Each new watch gets a number; a reader whose number isn't current stops.
static SESSION: AtomicU32 = AtomicU32::new(0);

const LOOK: Duration = Duration::from_millis(250);
/// After an event, wait this long for the rest of its burst before reading (opening a window sends several).
const SETTLE: Duration = Duration::from_millis(40);

fn folder() -> Option<PathBuf> {
    let sig = std::env::var("HYPRLAND_INSTANCE_SIGNATURE").ok()?;
    if sig.is_empty() || sig.contains(['/', '\0']) || sig.starts_with('.') {
        return None;
    }
    Some(PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?).join("hypr").join(sig))
}

/// Whether Mote is running under Hyprland, with its sockets where expected.
pub fn available() -> bool {
    folder().is_some_and(|d| d.join(".socket.sock").exists() && d.join(".socket2.sock").exists())
}

fn query(what: &str) -> Option<Value> {
    let mut s = UnixStream::connect(folder()?.join(".socket.sock")).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(1))).ok()?;
    s.write_all(format!("j/{what}").as_bytes()).ok()?;
    let mut out = Vec::new();
    s.take(4 << 20).read_to_end(&mut out).ok()?;
    serde_json::from_slice(&out).ok()
}

fn num(v: &Value, k: &str) -> Option<f64> {
    v.get(k)?.as_f64().filter(|x| x.is_finite() && x.abs() < 1e6)
}

fn pair(v: &Value, k: &str) -> Option<Value> {
    let a = v.get(k)?.as_array()?;
    let n = |i: usize| a.get(i)?.as_f64().filter(|x| x.is_finite() && x.abs() < 1e6);
    Some(json!([n(0)?, n(1)?]))
}

fn flag(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}

/// A window address as Hyprland gives it (`0x55…`): an opaque handle, checked to be only that.
fn address(v: Option<&Value>) -> Option<String> {
    let a = v?.as_str()?;
    let hex = a.strip_prefix("0x")?;
    (!hex.is_empty() && hex.len() <= 16 && hex.bytes().all(|b| b.is_ascii_hexdigit())).then(|| a.to_string())
}

/// A monitor's connector name (`eDP-1`, `HDMI-A-1`).
fn connector(v: Option<&Value>) -> Option<String> {
    let n = v?.as_str()?;
    (!n.is_empty() && n.len() <= 32 && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).then(|| n.to_string())
}

/// Where Mote's own layer surface (namespace `mote`) sits: monitor and layout rectangle.
fn overlay(layers: &Value) -> Option<Value> {
    for (monitor, v) in layers.as_object()?.iter().take(16) {
        for list in v.get("levels")?.as_object()?.values() {
            for l in list.as_array()?.iter() {
                if l.get("namespace").and_then(Value::as_str) == Some("mote") {
                    return Some(json!({
                        "monitor": connector(Some(&json!(monitor)))?,
                        "x": num(l, "x")?, "y": num(l, "y")?, "w": num(l, "w")?, "h": num(l, "h")?,
                    }));
                }
            }
        }
    }
    None
}

/// The four query results → what the page's Hyprland adapter reads (src/hosts/desktop/environment/
/// hyprland.ts, `HyprQueries`), numbers and flags only.
pub fn sanitize(monitors: &Value, clients: &Value, active: &Value, layers: &Value) -> Option<Value> {
    let monitors: Vec<Value> = monitors
        .as_array()?
        .iter()
        .take(16)
        .filter_map(|m| {
            let reserved = m.get("reserved").and_then(Value::as_array).map(|r| {
                r.iter().take(4).map(|x| x.as_f64().filter(|x| x.is_finite() && x.abs() < 1e5).unwrap_or(0.0)).collect::<Vec<_>>()
            });
            Some(json!({
                "id": m.get("id")?.as_i64()?,
                "name": connector(m.get("name"))?,
                "x": num(m, "x")?, "y": num(m, "y")?,
                "width": num(m, "width")?, "height": num(m, "height")?,
                "scale": num(m, "scale").filter(|s| *s > 0.0).unwrap_or(1.0),
                "focused": flag(m, "focused"),
                "activeWorkspace": { "id": m.get("activeWorkspace")?.get("id")?.as_i64()? },
                "reserved": reserved.filter(|r| r.len() == 4),
            }))
        })
        .collect();
    let clients: Vec<Value> = clients
        .as_array()?
        .iter()
        .take(300)
        .filter_map(|c| {
            let fullscreen = c.get("fullscreen").and_then(|f| f.as_i64().or_else(|| f.as_bool().map(|b| if b { 2 } else { 0 })))?;
            Some(json!({
                "address": address(c.get("address"))?,
                "mapped": flag(c, "mapped"),
                "hidden": flag(c, "hidden"),
                "at": pair(c, "at")?,
                "size": pair(c, "size")?,
                "workspace": { "id": c.get("workspace")?.get("id")?.as_i64()? },
                "floating": flag(c, "floating"),
                "monitor": c.get("monitor")?.as_i64()?,
                "fullscreen": fullscreen,
                "focusHistoryID": c.get("focusHistoryID")?.as_i64()?,
            }))
        })
        .collect();
    Some(json!({
        "kind": "hyprland",
        "overlay": overlay(layers),
        "monitors": monitors,
        "clients": clients,
        "activeWindow": { "address": address(active.get("address")) },
    }))
}

fn snapshot() -> Option<Value> {
    sanitize(&query("monitors")?, &query("clients")?, &query("activewindow")?, &query("layers")?)
}

/// Events that can change what Mote stands on. Everything else (titles, layers, submaps…) is ignored.
fn matters(name: &str) -> bool {
    matches!(
        name,
        "openwindow"
            | "closewindow"
            | "movewindow"
            | "movewindowv2"
            | "changefloatingmode"
            | "fullscreen"
            | "activewindowv2"
            | "workspace"
            | "workspacev2"
            | "focusedmon"
            | "focusedmonv2"
            | "monitoradded"
            | "monitoraddedv2"
            | "monitorremoved"
            | "monitorremovedv2"
            | "moveworkspace"
            | "moveworkspacev2"
            | "pin"
            | "minimized"
    )
}

/// Start watching; `send` gets each changed snapshot. Replaces any watch already running.
pub fn watch(send: impl Fn(Value) + Send + 'static) -> bool {
    let session = SESSION.fetch_add(1, Ordering::SeqCst) + 1;
    let Some(events) = folder().and_then(|d| UnixStream::connect(d.join(".socket2.sock")).ok()) else { return false };
    if events.set_read_timeout(Some(LOOK)).is_err() {
        return false;
    }
    std::thread::spawn(move || {
        let mut reader = BufReader::new(events);
        let mut last = String::new();
        let mut line = String::new();
        let mut next_look = Instant::now();
        loop {
            if SESSION.load(Ordering::SeqCst) != session {
                return;
            }
            // Wait for an event (or the next look), then drain the rest of its burst.
            let mut fresh = false;
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => return, // Hyprland went away
                Ok(_) => fresh = event_matters(&line),
                Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                Err(_) => return,
            }
            if fresh {
                let _ = reader.get_ref().set_read_timeout(Some(SETTLE));
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(n) if n > 0 => {}
                        _ => break,
                    }
                }
                let _ = reader.get_ref().set_read_timeout(Some(LOOK));
            }
            if !fresh && Instant::now() < next_look {
                continue;
            }
            next_look = Instant::now() + LOOK;
            if SESSION.load(Ordering::SeqCst) != session {
                return;
            }
            let Some(snap) = snapshot() else { continue };
            let text = snap.to_string();
            if text != last {
                last = text;
                send(snap);
            }
        }
    });
    true
}

fn event_matters(line: &str) -> bool {
    line.split_once(">>").is_some_and(|(name, _)| matters(name.trim()))
}

/// Stop the watch (its reader ends within a quarter of a second).
pub fn stop() {
    SESSION.fetch_add(1, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_geometry_and_drops_titles_and_classes() {
        let monitors = json!([{ "id": 0, "name": "eDP-1", "x": 0, "y": 0, "width": 2560, "height": 1600, "scale": 2, "focused": true,
            "activeWorkspace": { "id": 1, "name": "secret-ws" }, "reserved": [0, 16, 0, 0], "description": "Apple Display" }]);
        let clients = json!([
            { "address": "0x561cb3d7e470", "mapped": true, "hidden": false, "at": [21, 37], "size": [613, 365],
              "workspace": { "id": 1, "name": "1" }, "floating": false, "monitor": 0, "fullscreen": 0, "focusHistoryID": 0,
              "class": "com.secret.App", "title": "my diary", "initialTitle": "my diary", "pid": 42 },
            { "address": "not-an-address; rm -rf", "mapped": true, "at": [0, 0], "size": [1, 1], "workspace": { "id": 1 }, "monitor": 0, "fullscreen": 0, "focusHistoryID": 1 },
            { "address": "0xabc", "mapped": true, "at": [0, 0], "size": [1280, 800], "workspace": { "id": 1 }, "monitor": 0, "fullscreen": true, "focusHistoryID": 2 }
        ]);
        let layers = json!({ "eDP-1": { "levels": { "2": [{ "namespace": "waybar", "x": 0, "y": 0, "w": 1280, "h": 16 }],
            "3": [{ "namespace": "mote", "x": 0, "y": 16, "w": 1280, "h": 420 }] } } });
        let snap = sanitize(&monitors, &clients, &json!({ "address": "0x561cb3d7e470", "title": "my diary" }), &layers).unwrap();
        let text = snap.to_string();
        for leak in ["secret", "diary", "Apple", "rm -rf", "pid"] {
            assert!(!text.contains(leak), "{leak} leaked: {text}");
        }
        assert_eq!(snap["clients"].as_array().unwrap().len(), 2);
        assert_eq!(snap["clients"][1]["fullscreen"], 2);
        assert_eq!(snap["overlay"], json!({ "monitor": "eDP-1", "x": 0.0, "y": 16.0, "w": 1280.0, "h": 420.0 }));
        assert_eq!(snap["monitors"][0]["reserved"], json!([0.0, 16.0, 0.0, 0.0]));
        assert_eq!(snap["activeWindow"]["address"], "0x561cb3d7e470");
        assert!(sanitize(&json!("x"), &clients, &json!({}), &layers).is_none());
    }

    #[test]
    fn listens_only_for_events_that_move_things() {
        assert!(event_matters("openwindow>>0x1,1,secret,title\n"));
        assert!(event_matters("fullscreen>>1"));
        assert!(!event_matters("windowtitlev2>>0x1,diary"));
        assert!(!event_matters("activewindow>>class,title"));
        assert!(!event_matters("openlayer>>mote"));
        assert!(!event_matters("garbage"));
    }
}
