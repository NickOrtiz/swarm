// Reminders (U2, docs/ASSISTANT.md). Kept here rather than in the page, whose timers slow down or stop
// while Mote is away. Saved in the app's config folder, so they survive a restart; one that came due
// while the app was closed or the computer asleep is shown late rather than lost.
//
// When one is due: a system notification, once; and Mote comes out and shows it, unless privacy stop is
// on or the screen is locked, in which case it waits. It is dropped only when the page says it showed it.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_notification::NotificationExt;

const MAX: usize = 100;
const MAX_CHARS: usize = 200;
const YEAR_MS: u64 = 366 * 86_400_000;
/// Wall-clock time can jump (sleep, clock changes), so look again at least this often while any wait.
const LOOK: Duration = Duration::from_secs(30);
/// One that is due but can't be shown yet: try again soon.
const RETRY: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reminder {
    id: u64,
    /// When, in milliseconds since 1970.
    at: u64,
    text: String,
    #[serde(default)]
    notified: bool,
}

static LIST: Mutex<Vec<Reminder>> = Mutex::new(Vec::new());
static CHANGED: Condvar = Condvar::new();
static FILE: Mutex<Option<PathBuf>> = Mutex::new(None);
/// The page has loaded and can show things.
static READY: AtomicBool = AtomicBool::new(false);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn valid(at: u64, text: &str, now: u64) -> bool {
    at <= now + YEAR_MS && !text.trim().is_empty() && text.chars().count() <= MAX_CHARS && !text.contains(char::is_control)
}

fn load(text: &str) -> Vec<Reminder> {
    let all: Vec<Reminder> = serde_json::from_str(text).unwrap_or_default();
    all.into_iter().filter(|r| valid(r.at, &r.text, now())).take(MAX).collect()
}

/// Written beside the old file and swapped in, so a crash can't leave half a list.
fn save(list: &[Reminder]) -> Result<(), String> {
    let file = FILE.lock().map_err(|_| "busy")?.clone().ok_or("nowhere to save reminders")?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let temp = file.with_extension("tmp");
    let json = serde_json::to_vec(list).map_err(|e| e.to_string())?;
    fs::write(&temp, json).and_then(|_| fs::rename(&temp, &file)).map_err(|e| e.to_string())
}

/// Change the list only if the change could be saved.
fn update<T>(change: impl FnOnce(&mut Vec<Reminder>) -> Result<T, String>) -> Result<T, String> {
    let mut list = LIST.lock().map_err(|_| "busy")?;
    let mut next = list.clone();
    let out = change(&mut next)?;
    if next != *list {
        save(&next)?;
        *list = next;
        CHANGED.notify_all();
    }
    Ok(out)
}

pub fn count() -> usize {
    LIST.lock().map(|l| l.len()).unwrap_or(0)
}

pub fn page_ready() {
    if !READY.swap(true, Ordering::Relaxed) {
        CHANGED.notify_all();
    }
}

/// How long until there is something to do; None when nothing is waiting.
fn wait_for(list: &[Reminder], now: u64) -> Option<Duration> {
    let next = list.iter().map(|r| r.at).min()?;
    Some(if next <= now { RETRY } else { Duration::from_millis(next - now).min(LOOK) })
}

/// `show` brings Mote out and hands the page the due reminders; false when it can't now.
pub fn start(app: &AppHandle, show: fn(&AppHandle, serde_json::Value) -> bool) {
    let file = super::vault::config_file(app, "reminders.json");
    if let (Some(text), Ok(mut list)) = (file.as_ref().and_then(|f| fs::read_to_string(f).ok()), LIST.lock()) {
        *list = load(&text);
    }
    if let Ok(mut f) = FILE.lock() {
        *f = file;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        let due: Vec<Reminder> = {
            let Ok(list) = LIST.lock() else { return };
            list.iter().filter(|r| r.at <= now()).cloned().collect()
        };
        for r in due.iter().filter(|r| !r.notified) {
            let _ = app.notification().builder().title("Mote: reminder").body(&r.text).show();
        }
        if due.iter().any(|r| !r.notified) {
            let _ = update(|l| {
                l.iter_mut().filter(|r| due.iter().any(|d| d.id == r.id)).for_each(|r| r.notified = true);
                Ok(())
            });
        }
        if !due.is_empty() && READY.load(Ordering::Relaxed) {
            show(&app, serde_json::json!(due));
        }
        let Ok(list) = LIST.lock() else { return };
        let _ = match wait_for(&list, now()) {
            Some(t) => CHANGED.wait_timeout(list, t).map(|(l, _)| drop(l)).is_ok(),
            None => CHANGED.wait(list).map(drop).is_ok(),
        };
    });
}

fn allowed(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == super::MOTE { Ok(()) } else { Err("not allowed".into()) }
}

#[tauri::command(async)]
pub fn reminder_add(window: WebviewWindow, at: u64, text: String) -> Result<u64, String> {
    allowed(&window)?;
    let now = now();
    if at <= now || !valid(at, &text, now) {
        return Err("not a reminder I can keep".into());
    }
    update(|l| {
        if l.len() >= MAX {
            return Err("too many reminders".into());
        }
        let id = l.iter().map(|r| r.id).max().unwrap_or(0).max(now) + 1;
        l.push(Reminder { id, at, text, notified: false });
        Ok(id)
    })
}

#[tauri::command(async)]
pub fn reminder_list(window: WebviewWindow) -> Result<Vec<Reminder>, String> {
    allowed(&window)?;
    let mut all = LIST.lock().map_err(|_| "busy")?.clone();
    all.sort_by_key(|r| r.at);
    Ok(all)
}

/// Cancelled by the owner, or shown.
#[tauri::command(async)]
pub fn reminder_remove(window: WebviewWindow, ids: Vec<u64>) -> Result<usize, String> {
    allowed(&window)?;
    update(|l| {
        let before = l.len();
        l.retain(|r| !ids.contains(&r.id));
        Ok(before - l.len())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(id: u64, at: u64, text: &str) -> Reminder {
        Reminder { id, at, text: text.into(), notified: false }
    }

    #[test]
    fn waits_for_the_next_one_but_looks_often() {
        assert_eq!(wait_for(&[], 0), None);
        assert_eq!(wait_for(&[r(1, 5_000, "a"), r(2, 9_000, "b")], 1_000), Some(Duration::from_secs(4)));
        assert_eq!(wait_for(&[r(1, 9_000_000, "a")], 0), Some(LOOK));
        assert_eq!(wait_for(&[r(1, 5, "a")], 10), Some(RETRY));
    }

    #[test]
    fn a_damaged_file_loses_only_what_is_damaged() {
        assert!(load("{oops").is_empty());
        let text = serde_json::to_string(&[r(1, 5, "late but kept"), r(2, u64::MAX / 2, "too far"), r(3, 5, "")]).unwrap();
        assert_eq!(load(&text), [r(1, 5, "late but kept")]);
    }
}
