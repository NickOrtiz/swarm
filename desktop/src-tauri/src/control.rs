// Mote's own commands over the local channel (channel.rs, docs/CHANNEL.md): how Hyprland key bindings and
// Waybar reach Mote on Linux, where global shortcuts don't exist (L2, docs/spikes/LINUX.md). The `mote`
// command (src/bin/mote.rs) sends one line and reads one line back.
//
// - What: a fixed list of commands (`parse`). Nothing else is accepted, nothing is passed on as text,
//   and no command opens, reads or runs anything: they do what the tray menu does.
// - `status` answers one JSON line in Waybar's format; `status --follow` keeps the connection and
//   sends a new line whenever it changes.
// - Privacy stop doesn't close it: it is how the owner resumes Mote, as the tray menu is.

use std::io::Write;
use std::os::unix::net::UnixStream;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

use serde_json::json;

use super::Status;

/// The longest command; anything longer is refused.
const MAX_LINE: usize = 64;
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
        "buttons" => on_off("buttons-on", "buttons-off"),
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

static FOLLOWERS: Mutex<Vec<UnixStream>> = Mutex::new(Vec::new());
static LAST: Mutex<String> = Mutex::new(String::new());
static NEWS: Mutex<Option<Sender<String>>> = Mutex::new(None);

/// The status may have changed: followers get a new line if it did. Never blocks the caller.
pub fn changed(s: &Status, locked: bool) {
    let line = waybar(s, locked);
    if let Ok(news) = NEWS.lock() {
        if let Some(tx) = news.as_ref() {
            let _ = tx.send(line);
        }
    }
}

/// What answers a command. `act` runs it (on the main thread, as the tray menu's do); `status` gives the
/// current Status and whether the screen is locked.
pub fn start(
    act: impl Fn(Action) + Send + 'static,
    status: impl Fn() -> (Status, bool) + Send + 'static,
) -> impl Fn(&str, UnixStream) -> std::io::Result<()> + Send + 'static {
    let (s, locked) = status();
    if let Ok(mut last) = LAST.lock() {
        *last = waybar(&s, locked);
    }

    // Followers are written to from here only, each with a short timeout, so a stuck reader can't hold
    // anything up; one that can't keep up is dropped (Waybar starts the command again).
    let (tx, rx) = channel::<String>();
    if let Ok(mut news) = NEWS.lock() {
        *news = Some(tx);
    }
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

    move |line, conn| serve(line, conn, &act, &status)
}

fn serve(line: &str, mut conn: UnixStream, act: &impl Fn(Action), status: &impl Fn() -> (Status, bool)) -> std::io::Result<()> {
    if line.len() > MAX_LINE || !line.ends_with('\n') {
        return writeln!(conn, "error: that's not a command Mote knows");
    }
    match parse(line) {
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

/// On quit: let the followers go.
pub fn stop() {
    if let Ok(mut followers) = FOLLOWERS.lock() {
        followers.clear();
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
    fn answers_and_follows_over_a_connection() {
        use std::io::{BufRead, BufReader};
        let (tx, rx) = channel();
        let answer = start(move |a| tx.send(a).unwrap(), || (Status { summoned: true, ..Status::default() }, false));
        let say = |line: &str| {
            let (ours, theirs) = UnixStream::pair().unwrap();
            ours.set_read_timeout(Some(std::time::Duration::from_secs(2))).unwrap();
            answer(line, theirs).unwrap();
            BufReader::new(ours)
        };
        let read = |r: &mut BufReader<UnixStream>| {
            let mut l = String::new();
            r.read_line(&mut l).unwrap();
            l
        };
        assert_eq!(read(&mut say("toggle\n")), "ok\n");
        assert_eq!(rx.recv().unwrap(), Action::Toggle);
        for bad in ["open Terminal\n", "toggle", &format!("{}\n", "x".repeat(80))] {
            assert!(read(&mut say(bad)).starts_with("error: that's not a command"), "{bad:?}");
        }
        assert!(rx.try_recv().is_err());
        assert!(read(&mut say("status\n")).contains("summoned"));
        let mut f = say("status --follow\n");
        assert!(read(&mut f).contains("summoned"));
        changed(&Status { stopped: true, ..Status::default() }, false);
        assert!(read(&mut f).contains("stopped"));
        stop();
        assert_eq!(read(&mut f), ""); // let go
    }
}
