// The `mote` command: talks to the running Mote app over the local channel (docs/CHANNEL.md).
//
//   mote hook claude-code   Read a Claude Code hook's JSON on stdin and tell Mote what happened.
//   mote claude-hooks       Print the settings that make Claude Code call it.
//
// Mote's own commands, for Hyprland key bindings and Waybar (Linux, where global shortcuts don't exist):
//
//   mote toggle | summon | dismiss | ask | privacy-stop
//   mote wander|quiet|voice|captions|buttons on|off
//   mote status             one JSON line for Waybar
//   mote status --follow    a line now and one per change; waits for Mote when it isn't running
//
// Exit status for those: 0 done, 1 Mote refused it, 2 not a command, 3 Mote isn't running.
//
// The hook must never get in Claude Code's way: it prints nothing, gives up within about two seconds, and
// always succeeds. It passes on what kind of event it was, the session's id and the project folder's
// name; never prompts, answers, commands or file paths.

#[path = "../channel.rs"]
mod channel;

use std::io::{BufRead, Read, Write};
use std::process::exit;
use std::time::Duration;

use serde_json::{json, Value};

/// What a hook's input means to Mote, or None when it isn't news.
fn event(input: &Value) -> Option<Value> {
    if input.get("agent_id").is_some_and(|a| !a.is_null()) {
        return None; // a subagent's: the main session will say when it's done
    }
    let kind = match input["hook_event_name"].as_str()? {
        "UserPromptSubmit" => "started",
        // Still working in the background: it will stop again when that finishes.
        "Stop" if input["background_tasks"].as_array().is_some_and(|t| !t.is_empty()) => return None,
        "Stop" => "completed",
        "StopFailure" => "failed",
        "Notification" => match input["notification_type"].as_str()? {
            "permission_prompt" => "approval",
            "agent_needs_input" | "elicitation_dialog" | "elicitation_url_dialog" => "attention",
            _ => return None,
        },
        _ => return None,
    };
    let project = std::path::Path::new(input["cwd"].as_str().unwrap_or("")).file_name().map(|n| n.to_string_lossy().into_owned());
    Some(json!({ "source": "claude-code", "type": kind, "session": input["session_id"].as_str()?, "project": project.unwrap_or_default() }))
}

fn settings(program: &str) -> Value {
    let call = json!([{ "type": "command", "command": program, "args": ["hook", "claude-code"], "async": true }]);
    json!({ "hooks": {
        "UserPromptSubmit": [{ "hooks": call }],
        "Stop": [{ "hooks": call }],
        "StopFailure": [{ "hooks": call }],
        "Notification": [{ "matcher": "permission_prompt|agent_needs_input|elicitation_dialog|elicitation_url_dialog", "hooks": call }],
    } })
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["hook", "claude-code"] => {
            let mut text = String::new();
            let _ = std::io::stdin().take(8_000_000).read_to_string(&mut text);
            let sent = serde_json::from_str(&text).ok().as_ref().and_then(event).zip(channel::dir());
            if let Some((e, dir)) = sent {
                let _ = channel::send(&dir, e);
            }
        }
        ["claude-hooks"] => {
            let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "mote".into());
            println!("{}", serde_json::to_string_pretty(&settings(&me)).unwrap_or_default());
        }
        [] => {
            println!("{USAGE}");
            exit(2);
        }
        ["help" | "-h" | "--help", ..] => println!("{USAGE}"),
        words => command(&words.join(" ")),
    }
}

const USAGE: &str = "\
usage: mote <command>
  toggle | summon | dismiss | ask | privacy-stop
  wander on|off   quiet on|off   voice on|off   captions on|off   buttons on|off
  status [--follow]   (JSON for Waybar's custom module)
  claude-hooks        (settings that let Claude Code tell Mote when it's done)
All but claude-hooks are for Linux.";
const OFF: &str = r#"{"text":"","alt":"off","class":["off"],"tooltip":"Mote isn't running"}"#;

/// Send one command and print the answer.
fn command(line: &str) {
    if line.len() > 60 || line.contains(char::is_control) || line.starts_with('{') {
        eprintln!("{USAGE}");
        exit(2);
    }
    let Some(dir) = channel::dir() else {
        eprintln!("mote: XDG_RUNTIME_DIR isn't set");
        exit(3);
    };
    if line == "status --follow" {
        follow(&dir);
    }
    let Some(mut reader) = channel::connect(&dir, line) else {
        if line == "status" {
            println!("{OFF}");
            exit(0);
        }
        eprintln!("mote: Mote isn't running (start mote-desktop first)");
        exit(3);
    };
    let _ = reader.get_ref().set_read_timeout(Some(Duration::from_secs(5)));
    let mut reply = String::new();
    let _ = reader.read_line(&mut reply);
    let reply = reply.trim_end();
    match reply.strip_prefix("error: ") {
        Some(why) if why.starts_with("that's not a command") => {
            eprintln!("mote: {why}\n{USAGE}");
            exit(2);
        }
        Some(why) => {
            eprintln!("mote: {why}");
            exit(1);
        }
        None if reply == "ok" => {}
        None if reply.is_empty() => {
            eprintln!("mote: no answer");
            exit(1);
        }
        None => println!("{reply}"),
    }
}

/// Waybar keeps this running: it never exits on its own, only when Waybar stops reading.
fn follow(dir: &std::path::Path) -> ! {
    let mut out = std::io::stdout().lock();
    let mut said_off = false;
    loop {
        if let Some(reader) = channel::connect(dir, "status --follow") {
            said_off = false;
            for l in reader.lines() {
                let Ok(l) = l else { break };
                if let Some(why) = l.strip_prefix("error: ") {
                    eprintln!("mote: {why}");
                    exit(1);
                }
                if writeln!(out, "{l}").and_then(|_| out.flush()).is_err() {
                    exit(0);
                }
            }
        }
        if !said_off {
            if writeln!(out, "{OFF}").and_then(|_| out.flush()).is_err() {
                exit(0);
            }
            said_off = true;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_happened_and_nothing_else() {
        let base = |name: &str| json!({ "hook_event_name": name, "session_id": "s-1", "cwd": "/Users/me/Projects/SWARM", "last_assistant_message": "secret", "prompt": "secret", "transcript_path": "/secret" });
        let kind = |v: &Value| event(v).map(|e| e["type"].as_str().unwrap().to_string());
        assert_eq!(event(&base("Stop")), Some(json!({ "source": "claude-code", "type": "completed", "session": "s-1", "project": "SWARM" })));
        assert_eq!(kind(&base("UserPromptSubmit")).as_deref(), Some("started"));
        assert_eq!(kind(&base("StopFailure")).as_deref(), Some("failed"));
        assert_eq!(event(&base("PreToolUse")), None);
        let mut n = base("Notification");
        n["notification_type"] = json!("permission_prompt");
        assert_eq!(kind(&n).as_deref(), Some("approval"));
        n["notification_type"] = json!("idle_prompt");
        assert_eq!(event(&n), None);
        let mut busy = base("Stop");
        busy["background_tasks"] = json!([{}]);
        assert_eq!(event(&busy), None);
        let mut sub = base("Stop");
        sub["agent_id"] = json!("a");
        assert_eq!(event(&sub), None);
        assert_eq!(event(&json!({})), None);
    }
}
