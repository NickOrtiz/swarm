// The Settings window (docs/DESKTOP.md, "Settings"): what the menu used to hold as a long row of check
// marks. It shows how things are and asks for changes by name; only the names listed here do anything.
// The page (Mote's) still owns its own settings: this passes the wish on, as the menu does, and shows what
// the page then reports. Pairing and travelling are in link.rs.

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use super::devices::write_private;
use super::{ears, environment, events, launch, vault, voice};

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
        "natural" => ("natural-on", "natural-off"),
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
        "canSpeak": voice::installed(app),
        "claudeCode": events::on(),
        "notes": vault::root().map(|r| r.display().to_string()),
        "canOpen": launch::count(app),
        "memory": remembered(app),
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
        "forget-memory" => forget,
        _ => return Err("nothing by that name".into()),
    };
    let app = window.app_handle().clone();
    window.run_on_main_thread(move || act(&app)).map_err(|e| e.to_string())
}

// ── what Mote remembers about time with the owner (M9.5): counts and dates ──────────────────────────
// Kept here for the page, which checks it field by field; page storage reaches the disk too late.

const MEMORY: &str = "familiarity.json";
const MAX_MEMORY: usize = 64 * 1024;

fn remembered(app: &AppHandle) -> Option<String> {
    let file = vault::config_file(app, MEMORY)?;
    let size = std::fs::metadata(&file).ok()?.len();
    (size <= MAX_MEMORY as u64).then(|| std::fs::read_to_string(file).ok())?
}

/// The file goes now; the page forgets too, and starts afresh.
fn forget(app: &AppHandle) {
    if let Some(file) = vault::config_file(app, MEMORY) {
        let _ = std::fs::remove_file(file);
    }
    super::command(app, "forget-memory");
}

#[tauri::command(async)]
pub fn memory_save(window: WebviewWindow, state: String) -> Result<(), String> {
    static ONE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    if window.label() != super::MOTE || state.len() > MAX_MEMORY {
        return Err("refused".into());
    }
    let _one = ONE.lock().map_err(|_| "busy")?;
    let file = vault::config_file(window.app_handle(), MEMORY).ok_or("no config folder")?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    write_private(&file, state.as_bytes())
}

#[tauri::command]
pub fn memory_saved(window: WebviewWindow) -> Option<String> {
    (window.label() == super::MOTE).then(|| remembered(window.app_handle()))?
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
