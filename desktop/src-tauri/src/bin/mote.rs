// The `mote` command: talks to the running Mote app over the local channel (docs/CHANNEL.md).
//
//   mote hook claude-code   Read a Claude Code hook's JSON on stdin and tell Mote what happened.
//   mote claude-hooks       Print the settings that make Claude Code call it.
//
// The hook must never get in Claude Code's way: it prints nothing, gives up within about two seconds, and
// always succeeds. It passes on what kind of event it was, the session's id and the project folder's
// name; never prompts, answers, commands or file paths.

#[path = "../channel.rs"]
mod channel;

use std::io::Read;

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
                let _ = channel::send(&dir, "event", e);
            }
        }
        ["claude-hooks"] => {
            let me = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "mote".into());
            println!("{}", serde_json::to_string_pretty(&settings(&me)).unwrap_or_default());
        }
        _ => {
            eprintln!("usage: mote hook claude-code | mote claude-hooks");
            std::process::exit(2);
        }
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
