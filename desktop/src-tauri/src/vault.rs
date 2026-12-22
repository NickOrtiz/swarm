// The owner's notes folder (U1, docs/ASSISTANT.md). This side holds the folder's real path; the page
// only ever sees and sends paths relative to it.
//
// - Chosen by the owner from the menu, remembered in the app's config folder, forgotten on request.
// - Reads .md files only. Never hidden folders, `Private`, or anything reached through a symlink.
// - Creates new files in Inbox/ only, never overwriting. Removes only an Inbox file whose text is
//   still exactly what Mote wrote.
// - Watched for changes only while the page asks (Mote is out); privacy stop ends it here at once.

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};

const MAX_FILES: usize = 3000;
const MAX_FILE_BYTES: u64 = 100_000;
const MAX_TOTAL_BYTES: u64 = 20_000_000;
const MAX_NOTE_CHARS: usize = 20_000;
const MAX_DEPTH: usize = 16;
/// Editors save in bursts: tell the page once things have been still this long.
const SETTLE: Duration = Duration::from_millis(400);

static ROOT: Mutex<Option<PathBuf>> = Mutex::new(None);
static WATCHER: Mutex<Option<RecommendedWatcher>> = Mutex::new(None);
/// Counts changes, so only the last of a burst is reported; also bumped on stop, which drops pending ones.
static CHANGES: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Debug, PartialEq)]
pub struct NoteFile {
    path: String,
    text: String,
}

#[derive(Serialize, Debug)]
pub struct Skipped {
    path: String,
    reason: &'static str,
}

#[derive(Serialize, Debug)]
pub struct Contents {
    name: String,
    files: Vec<NoteFile>,
    skipped: Vec<Skipped>,
    truncated: bool,
}

/// Names never entered or read, at any depth.
fn off_limits(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name.eq_ignore_ascii_case("private")
}

fn is_markdown(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".md")
}

pub fn read_all(root: &Path) -> std::io::Result<Contents> {
    let mut out = Contents {
        name: root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        files: Vec::new(),
        skipped: Vec::new(),
        truncated: false,
    };
    let mut total = 0;
    fs::read_dir(root)?; // an unreadable root is an error, not an empty vault
    walk(root, "", 0, &mut out, &mut total);
    Ok(out)
}

fn walk(dir: &Path, prefix: &str, depth: usize, out: &mut Contents, total: &mut u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        out.skipped.push(Skipped { path: prefix.to_string(), reason: "unreadable folder" });
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        if out.truncated {
            return;
        }
        let Ok(name) = e.file_name().into_string() else { continue };
        // file_type does not follow symlinks, so links are neither files nor folders here.
        let Ok(kind) = e.file_type() else { continue };
        if off_limits(&name) {
            continue;
        }
        let path = format!("{prefix}{name}");
        if kind.is_dir() {
            if depth < MAX_DEPTH {
                walk(&e.path(), &format!("{path}/"), depth + 1, out, total);
            }
        } else if kind.is_file() && is_markdown(&name) {
            let size = e.metadata().map(|m| m.len()).unwrap_or(u64::MAX);
            if size > MAX_FILE_BYTES {
                out.skipped.push(Skipped { path, reason: "larger than 100 KB" });
            } else if out.files.len() >= MAX_FILES || *total + size > MAX_TOTAL_BYTES {
                out.truncated = true;
            } else {
                match fs::read_to_string(e.path()) {
                    Ok(text) => {
                        *total += size;
                        out.files.push(NoteFile { path, text });
                    }
                    Err(_) => out.skipped.push(Skipped { path, reason: "unreadable" }),
                }
            }
        }
    }
}

/// An existing note's real path, or None if it is outside the vault, off limits, or behind a symlink.
pub fn resolve(root: &Path, rel: &str) -> Option<PathBuf> {
    if !is_markdown(rel) || rel.contains(['\\', '\0']) {
        return None;
    }
    let mut path = root.canonicalize().ok()?;
    for part in Path::new(rel).components() {
        let Component::Normal(name) = part else { return None };
        if off_limits(name.to_str()?) {
            return None;
        }
        path.push(name);
        if fs::symlink_metadata(&path).ok()?.file_type().is_symlink() {
            return None;
        }
    }
    path.is_file().then_some(path)
}

/// `Inbox/<name>.md`, where the name is lowercase letters, digits and dashes (the page's INBOX_PATH).
fn inbox_name(rel: &str) -> Option<&str> {
    let name = rel.strip_prefix("Inbox/")?;
    let stem = name.strip_suffix(".md")?;
    let ok = !stem.is_empty()
        && stem.len() <= 80
        && !stem.starts_with('-')
        && stem.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    ok.then_some(name)
}

/// Create a new Inbox note. Ok(false): that file already exists, and nothing was written.
pub fn write_new(root: &Path, rel: &str, text: &str) -> Result<bool, String> {
    let name = inbox_name(rel).ok_or("not an Inbox note")?;
    if text.chars().count() > MAX_NOTE_CHARS {
        return Err("note too long".into());
    }
    let inbox = root.join("Inbox");
    match fs::symlink_metadata(&inbox) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => return Err("Inbox is not a plain folder".into()),
        Err(_) => fs::create_dir(&inbox).map_err(|e| e.to_string())?,
    }
    let path = inbox.join(name);
    // create_new refuses anything already there, symlinks included.
    let mut file = match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        Err(e) => return Err(e.to_string()),
    };
    if let Err(e) = file.write_all(text.as_bytes()).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&path); // ours, and incomplete
        return Err(e.to_string());
    }
    Ok(true)
}

/// Remove an Inbox note, only if its text is still exactly `expected`.
pub fn remove_unchanged(root: &Path, rel: &str, expected: &str) -> bool {
    if inbox_name(rel).is_none() {
        return false;
    }
    let Some(path) = resolve(root, rel) else { return false };
    fs::read_to_string(&path).is_ok_and(|t| t == expected) && fs::remove_file(&path).is_ok()
}

/// Obsidian's link for a file: everything but unreserved characters is percent-encoded.
fn obsidian_url(path: &Path) -> Option<String> {
    let mut url = String::from("obsidian://open?path=");
    for b in path.to_str()?.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            url.push(b as char);
        } else {
            url.push_str(&format!("%{b:02X}"));
        }
    }
    Some(url)
}

// ── the chosen folder ────────────────────────────────────────────────────────

pub fn root() -> Option<PathBuf> {
    ROOT.lock().ok()?.clone()
}

fn config(app: &AppHandle) -> Option<PathBuf> {
    match std::env::var_os("MOTE_VAULT_CONFIG") {
        Some(p) => Some(p.into()),
        None => config_file(app, "notes-folder"),
    }
}

/// A file in the app's config folder. MOTE_VAULT_CONFIG (the self-test, development) moves them all beside
/// that stand-in, so a test never touches the owner's.
pub fn config_file(app: &AppHandle, name: &str) -> Option<PathBuf> {
    match std::env::var_os("MOTE_VAULT_CONFIG") {
        Some(p) => Some(Path::new(&p).parent()?.join(name)),
        None => Some(app.path().app_config_dir().ok()?.join(name)),
    }
}

/// Remember the folder from last time, if it is still there.
pub fn restore(app: &AppHandle) {
    let saved = config(app).and_then(|p| fs::read_to_string(p).ok());
    if let (Some(path), Ok(mut root)) = (saved, ROOT.lock()) {
        *root = Path::new(path.trim_end_matches('\n')).canonicalize().ok().filter(|p| p.is_dir());
    }
}

pub fn choose(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    let home = app.path().home_dir().ok().and_then(|h| h.canonicalize().ok());
    // The whole disk or home folder is never what's meant, and would expose far more than notes.
    if folder.parent().is_none() || home.is_some_and(|h| h.starts_with(&folder)) {
        return Err("Choose a folder just for notes, not your whole home folder or disk.".into());
    }
    let file = config(app).ok_or("no config folder")?;
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&file, folder.to_str().ok_or("that folder's name can't be saved")?).map_err(|e| e.to_string())?;
    stop();
    *ROOT.lock().map_err(|_| "busy")? = Some(folder);
    tell_page(app);
    Ok(())
}

pub fn forget(app: &AppHandle) {
    stop();
    if let Some(p) = config(app) {
        let _ = fs::remove_file(p);
    }
    if let Ok(mut r) = ROOT.lock() {
        *r = None;
    }
    tell_page(app);
}

/// The notes may have changed (or the folder has): the page reads them again if Mote is out.
fn tell_page(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(super::MOTE) {
        let _ = w.eval("window.__swarmDesktop && window.__swarmDesktop.notesChanged()");
    }
}

// ── watching ────────────────────────────────────────────────────────────────

pub fn stop() {
    CHANGES.fetch_add(1, Ordering::Relaxed);
    let old = WATCHER.lock().ok().and_then(|mut w| w.take());
    drop(old);
}

pub fn watching() -> bool {
    WATCHER.lock().map(|w| w.is_some()).unwrap_or(false)
}

fn start(app: &AppHandle) -> Result<(), String> {
    let root = root().ok_or("no notes folder")?;
    let app = app.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        // Reading the notes ourselves isn't a change.
        if matches!(event.kind, notify::EventKind::Access(_)) {
            return;
        }
        let mine = CHANGES.fetch_add(1, Ordering::Relaxed) + 1;
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(SETTLE);
            if CHANGES.load(Ordering::Relaxed) == mine {
                tell_page(&app);
            }
        });
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *WATCHER.lock().map_err(|_| "busy")? = Some(watcher);
    Ok(())
}

// ── what the companion page may ask ─────────────────────────────────────────

fn root_for(window: &WebviewWindow) -> Result<PathBuf, String> {
    if window.label() != super::MOTE {
        return Err("not allowed".into());
    }
    root().ok_or_else(|| "no notes folder".into())
}

/// Every note, or null when no folder is chosen.
#[tauri::command(async)]
pub fn vault_read(window: WebviewWindow) -> Result<Option<Contents>, String> {
    if window.label() != super::MOTE {
        return Err("not allowed".into());
    }
    root().map(|r| read_all(&r).map_err(|e| e.to_string())).transpose()
}

#[tauri::command(async)]
pub fn vault_write(window: WebviewWindow, path: String, text: String) -> Result<&'static str, String> {
    let root = root_for(&window)?;
    Ok(if write_new(&root, &path, &text)? { "saved" } else { "duplicate" })
}

#[tauri::command(async)]
pub fn vault_remove(window: WebviewWindow, path: String, expected: String) -> Result<bool, String> {
    Ok(remove_unchanged(&root_for(&window)?, &path, &expected))
}

#[tauri::command(async)]
pub fn vault_open(window: WebviewWindow, path: String) -> Result<bool, String> {
    let root = root_for(&window)?;
    let Some(url) = resolve(&root, &path).as_deref().and_then(obsidian_url) else { return Ok(false) };
    let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
    let status = std::process::Command::new(opener).arg(url).status().map_err(|e| e.to_string())?;
    Ok(status.success())
}

#[tauri::command(async)]
pub fn vault_watch(window: WebviewWindow, on: bool) -> Result<(), String> {
    if !on {
        stop();
    } else if !watching() {
        // Already watching is fine: the page asks before every read, and choosing a folder stops the old watch.
        root_for(&window)?;
        start(window.app_handle())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Self {
            let p = std::env::temp_dir().join(format!("mote-vault-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(p.join("vault")).unwrap();
            Temp(p.canonicalize().unwrap())
        }
        fn vault(&self) -> PathBuf {
            self.0.join("vault")
        }
        fn put(&self, rel: &str, text: &str) {
            let p = self.0.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, text).unwrap();
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_markdown_only_and_never_private_hidden_or_linked() {
        let t = Temp::new("read");
        t.put("vault/a.md", "A");
        t.put("vault/Projects/b.md", "B");
        t.put("vault/photo.png", "x");
        t.put("vault/Private/secret.md", "no");
        t.put("vault/Projects/private/secret.md", "no");
        t.put("vault/.obsidian/x.md", "no");
        t.put("vault/big.md", &"x".repeat(100_001));
        t.put("outside/c.md", "no");
        std::os::unix::fs::symlink(t.0.join("outside"), t.vault().join("linked")).unwrap();
        std::os::unix::fs::symlink(t.0.join("outside/c.md"), t.vault().join("c.md")).unwrap();
        let got = read_all(&t.vault()).unwrap();
        let paths: Vec<_> = got.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["Projects/b.md", "a.md"]);
        assert_eq!(got.skipped.len(), 1);
        assert!(read_all(&t.0.join("missing")).is_err());
    }

    #[test]
    fn resolves_only_notes_inside_the_vault() {
        let t = Temp::new("resolve");
        t.put("vault/Projects/b.md", "B");
        t.put("vault/Private/s.md", "no");
        t.put("outside/c.md", "no");
        std::os::unix::fs::symlink(t.0.join("outside"), t.vault().join("linked")).unwrap();
        assert!(resolve(&t.vault(), "Projects/b.md").is_some());
        let absolute = t.0.join("outside/c.md");
        for bad in ["../outside/c.md", "Projects/../../outside/c.md", "linked/c.md", "Private/s.md", "Projects", "nope.md", absolute.to_str().unwrap()] {
            assert!(resolve(&t.vault(), bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn writes_new_inbox_notes_only() {
        let t = Temp::new("write");
        let v = t.vault();
        assert_eq!(write_new(&v, "Inbox/note-1.md", "one"), Ok(true));
        assert_eq!(write_new(&v, "Inbox/note-1.md", "two"), Ok(false));
        assert_eq!(fs::read_to_string(v.join("Inbox/note-1.md")).unwrap(), "one");
        for bad in ["note.md", "Inbox/../x.md", "Inbox/a/b.md", "Inbox/A.md", "Inbox/.md", "Inbox/x.txt", "/Inbox/x.md", "Projects/x.md"] {
            assert!(write_new(&v, bad, "x").is_err(), "{bad}");
        }
        assert!(write_new(&v, "Inbox/long.md", &"x".repeat(MAX_NOTE_CHARS + 1)).is_err());
        // An existing symlink is never written through.
        t.put("outside/c.md", "safe");
        std::os::unix::fs::symlink(t.0.join("outside/c.md"), v.join("Inbox/link.md")).unwrap();
        assert_eq!(write_new(&v, "Inbox/link.md", "bad"), Ok(false));
        assert!(!remove_unchanged(&v, "Inbox/link.md", "safe"));
        assert_eq!(fs::read_to_string(t.0.join("outside/c.md")).unwrap(), "safe");
    }

    #[test]
    fn refuses_a_linked_inbox() {
        let t = Temp::new("linked-inbox");
        fs::create_dir_all(t.0.join("outside")).unwrap();
        std::os::unix::fs::symlink(t.0.join("outside"), t.vault().join("Inbox")).unwrap();
        assert!(write_new(&t.vault(), "Inbox/x.md", "x").is_err());
        assert_eq!(fs::read_dir(t.0.join("outside")).unwrap().count(), 0);
    }

    #[test]
    fn undo_removes_only_an_unchanged_note() {
        let t = Temp::new("undo");
        let v = t.vault();
        write_new(&v, "Inbox/n.md", "mine").unwrap();
        assert!(!remove_unchanged(&v, "Inbox/n.md", "other"));
        assert!(remove_unchanged(&v, "Inbox/n.md", "mine"));
        t.put("vault/Projects/b.md", "B");
        assert!(!remove_unchanged(&v, "Projects/b.md", "B"));
    }

    #[test]
    fn encodes_obsidian_links() {
        assert_eq!(obsidian_url(Path::new("/a b/é&x.md")).unwrap(), "obsidian://open?path=%2Fa%20b%2F%C3%A9%26x.md");
    }
}
