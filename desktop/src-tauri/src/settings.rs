// The Settings window (docs/DESKTOP.md, "Settings"): what the menu used to hold as a long row of check
// marks. It shows how things are and asks for changes by name; only the names listed here do anything.
// The page (Mote's) still owns its own settings: this passes the wish on, as the menu does, and shows what
// the page then reports. Pairing and travelling are in link.rs.

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use super::{ears, environment, events, launch, vault};

fn allowed(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == super::SETTINGS { Ok(()) } else { Err("not for this window".into()) }
}

/// The page's command for a setting, or None: not a setting.
fn page_command(name: &str, on: bool) -> Option<&'static str> {
    let (yes, no) = match name {
        "wander" => ("wander-on", "wander-off"),
        "quiet" => ("quiet-on", "quiet-off"),
        "perch" => ("perch-on", "perch-off"),
        "voice" => ("voice-on", "voice-off"),
        "captions" => ("captions-on", "captions-off"),
        "buttons" => ("buttons-on", "buttons-off"),
        "ears" => ("ears-on", "ears-off"),
        _ => return None,
    };
    Some(if on { yes } else { no })
}

#[tauri::command]
pub fn settings_state(window: WebviewWindow) -> Result<Value, String> {
    allowed(&window)?;
    let app = window.app_handle();
    let status = app.state::<super::Shell>().status.lock().map(|s| *s).map_err(|_| "busy")?;
    Ok(json!({
        "status": status,
        "canPerch": environment::available(),
        "canHear": ears::AVAILABLE,
        "claudeCode": events::on(),
        "notes": vault::root().map(|r| r.display().to_string()),
        "canOpen": launch::count(app),
    }))
}

#[tauri::command(async)]
pub fn settings_set(window: WebviewWindow, name: String, on: bool) -> Result<(), String> {
    allowed(&window)?;
    let app = window.app_handle();
    if name == "claude-code" {
        return events::set(app, on).map_err(|e| format!("Mote can't listen for Claude Code: {e}"));
    }
    super::command(app, page_command(&name, on).ok_or("not a setting")?);
    Ok(())
}

/// The buttons: choose or forget the notes folder, edit the list of things to open, show the access report.
#[tauri::command(async)]
pub fn settings_do(window: WebviewWindow, what: String) -> Result<(), String> {
    allowed(&window)?;
    let act: fn(&AppHandle) = match what.as_str() {
        "choose-notes" => super::choose_notes_folder,
        "forget-notes" => vault::forget,
        "can-open" => launch::edit,
        "access" => super::show_access,
        _ => return Err("nothing by that name".into()),
    };
    let app = window.app_handle().clone();
    window.run_on_main_thread(move || act(&app)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_settings_by_name() {
        assert_eq!(page_command("wander", true), Some("wander-on"));
        assert_eq!(page_command("ears", false), Some("ears-off"));
        for other in ["summon", "privacy-stop", "ask", "", "wander-on"] {
            assert_eq!(page_command(other, true), None, "{other}");
        }
    }
}
