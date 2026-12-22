// The control socket (L2, docs/spikes/LINUX.md): how Hyprland key bindings and Waybar reach Mote on
// Linux, where global shortcuts don't exist. The `mote` command (src/bin/mote.rs) sends one line and
// reads one line back.
//
// - Where: $XDG_RUNTIME_DIR/swarm/mote.sock (MOTE_CONTROL_SOCKET overrides it, for the self-test).
//   The folder is the owner's only (0700) and so is the socket (0600); a folder that isn't is refused.
// - What: a fixed list of commands (`parse`). Nothing else is accepted, nothing is passed on as text,
//   and no command opens, reads or runs anything: they do what the tray menu does.
// - `status` answers one JSON line in Waybar's format; `status --follow` keeps the connection and
//   sends a new line whenever it changes.
// - Privacy stop doesn't close it: it is how the owner resumes Mote, as the tray menu is.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;

use super::Status;

/// The longest request line; anything longer is refused unread.
const MAX_LINE: u64 = 64;
/// At most this many `status --follow` connections (one Waybar per monitor, with room to spare).
const MAX_FOLLOWERS: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Action {
    Toggle,
    Summon,
    Dismiss,
    Ask,
    PrivacyStop,
    /// A page command from the fixed list, as the tray menu sends it.
    Page(&'static str),
}

#[derive(Debug, PartialEq)]
enum Request {
    Act(Action),
    Status,
    Follow,
}

fn parse(line: &str) -> Option<Request> {
    let words: Vec<&str> = line.split_ascii_whitespace().collect();
    let on_off = |on: &'static str, off: &'static str| match words.get(1..) {
        Some(["on"]) => Some(Request::Act(Action::Page(on))),
        Some(["off"]) => Some(Request::Act(Action::Page(off))),
        _ => None,
    };
    match words.first().copied()? {
        "toggle" if words.len() == 1 => Some(Request::Act(Action::Toggle)),
        "summon" if words.len() == 1 => Some(Request::Act(Action::Summon)),
        "dismiss" if words.len() == 1 => Some(Request::Act(Action::Dismiss)),
        "ask" if words.len() == 1 => Some(Request::Act(Action::Ask)),
        "privacy-stop" if words.len() == 1 => Some(Request::Act(Action::PrivacyStop)),
        "wander" => on_off("wander-on", "wander-off"),
        "quiet" => on_off("quiet-on", "quiet-off"),
        "voice" => on_off("voice-on", "voice-off"),
        "captions" => on_off("captions-on", "captions-off"),
        "status" => match words.get(1..) {
            Some([]) => Some(Request::Status),
            Some(["--follow"]) => Some(Request::Follow),
            _ => None,
        },
        _ => None,
    }
}

/// One line for Waybar's `custom` module (`"return-type": "json"`). `class` leads with one of
/// stopped, listening, summoned or away; quiet and locked are added when they apply.
pub fn waybar(s: &Status, locked: bool) -> String {
    let (main, text, what) = if s.stopped {
        ("stopped", "⊘", "Privacy stop: Mote sees and hears nothing")
    } else if s.listening {
        ("listening", "◉", "Mote is listening")
    } else if s.summoned {
        ("summoned", "●", "Mote is out")
    } else {
        ("away", "○", "Mote is away")
    };
    let mut class = vec![main];
    let mut tooltip = vec![what.to_string()];
    if s.quiet {
        class.push("quiet");
        tooltip.push("Quiet: no initiative or sound".into());
    }
    if locked {
        class.push("locked");
    }
    if !s.stopped {
        tooltip.push(format!("Wandering: {}", if s.wander { "on" } else { "off" }));
        tooltip.push(format!("Voice: {}", if s.voice { "on" } else { "off" }));
    }
    tooltip.push("Click: summon or dismiss · Right-click: privacy stop".into());
    json!({ "text": text, "alt": main, "class": class, "tooltip": tooltip.join("\n") }).to_string()
}

/// Where the socket goes: the override, or the owner's runtime folder. Never /tmp.
pub fn path() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("MOTE_CONTROL_SOCKET") {
        return Some(p.into());
    }
    let runtime = PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?);
    runtime.is_absolute().then(|| runtime.join("swarm").join("mote.sock"))
}

/// The folder must be a real folder, ours, and closed to everyone else.
fn folder_ok(dir: &Path, uid: u32) -> Result<(), String> {
    let meta = fs::symlink_metadata(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    if !meta.is_dir() {
        return Err(format!("{} isn't a folder", dir.display()));
    }
    if meta.uid() != uid {
        return Err(format!("{} belongs to someone else", dir.display()));
    }
    if meta.mode() & 0o077 != 0 {
        return Err(format!("{} is open to other users (chmod 700 it)", dir.display()));
    }
    Ok(())
}

fn my_uid() -> Option<u32> {
    fs::metadata("/proc/self").ok().map(|m| m.uid())
}

/// Bind the socket: refuses when another Mote already answers there, clears one left by a crash.
fn bind(sock: &Path) -> Result<UnixListener, String> {
    let dir = sock.parent().ok_or("no folder for the socket")?;
    if !dir.exists() {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir).map_err(|e| e.to_string())?;
    }
    folder_ok(dir, my_uid().ok_or("who am I?")?)?;
    if let Ok(meta) = fs::symlink_metadata(sock) {
        if UnixStream::connect(sock).is_ok() {
            return Err("another Mote is already running".into());
        }
        if !meta.file_type().is_socket() {
            return Err(format!("{} is there and isn't a socket", sock.display()));
        }
        fs::remove_file(sock).map_err(|e| e.to_string())?;
    }
    let listener = UnixListener::bind(sock).map_err(|e| e.to_string())?;
    fs::set_permissions(sock, fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    Ok(listener)
}

static FOLLOWERS: Mutex<Vec<UnixStream>> = Mutex::new(Vec::new());
static LAST: Mutex<String> = Mutex::new(String::new());
static NEWS: Mutex<Option<Sender<String>>> = Mutex::new(None);
static BOUND: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The status may have changed: followers get a new line if it did. Never blocks the caller.
pub fn changed(s: &Status, locked: bool) {
    let line = waybar(s, locked);
    if let Ok(news) = NEWS.lock() {
        if let Some(tx) = news.as_ref() {
            let _ = tx.send(line);
        }
    }
}

/// Start listening. `act` runs each command (on the main thread, as the tray menu's do); `status`
/// gives the current Status and whether the screen is locked. Returns the socket's path, or why not.
pub fn start(
    act: impl Fn(Action) + Send + 'static,
    status: impl Fn() -> (Status, bool) + Send + 'static,
) -> Result<PathBuf, String> {
    let sock = path().ok_or("XDG_RUNTIME_DIR isn't set")?;
    let listener = bind(&sock)?;
    *BOUND.lock().map_err(|_| "busy")? = Some(sock.clone());
    let (s, locked) = status();
    *LAST.lock().map_err(|_| "busy")? = waybar(&s, locked);

    // Followers are written to from here only, each with a short timeout, so a stuck reader can't hold
    // anything up; one that can't keep up is dropped (Waybar starts the command again).
    let (tx, rx) = channel::<String>();
    *NEWS.lock().map_err(|_| "busy")? = Some(tx);
    std::thread::spawn(move || {
        for line in rx {
            let Ok(mut last) = LAST.lock() else { continue };
            if *last == line {
                continue;
            }
            *last = line.clone();
            drop(last);
            if let Ok(mut followers) = FOLLOWERS.lock() {
                followers.retain_mut(|f| writeln!(f, "{line}").is_ok());
            }
        }
    });

    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(conn) = conn else { continue };
            let _ = serve(conn, &act, &status);
        }
    });
    Ok(sock)
}

fn serve(mut conn: UnixStream, act: &impl Fn(Action), status: &impl Fn() -> (Status, bool)) -> std::io::Result<()> {
    conn.set_read_timeout(Some(Duration::from_secs(2)))?;
    conn.set_write_timeout(Some(Duration::from_secs(1)))?;
    let mut line = String::new();
    BufReader::new((&conn).take(MAX_LINE + 1)).read_line(&mut line)?;
    if line.len() as u64 > MAX_LINE || !line.ends_with('\n') {
        return writeln!(conn, "error: that's not a command Mote knows");
    }
    match parse(&line) {
        None => writeln!(conn, "error: that's not a command Mote knows (try `mote help`)"),
        Some(Request::Act(a)) => {
            act(a);
            writeln!(conn, "ok")
        }
        Some(Request::Status) => {
            let (s, locked) = status();
            writeln!(conn, "{}", waybar(&s, locked))
        }
        Some(Request::Follow) => {
            let mut followers = FOLLOWERS.lock().map_err(|_| std::io::Error::other("busy"))?;
            if followers.len() >= MAX_FOLLOWERS {
                return writeln!(conn, "error: too many followers");
            }
            let now = LAST.lock().map(|l| l.clone()).unwrap_or_default();
            writeln!(conn, "{now}")?;
            followers.push(conn);
            Ok(())
        }
    }
}

/// On quit: close the followers and take the socket away.
pub fn stop() {
    if let Ok(mut followers) = FOLLOWERS.lock() {
        followers.clear();
    }
    if let Some(sock) = BOUND.lock().ok().and_then(|mut b| b.take()) {
        let _ = fs::remove_file(sock);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_only_its_own_commands() {
        assert_eq!(parse("toggle\n"), Some(Request::Act(Action::Toggle)));
        assert_eq!(parse("  privacy-stop "), Some(Request::Act(Action::PrivacyStop)));
        assert_eq!(parse("wander off"), Some(Request::Act(Action::Page("wander-off"))));
        assert_eq!(parse("voice on"), Some(Request::Act(Action::Page("voice-on"))));
        assert_eq!(parse("status"), Some(Request::Status));
        assert_eq!(parse("status --follow"), Some(Request::Follow));
        for bad in ["", "Toggle", "toggle now", "wander", "wander maybe", "quiet on off", "perch-on", "open Terminal", "status -f", "rm -rf ~"] {
            assert_eq!(parse(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn tells_waybar_what_state_mote_is_in() {
        let line = |s: Status, locked| serde_json::from_str::<serde_json::Value>(&waybar(&s, locked)).unwrap();
        let away = line(Status { wander: true, voice: true, ..Status::default() }, false);
        assert_eq!(away["alt"], "away");
        assert_eq!(away["class"], json!(["away"]));
        assert!(away["tooltip"].as_str().unwrap().contains("Wandering: on"));
        let out = line(Status { summoned: true, quiet: true, ..Status::default() }, true);
        assert_eq!(out["class"], json!(["summoned", "quiet", "locked"]));
        let stopped = line(Status { summoned: true, stopped: true, ..Status::default() }, false);
        assert_eq!(stopped["alt"], "stopped");
        assert!(!waybar(&Status::default(), false).contains('\n'));
    }

    #[test]
    fn refuses_a_folder_others_can_open() {
        let dir = std::env::temp_dir().join(format!("mote-control-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::DirBuilder::new().mode(0o700).create(&dir).unwrap();
        let uid = my_uid().unwrap();
        assert!(folder_ok(&dir, uid).is_ok());
        assert!(folder_ok(&dir, uid + 1).is_err());
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(folder_ok(&dir, uid).is_err());
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();

        // A socket left by a crash is cleared; a live one isn't taken over; a plain file is left alone.
        let sock = dir.join("mote.sock");
        drop(UnixListener::bind(&sock).unwrap());
        let live = bind(&sock).unwrap();
        assert!(bind(&sock).unwrap_err().contains("already running"));
        assert_eq!(fs::metadata(&sock).unwrap().mode() & 0o777, 0o600);
        drop(live);
        fs::remove_file(&sock).unwrap();
        fs::write(&sock, "x").unwrap();
        assert!(bind(&sock).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
