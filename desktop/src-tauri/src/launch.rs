// What Mote may open (U2, docs/ASSISTANT.md): a list the owner writes, in a plain text file in the app's
// config folder. Nothing else can be opened. The page sees names only and asks by name; the targets stay
// here. Targets are apps, websites and folders: never files, scripts or commands with arguments.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewWindow};

const MAX_ENTRIES: usize = 100;

const TEMPLATE: &str = "\
# What Mote can open. One per line:  name = target
# Then say \"open\" and the name. Save this file and it takes effect at once.
# Lines starting with # are ignored: remove the # to use one.
#
# An app:                    Music = Music
# A website:                 GitHub = https://github.com
# A folder:                  Downloads = ~/Downloads
# A folder in a certain app: My project = ~/Projects/my-project with Visual Studio Code

Obsidian = Obsidian
";

#[derive(Debug, PartialEq)]
enum Target {
    App(String),
    Site(String),
    Folder { path: PathBuf, with: Option<String> },
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    name: String,
    kind: &'static str,
}

fn app_name(s: &str) -> Option<String> {
    let ok = !s.is_empty() && s.len() <= 80 && !s.starts_with('-') && !s.contains(['/', '\\', '\0']);
    ok.then(|| s.to_string())
}

fn target(s: &str, home: &Path) -> Option<Target> {
    if s.starts_with("https://") || s.starts_with("http://") {
        let plain = s.len() <= 2000 && !s.contains(|c: char| c.is_whitespace() || c.is_control());
        return plain.then(|| Target::Site(s.to_string()));
    }
    if s.starts_with('/') || s.starts_with("~/") {
        let (path, with) = match s.rsplit_once(" with ") {
            Some((p, app)) => (p.trim(), Some(app_name(app.trim())?)),
            None => (s, None),
        };
        let path = path.strip_prefix("~/").map_or_else(|| PathBuf::from(path), |rest| home.join(rest));
        return Some(Target::Folder { path, with });
    }
    app_name(s).map(Target::App)
}

/// Lines that don't read as `name = target` are left out; the first of a repeated name wins.
fn parse(text: &str, home: &Path) -> Vec<(String, Target)> {
    let mut out: Vec<(String, Target)> = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        let Some((name, to)) = line.split_once('=') else { continue };
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 40 || name.contains(char::is_control) {
            continue;
        }
        let Some(to) = target(to.trim(), home) else { continue };
        if out.len() < MAX_ENTRIES && !out.iter().any(|(n, _)| n.eq_ignore_ascii_case(name)) {
            out.push((name.to_string(), to));
        }
    }
    out
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    super::vault::config_file(app, "can-open.txt")
}

fn entries(app: &AppHandle) -> Vec<(String, Target)> {
    let text = file(app).and_then(|p| fs::read_to_string(p).ok()).unwrap_or_else(|| TEMPLATE.into());
    parse(&text, &app.path().home_dir().unwrap_or_default())
}

pub fn count(app: &AppHandle) -> usize {
    entries(app).len()
}

/// Open the list in the owner's text editor, writing the starter one first if there is none.
pub fn edit(app: &AppHandle) {
    let Some(path) = file(app) else { return };
    if !path.exists() {
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(&path, TEMPLATE);
    }
    let mut cmd = if cfg!(target_os = "macos") { Command::new("/usr/bin/open") } else { Command::new("xdg-open") };
    if cfg!(target_os = "macos") {
        cmd.arg("-t");
    }
    let _ = cmd.arg(path).status();
}

/// Linux: where installed apps' desktop files are (XDG data folders), most personal first.
fn app_dirs() -> Vec<PathBuf> {
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let home = var("XDG_DATA_HOME").map(PathBuf::from).or_else(|| var("HOME").map(|h| Path::new(&h).join(".local/share")));
    let rest = var("XDG_DATA_DIRS").unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    home.into_iter().chain(rest.split(':').filter(|d| d.starts_with('/')).map(PathBuf::from)).map(|d| d.join("applications")).collect()
}

/// Linux: the desktop file id `gtk-launch` needs for an app the owner listed by name ("Obsidian" is
/// obsidian.desktop): a file named so, or else one whose Name is that, ignoring case. Hidden ones don't count.
fn desktop_id(name: &str, dirs: &[PathBuf]) -> Option<String> {
    let files: Vec<PathBuf> = dirs
        .iter()
        .filter_map(|d| fs::read_dir(d).ok())
        .flatten()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "desktop") && p.is_file())
        .collect();
    let entry = |p: &Path| -> Option<(String, String)> {
        let text = fs::read_to_string(p).ok()?;
        let mut in_entry = false;
        let (mut shown_name, mut hidden) = (None, false);
        for line in text.lines().map(str::trim) {
            if line.starts_with('[') {
                in_entry = line == "[Desktop Entry]";
            } else if in_entry {
                if let Some(n) = line.strip_prefix("Name=") {
                    shown_name.get_or_insert_with(|| n.trim().to_string());
                }
                hidden |= line == "Hidden=true";
            }
        }
        let id = p.file_stem()?.to_str()?.to_string();
        (!hidden).then(|| (id, shown_name.unwrap_or_default()))
    };
    let all: Vec<(String, String)> = files.iter().filter_map(|p| entry(p)).collect();
    all.iter()
        .find(|(id, _)| id.eq_ignore_ascii_case(name))
        .or_else(|| all.iter().find(|(_, n)| n.eq_ignore_ascii_case(name)))
        .map(|(id, _)| id.clone())
}

/// The exact program and arguments; no shell is involved.
fn command(t: &Target) -> Result<Command, String> {
    let mac = cfg!(target_os = "macos");
    let mut c = Command::new(if mac { "/usr/bin/open" } else { "xdg-open" });
    match t {
        Target::Site(url) => {
            c.arg(url);
        }
        Target::App(name) if mac => {
            c.args(["-a", name]);
        }
        Target::App(name) => {
            c = Command::new("gtk-launch");
            c.arg(desktop_id(name, &app_dirs()).ok_or("there's no app called that here")?);
        }
        Target::Folder { path, with } => {
            // An .app is a folder too, but opening one runs it: those are listed by name instead.
            if !path.is_dir() || path.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")) {
                return Err("that folder isn't there".into());
            }
            match with {
                Some(app) if mac => {
                    c.args(["-a", app]).arg(path);
                }
                Some(app) => {
                    c = Command::new("gtk-launch");
                    c.arg(desktop_id(app, &app_dirs()).ok_or("there's no app called that here")?).arg(path);
                }
                None => {
                    c.arg(path);
                }
            }
        }
    }
    Ok(c)
}

#[tauri::command(async)]
pub fn launch_list(window: WebviewWindow) -> Vec<Entry> {
    if window.label() != super::MOTE {
        return Vec::new();
    }
    entries(window.app_handle())
        .into_iter()
        .map(|(name, t)| Entry {
            name,
            kind: match t {
                Target::App(_) => "app",
                Target::Site(_) => "site",
                Target::Folder { .. } => "folder",
            },
        })
        .collect()
}

#[tauri::command(async)]
pub fn launch_open(window: WebviewWindow, name: String) -> Result<(), String> {
    if window.label() != super::MOTE {
        return Err("not allowed".into());
    }
    let all = entries(window.app_handle());
    let (_, t) = all.iter().find(|(n, _)| *n == name).ok_or("not on the list")?;
    let out = command(t)?.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err("the system couldn't open it".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_list_and_drops_what_it_should_not_open() {
        let home = Path::new("/home/me");
        let got = parse(
            "# no\nMusic = Music\nGitHub = https://github.com/a?b=c\nProj = ~/p x with Visual Studio Code\nmusic = Other\n\
             bad\n= x\nflag = -a\nrel = ../x\njs = javascript:alert(1)/x\nspace = https://a b\nDL = /tmp",
            home,
        );
        let names: Vec<_> = got.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["Music", "GitHub", "Proj", "DL"]);
        assert_eq!(got[1].1, Target::Site("https://github.com/a?b=c".into()));
        assert_eq!(got[2].1, Target::Folder { path: "/home/me/p x".into(), with: Some("Visual Studio Code".into()) });
        assert_eq!(parse(TEMPLATE, home).len(), 1);
    }

    #[test]
    fn opens_folders_only_never_files_or_app_bundles() {
        let dir = std::env::temp_dir().join(format!("mote-launch-{}", std::process::id()));
        fs::create_dir_all(dir.join("X.app")).unwrap();
        fs::write(dir.join("run.command"), "echo").unwrap();
        let folder = |p: PathBuf| command(&Target::Folder { path: p, with: None });
        assert!(folder(dir.clone()).is_ok());
        assert!(folder(dir.join("run.command")).is_err());
        assert!(folder(dir.join("X.app")).is_err());
        assert!(folder(dir.join("missing")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_linux_apps_by_file_or_shown_name() {
        let dir = std::env::temp_dir().join(format!("mote-apps-{}", std::process::id()));
        let (a, b) = (dir.join("a"), dir.join("b"));
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("obsidian.desktop"), "[Desktop Entry]\nName=Obsidian\nExec=obsidian %u\n").unwrap();
        fs::write(b.join("org.gnome.Nautilus.desktop"), "[Desktop Entry]\nName=Files\n[Desktop Action new]\nName=New Window\n").unwrap();
        fs::write(b.join("code.desktop"), "[Desktop Entry]\nName=Visual Studio Code\n").unwrap();
        fs::write(b.join("gone.desktop"), "[Desktop Entry]\nName=Gone\nHidden=true\n").unwrap();
        fs::write(b.join("notes.txt"), "Name=Notes").unwrap();
        let dirs = [a, b, dir.join("missing")];
        assert_eq!(desktop_id("Obsidian", &dirs).as_deref(), Some("obsidian"));
        assert_eq!(desktop_id("files", &dirs).as_deref(), Some("org.gnome.Nautilus"));
        assert_eq!(desktop_id("Visual Studio Code", &dirs).as_deref(), Some("code"));
        for none in ["New Window", "Gone", "Notes", "Terminal"] {
            assert_eq!(desktop_id(none, &dirs), None, "{none}");
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
