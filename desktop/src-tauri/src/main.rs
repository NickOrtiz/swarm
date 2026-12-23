// Swarm's menu bar app (M9.1, docs/DESKTOP.md): Mote lives behind its mark in the menu bar and, when
// summoned, comes out onto a transparent layer over the screen.
//
// This is the desktop host adapter's native side. It owns the window, the menu bar item, the global
// shortcuts and the cursor; the companion page (src/companion, with src/hosts/desktop/bridge.ts) owns
// Mote. They exchange plain facts and commands only:
//   shell → page   window.__swarmDesktop.cursor(x, y) and .command(name)
//   page → shell   set_over_mote(over) and companion_status(status)
//   ears           page → shell ears_start(session, interim) / ears_stop(); shell → page
//                  window.__swarmEars(event) with what the on-device recognizer heard (macOS: ears/)
//
// Click-through: Tauri's is all or nothing, so while Mote is out the shell reports the cursor about
// 30 times a second and the page says whether it is over Mote; the window takes clicks only then.
// Dismissed or stopped, the window is hidden and nothing is reported.
//
// On Linux with layer shell (Hyprland; L1 spike, docs/spikes/LINUX.md) the overlay is a layer surface
// instead, and click-through uses its input region, set from rectangles the page reports
// (`set_input_region`, `?clicks=region`). No cursor polling there.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod channel;
mod clipboard;
mod devices;
mod ears;
mod environment;
mod events;
mod idle;
mod launch;
mod link;
mod reminders;
mod vault;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

// (Its tests run on macOS too.)
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod control;
#[cfg(target_os = "linux")]
mod hyprland;
#[cfg(target_os = "linux")]
mod lock;
#[cfg(target_os = "linux")]
mod wayland;

const MOTE: &str = "mote";
const HABITAT: &str = "habitat";
const DEVICES: &str = "devices";
/// The page's dismiss settles in 600 ms; hide the window just after.
const HIDE_AFTER: Duration = Duration::from_millis(650);

/// What the menu shows, as the page reports it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Status {
    summoned: bool,
    stopped: bool,
    wander: bool,
    /// Quiet mode: company without initiative or sound.
    #[serde(default)]
    quiet: bool,
    /// Perching on window edges (M9.2).
    #[serde(default)]
    perch: bool,
    voice: bool,
    captions: bool,
    /// The row of buttons above Mote.
    #[serde(default)]
    buttons: bool,
    /// Ears are turned on (the owner's setting) and whether they are listening right now.
    #[serde(default)]
    ears: bool,
    #[serde(default)]
    listening: bool,
}

struct Shell {
    status: Mutex<Status>,
    toggle: MenuItem<Wry>,
    wander: CheckMenuItem<Wry>,
    quiet: CheckMenuItem<Wry>,
    perch: CheckMenuItem<Wry>,
    voice: CheckMenuItem<Wry>,
    captions: CheckMenuItem<Wry>,
    buttons: CheckMenuItem<Wry>,
    ears: CheckMenuItem<Wry>,
    notes: MenuItem<Wry>,
    forget_notes: MenuItem<Wry>,
    claude_code: CheckMenuItem<Wry>,
}

/// Whether the overlay is showing (cursor reports run only then).
static SHOWN: AtomicBool = AtomicBool::new(false);
/// Whether the window currently takes clicks (the pointer is over Mote).
static TAKING_CLICKS: AtomicBool = AtomicBool::new(false);
/// Whether click-through uses the surface's input region (Linux layer shell) instead of cursor polling.
static REGION_CLICKS: AtomicBool = AtomicBool::new(false);
/// Whether the session is locked (Linux: Hyprland's lock notifier). The overlay stays hidden, and so
/// draws nothing, until it unlocks.
static LOCKED: AtomicBool = AtomicBool::new(false);
/// The input region the page sent last, put back when the overlay shows again (the page sends it only
/// when it changes, so after a lock it wouldn't send it again).
#[cfg(target_os = "linux")]
static LAST_REGION: Mutex<Vec<wayland::InputRect>> = Mutex::new(Vec::new());

/// The companion page, see-through, told it is in the desktop shell, starting tucked away.
fn companion_url() -> WebviewUrl {
    let query = if REGION_CLICKS.load(Ordering::Relaxed) {
        "companion.html?transparent&desktop&dismissed&clicks=region"
    } else {
        "companion.html?transparent&desktop&dismissed"
    };
    // MOTE_QUERY adds page options for measuring (e.g. "&wander=0&awake&renderer=canvas"); letters,
    // digits and & = _ - . only.
    let extra: String = std::env::var("MOTE_QUERY")
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "&=_-.".contains(*c))
        .collect();
    if cfg!(debug_assertions) {
        WebviewUrl::External(format!("http://127.0.0.1:5173/{query}{extra}").parse().expect("dev URL"))
    } else {
        WebviewUrl::CustomProtocol(format!("tauri://localhost/{query}{extra}").parse().expect("app URL"))
    }
}

fn habitat_url() -> WebviewUrl {
    if cfg!(debug_assertions) {
        WebviewUrl::External("http://127.0.0.1:5173/".parse().expect("dev URL"))
    } else {
        WebviewUrl::App("index.html".into())
    }
}

/// Mote's mark for the menu bar or tray. On macOS it is a template image (black, tinted by the system);
/// Linux trays don't tint, so there it is drawn light, for dark bars like Waybar's.
fn tray_icon() -> tauri::image::Image<'static> {
    let icon = tauri::include_image!("icons/tray.png");
    if cfg!(target_os = "macos") {
        return icon;
    }
    let mut rgba = icon.rgba().to_vec();
    for px in rgba.chunks_exact_mut(4) {
        px[0] = 0xF2;
        px[1] = 0xF4;
        px[2] = 0xFF;
    }
    tauri::image::Image::new_owned(rgba, icon.width(), icon.height())
}

fn mote(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MOTE)
}

/// Send the page a command (only names from a fixed list; never text from anywhere else).
fn command(app: &AppHandle, name: &'static str) {
    if let Some(w) = mote(app) {
        let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.command('{name}')"));
    }
}

fn show(app: &AppHandle) {
    if LOCKED.load(Ordering::Relaxed) {
        return;
    }
    if let Some(w) = mote(app) {
        let _ = w.show();
        SHOWN.store(true, Ordering::Relaxed);
        #[cfg(target_os = "linux")]
        if REGION_CLICKS.load(Ordering::Relaxed) {
            let rects = LAST_REGION.lock().map(|r| r.clone()).unwrap_or_default();
            wayland::set_input_region(&w, rects);
        }
    }
}

/// The session locked or unlocked. Locked: the overlay hides, so WebKit marks the page hidden and its
/// loop stops drawing (src/hosts/browser/loop.ts); Mote stays summoned. Unlocked: it shows again if
/// Mote is out and not stopped.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn screen_locked(app: &AppHandle, locked: bool) {
    if std::env::var("MOTE_SELFTEST").is_ok() {
        println!("LOCK {}", if locked { "locked" } else { "unlocked" });
    }
    LOCKED.store(locked, Ordering::Relaxed);
    #[cfg(target_os = "linux")]
    {
        let status = app.state::<Shell>().status.lock().map(|s| *s).unwrap_or_default();
        control::changed(&status, locked);
    }
    if locked {
        hide(app);
        return;
    }
    let status = app.state::<Shell>().status.lock().map(|s| *s).unwrap_or_default();
    if status.summoned && !status.stopped {
        show(app);
    }
}

fn hide(app: &AppHandle) {
    SHOWN.store(false, Ordering::Relaxed);
    environment::stop(); // no window rectangles while Mote is away
    if let Some(w) = mote(app) {
        TAKING_CLICKS.store(false, Ordering::Relaxed);
        if REGION_CLICKS.load(Ordering::Relaxed) {
            #[cfg(target_os = "linux")]
            wayland::set_input_region(&w, Vec::new());
        } else {
            let _ = w.set_ignore_cursor_events(true);
        }
        let _ = w.hide();
    }
}

fn summon(app: &AppHandle) {
    show(app);
    command(app, "summon");
}

fn toggle(app: &AppHandle) {
    let summoned = app.state::<Shell>().status.lock().map(|s| s.summoned).unwrap_or(false);
    if summoned {
        command(app, "dismiss");
    } else {
        summon(app);
    }
}

/// Everything stops at once, and the overlay goes away without waiting for the page.
fn privacy_stop(app: &AppHandle) {
    ears::stop(); // the microphone closes now, not when the page gets round to it
    environment::stop();
    vault::stop();
    link::stop();
    command(app, "privacy-stop");
    hide(app);
}

/// Bring Mote out with the Ask box open and the keyboard in it.
fn ask(app: &AppHandle) {
    summon(app);
    if let Some(w) = mote(app) {
        let _ = w.set_focus();
    }
    command(app, "ask");
}

/// Listen for Claude Code, or stop. The check mark follows what actually happened.
fn hear_claude_code(app: &AppHandle, on: bool) {
    if let Err(why) = events::set(app, on) {
        app.dialog().message(format!("Mote can't listen for Claude Code: {why}.")).title("Claude Code").kind(MessageDialogKind::Warning).show(|_| {});
    }
    let _ = app.state::<Shell>().claude_code.set_checked(events::on());
}

/// Reminders are due: Mote comes out (without taking the keyboard) and the page shows them. Not during
/// privacy stop or while the screen is locked; they wait. Shared between devices, the page decides where
/// they're shown (docs/TRAVEL.md, "Reminders"): Mote may be elsewhere, or this screen locked behind you.
fn show_reminders(app: &AppHandle, due: serde_json::Value) -> bool {
    let status = app.state::<Shell>().status.lock().map(|s| *s).unwrap_or_default();
    let shared = link::shares_reminders();
    if status.stopped || (LOCKED.load(Ordering::Relaxed) && !shared) {
        return false;
    }
    if !status.summoned && !shared {
        summon(app);
    }
    if let Some(w) = mote(app) {
        let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.remindersDue({due},{shared})"));
    }
    true
}

/// The notes items in the menu: which folder, and whether there is one to forget.
fn show_notes_folder(app: &AppHandle) {
    let name = vault::root().and_then(|r| r.file_name().map(|n| n.to_string_lossy().into_owned()));
    let shell = app.state::<Shell>();
    let _ = shell.forget_notes.set_enabled(name.is_some());
    let _ = shell.notes.set_text(match name {
        Some(n) => format!("Notes folder: {n}…"),
        None => "Choose notes folder…".into(),
    });
}

fn choose_notes_folder(app: &AppHandle) {
    let handle = app.clone();
    app.dialog().file().set_title("Choose the folder of notes Mote may read").pick_folder(move |picked| {
        let Some(folder) = picked.and_then(|p| p.into_path().ok()) else { return };
        match vault::choose(&handle, &folder) {
            Ok(()) => show_notes_folder(&handle),
            Err(why) => handle.dialog().message(why).title("Notes folder").kind(MessageDialogKind::Warning).show(|_| {}),
        }
    });
}

/// Everything Mote can access, as it is right now (docs/ASSISTANT.md, "What Mote can access").
fn access_report(app: &AppHandle) -> String {
    let s = app.state::<Shell>().status.lock().map(|s| *s).unwrap_or_default();
    let on = |on: bool, now: bool| if now { "in use now" } else if on { "on, while Mote is out" } else { "off" };
    let notes = match vault::root() {
        Some(r) => format!(
            "{}\n   Reads its Markdown notes, except folders named Private. Adds new notes to Inbox; never edits yours.\n   Watching for changes: {}",
            r.display(),
            if vault::watching() { "yes" } else { "no (only while Mote is out)" }
        ),
        None => "none chosen".into(),
    };
    format!(
        "Notes folder: {notes}\n\n\
         Microphone and speech (on this computer only): {}\n\n\
         Window positions, no titles or app names: {}\n\n\
         Cursor position, for clicks: {}\n\n\
         Can open: {} thing(s) on your list (menu → Edit what Mote can open…)\n\n\
         Reminders kept on this computer: {}\n\n\
         Clipboard: read only when you ask Mote to save it\n\n\
         Claude Code on this computer (only that something started, finished or needs you): {}\n\n\
         Your other devices, over Tailscale (where Mote is, and messages you give it): {}\n\n\
         Claude Code updates between your devices (what happened and the project folder's name): {}\n\n\
         Reminders told on your other devices (the text of one that's due): {}\n\n\
         How long since you used this computer (to travel on its own; your other devices hear only \"recently\" or not): {}\n\n\
         {}\
         Network: Wikipedia and GitHub releases, only if you turned on research or “what's new”.\n\n\
         Privacy stop ends all of it at once.",
        on(s.ears, s.listening),
        on(s.perch, environment::running()),
        if SHOWN.load(Ordering::Relaxed) && !REGION_CLICKS.load(Ordering::Relaxed) { "in use now" } else { "not in use" },
        launch::count(app),
        reminders::count(),
        if events::on() { "listening" } else { "off" },
        link::report(),
        link::report_news(),
        link::report_reminders(),
        link::report_idle(),
        control_report(app),
    )
}

/// Linux: the control socket that key bindings and Waybar use (`mote`, L2).
fn control_report(app: &AppHandle) -> String {
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    #[cfg(target_os = "linux")]
    {
        if let Some(p) = events::dir(app).map(|d| channel::socket(&d)).filter(|p| p.exists()) {
            return format!(
                "Control socket, for key bindings and Waybar: {}\n   Only you can use it. It takes Mote's own commands (summon, dismiss, privacy stop…), nothing else.\n\n",
                p.display()
            );
        }
    }
    String::new()
}

/// What answers `mote`'s commands (L2).
#[cfg(target_os = "linux")]
fn commands(app: &AppHandle) -> impl Fn(&str, std::os::unix::net::UnixStream) -> std::io::Result<()> + Send + 'static {
    let acts = app.clone();
    let reads = app.clone();
    control::start(
        move |action| {
            let h = acts.clone();
            let _ = acts.run_on_main_thread(move || run_control(&h, action));
        },
        move || (reads.state::<Shell>().status.lock().map(|s| *s).unwrap_or_default(), LOCKED.load(Ordering::Relaxed)),
    )
}

/// A command from the control socket, run as the tray menu would run it.
#[cfg(target_os = "linux")]
fn run_control(app: &AppHandle, action: control::Action) {
    match action {
        control::Action::Toggle => toggle(app),
        control::Action::Summon => summon(app),
        control::Action::Dismiss => command(app, "dismiss"),
        control::Action::Ask => ask(app),
        control::Action::PrivacyStop => privacy_stop(app),
        control::Action::Page(name) => command(app, name),
    }
}

/// Pairing and the other devices (docs/TRAVEL.md).
fn open_devices(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(DEVICES) {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let url = if cfg!(debug_assertions) { WebviewUrl::External("http://127.0.0.1:5173/devices.html".parse().expect("dev URL")) } else { WebviewUrl::App("devices.html".into()) };
    let _ = WebviewWindowBuilder::new(app, DEVICES, url).title("Mote's devices").inner_size(520.0, 840.0).center().focused(true).build();
}

fn open_habitat(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(HABITAT) {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let _ = WebviewWindowBuilder::new(app, HABITAT, habitat_url())
        .title("Swarm — Habitat")
        .inner_size(1280.0, 820.0)
        .center()
        .focused(true)
        .build();
}

#[tauri::command]
fn set_over_mote(window: WebviewWindow, over: bool) {
    if window.label() != MOTE || REGION_CLICKS.load(Ordering::Relaxed) {
        return;
    }
    let over = over && SHOWN.load(Ordering::Relaxed);
    if TAKING_CLICKS.swap(over, Ordering::Relaxed) != over {
        let _ = window.set_ignore_cursor_events(!over);
    }
}

/// Region mode (Linux layer shell): only these rectangles take clicks. Ignored while hidden.
#[cfg(target_os = "linux")]
#[tauri::command]
fn set_input_region(window: WebviewWindow, rects: Vec<wayland::InputRect>) {
    if window.label() != MOTE || !REGION_CLICKS.load(Ordering::Relaxed) {
        return;
    }
    if let Ok(mut last) = LAST_REGION.lock() {
        *last = rects.clone();
    }
    let rects = if SHOWN.load(Ordering::Relaxed) { rects } else { Vec::new() };
    if std::env::var("MOTE_SELFTEST").is_ok() {
        println!("REGION {} rect(s)", rects.len());
    }
    wayland::set_input_region(&window, rects);
}

/// Elsewhere the page never sends it (cursor mode); declared so the handler list is the same.
#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn set_input_region() {}

#[tauri::command]
fn companion_status(app: AppHandle, status: Status) {
    if std::env::var("MOTE_SELFTEST").is_ok() {
        println!("STATUS {}", serde_json::to_string(&status).unwrap_or_default());
    }
    let shell = app.state::<Shell>();
    if let Ok(mut s) = shell.status.lock() {
        *s = status;
    }
    let _ = shell.toggle.set_text(match (status.summoned, status.stopped) {
        (true, _) => "Dismiss Mote",
        (false, true) => "Resume and summon Mote",
        (false, false) => "Summon Mote",
    });
    let _ = shell.wander.set_checked(status.wander);
    let _ = shell.quiet.set_checked(status.quiet);
    let _ = shell.perch.set_checked(status.perch);
    let _ = shell.voice.set_checked(status.voice);
    let _ = shell.captions.set_checked(status.captions);
    let _ = shell.buttons.set_checked(status.buttons);
    let _ = shell.ears.set_checked(status.ears);
    let _ = shell.ears.set_text(match (ears::AVAILABLE, status.ears, status.listening) {
        (false, _, _) => "Answer to its name (needs macOS for now)",
        (true, true, true) => "Answer to its name: listening",
        (true, true, false) => "Answer to its name (when Mote is out)",
        (true, false, _) => "Answer to its name",
    });
    reminders::page_ready();
    link::follow(&app, status.stopped);
    #[cfg(target_os = "linux")]
    {
        control::changed(&status, LOCKED.load(Ordering::Relaxed));
    }
    if status.summoned {
        show(&app);
    } else if status.stopped {
        hide(&app);
    } else {
        // Dismissed from the page (its Hide button): let it settle, then hide if it is still away.
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(HIDE_AFTER);
            let still_away = app.state::<Shell>().status.lock().map(|s| !s.summoned).unwrap_or(true);
            if still_away {
                hide(&app);
            }
        });
    }
}

fn main() {
    let toggle_key = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::KeyM);
    let ask_key = Shortcut::new(Some(Modifiers::SUPER | Modifiers::CONTROL), Code::KeyM);
    let stop_key = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT | Modifiers::ALT), Code::KeyM);

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if *shortcut == stop_key {
                        privacy_stop(app);
                    } else if *shortcut == toggle_key {
                        toggle(app);
                    } else if *shortcut == ask_key {
                        ask(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![set_over_mote, set_input_region, companion_status, ears::ears_start, ears::ears_stop, environment::environment_watch, vault::vault_read, vault::vault_write, vault::vault_remove, vault::vault_open, vault::vault_watch, launch::launch_list, launch::launch_open, reminders::reminder_add, reminders::reminder_list, reminders::reminder_remove, clipboard::clipboard_text, link::travel_send, link::travel_save, link::travel_saved, link::devices_state, link::devices_on, link::devices_own, link::devices_news, link::devices_reminders, link::devices_code, link::devices_ask, link::devices_rename, link::devices_forget])
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // menu bar only, no Dock icon

            vault::restore(app.handle());

            // Linux with layer shell: the overlay becomes a layer surface (sized by its anchors, not here).
            #[cfg(target_os = "linux")]
            REGION_CLICKS.store(wayland::supported(), Ordering::Relaxed);

            // The overlay: the primary display's work area (below the menu bar), hidden until summoned.
            // Wayland has no primary display; fall back to any (layer shell ignores the size anyway).
            let monitor = match app.primary_monitor()? {
                Some(m) => m,
                None => app.available_monitors()?.into_iter().next().ok_or("no display")?,
            };
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            let builder = WebviewWindowBuilder::new(app, MOTE, companion_url())
                .title("Mote")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible_on_all_workspaces(true)
                .focused(false)
                .visible(false);
            // A layer surface is placed and sized by its anchors; a fixed size here would override them.
            let builder = if REGION_CLICKS.load(Ordering::Relaxed) {
                builder
            } else {
                builder
                    .resizable(false)
                    .position(area.position.x as f64 / scale, area.position.y as f64 / scale)
                    .inner_size(area.size.width as f64 / scale, area.size.height as f64 / scale)
            };
            let window = builder.build()?;
            if REGION_CLICKS.load(Ordering::Relaxed) {
                #[cfg(target_os = "linux")]
                {
                    wayland::make_overlay(&window)?;
                    // Stop drawing while the screen is locked.
                    let handle = app.handle().clone();
                    let watching = lock::watch(move |locked| {
                        let h = handle.clone();
                        let _ = handle.run_on_main_thread(move || screen_locked(&h, locked));
                    });
                    if !watching {
                        eprintln!("mote: no lock notifications from this compositor; Mote keeps drawing while locked");
                    }
                }
            } else {
                window.set_ignore_cursor_events(true)?;
            }

            // The menu.
            let toggle_item = MenuItem::with_id(app, "toggle", "Summon Mote", true, Some("Cmd+Shift+M"))?;
            let stop_item = MenuItem::with_id(app, "stop", "Privacy stop", true, Some("Alt+Cmd+Shift+M"))?;
            let wander_item = CheckMenuItem::with_id(app, "wander", "Wander along the top", true, true, None::<&str>)?;
            let quiet_item = CheckMenuItem::with_id(app, "quiet", "Quiet", true, false, None::<&str>)?;
            let perch_label = if environment::available() { "Perch on window edges" } else { "Perch on window edges (needs macOS or Hyprland)" };
            let perch_item = CheckMenuItem::with_id(app, "perch", perch_label, environment::available(), false, None::<&str>)?;
            let voice_item = CheckMenuItem::with_id(app, "voice", "Voice", true, true, None::<&str>)?;
            let captions_item = CheckMenuItem::with_id(app, "captions", "Captions", true, false, None::<&str>)?;
            let buttons_item = CheckMenuItem::with_id(app, "buttons", "Buttons", true, false, None::<&str>)?;
            // Ears: off until the owner turns them on; on-device only; the system's microphone dot shows while listening.
            let ears_item = CheckMenuItem::with_id(app, "ears", "Answer to its name", ears::AVAILABLE, false, None::<&str>)?;
            let ask_item = MenuItem::with_id(app, "ask", "Ask Mote…", true, Some("Ctrl+Cmd+M"))?;
            let notes_item = MenuItem::with_id(app, "notes", "Choose notes folder…", true, None::<&str>)?;
            let forget_item = MenuItem::with_id(app, "forget-notes", "Forget notes folder", false, None::<&str>)?;
            let launch_item = MenuItem::with_id(app, "can-open", "Edit what Mote can open…", true, None::<&str>)?;
            let claude_item = CheckMenuItem::with_id(app, "claude-code", "Tell me when Claude Code is done", true, false, None::<&str>)?;
            let devices_item = MenuItem::with_id(app, "devices", "Devices…", true, None::<&str>)?;
            let access_item = MenuItem::with_id(app, "access", "What Mote can access…", true, None::<&str>)?;
            let habitat_item = MenuItem::with_id(app, "habitat", "Open the Habitat", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Mote", true, Some("Cmd+Q"))?;
            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &ask_item,
                    &stop_item,
                    &PredefinedMenuItem::separator(app)?,
                    &wander_item,
                    &quiet_item,
                    &perch_item,
                    &voice_item,
                    &captions_item,
                    &buttons_item,
                    &ears_item,
                    &PredefinedMenuItem::separator(app)?,
                    &notes_item,
                    &forget_item,
                    &launch_item,
                    &claude_item,
                    &devices_item,
                    &access_item,
                    &PredefinedMenuItem::separator(app)?,
                    &habitat_item,
                    &PredefinedMenuItem::separator(app)?,
                    &quit_item,
                ],
            )?;
            app.manage(Shell {
                status: Mutex::new(Status { wander: true, voice: true, ..Status::default() }),
                toggle: toggle_item,
                wander: wander_item,
                quiet: quiet_item,
                perch: perch_item,
                voice: voice_item,
                captions: captions_item,
                buttons: buttons_item,
                ears: ears_item.clone(),
                notes: notes_item,
                forget_notes: forget_item,
                claude_code: claude_item,
            });
            show_notes_folder(app.handle());
            reminders::start(app.handle(), show_reminders);
            events::restore(app.handle());
            link::restore(app.handle());
            let _ = app.state::<Shell>().claude_code.set_checked(events::on());
            // Mote's mark (the ring and dot): a template image on macOS (tinted for light and dark menu bars),
            // drawn light elsewhere (tray_icon).
            let tray = TrayIconBuilder::with_id("mote");
            let tray = if cfg!(target_os = "macos") { tray.icon_templated(tray_icon()) } else { tray.icon(tray_icon()) };
            tray.tooltip("Mote")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| {
                    let state = |f: fn(&Status) -> bool| app.state::<Shell>().status.lock().map(|s| f(&s)).unwrap_or(false);
                    match event.id().as_ref() {
                        "toggle" => toggle(app),
                        "ask" => ask(app),
                        "notes" => choose_notes_folder(app),
                        "forget-notes" => {
                            vault::forget(app);
                            show_notes_folder(app);
                        }
                        "claude-code" => hear_claude_code(app, !events::on()),
                        "devices" => open_devices(app),
                        "can-open" => launch::edit(app),
                        "access" => app.dialog().message(access_report(app)).title("What Mote can access").show(|_| {}),
                        "stop" => privacy_stop(app),
                        // Check items flip themselves when clicked; the page's status is the truth.
                        "wander" => command(app, if state(|s| s.wander) { "wander-off" } else { "wander-on" }),
                        "quiet" => command(app, if state(|s| s.quiet) { "quiet-off" } else { "quiet-on" }),
                        "perch" => command(app, if state(|s| s.perch) { "perch-off" } else { "perch-on" }),
                        "voice" => command(app, if state(|s| s.voice) { "voice-off" } else { "voice-on" }),
                        "captions" => command(app, if state(|s| s.captions) { "captions-off" } else { "captions-on" }),
                        "buttons" => command(app, if state(|s| s.buttons) { "buttons-off" } else { "buttons-on" }),
                        "ears" => command(app, if state(|s| s.ears) { "ears-off" } else { "ears-on" }),
                        "habitat" => open_habitat(app),
                        "quit" => {
                            ears::stop();
                            environment::stop();
                            vault::stop();
                            link::stop();
                            app.exit(0)
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            // Global shortcuts need X11 or macOS; on Wayland they fail, and the menu and the control
            // socket (`mote`, with Hyprland `exec` bindings) are the way in. Not fatal there.
            let shortcuts = app.global_shortcut();
            for key in [toggle_key, stop_key, ask_key] {
                if let Err(e) = shortcuts.register(key) {
                    // Another app may already own the Ask shortcut; the menu still has it.
                    // So may another copy of Mote, when this one runs on stand-in settings (tests).
                    if key != ask_key && std::env::var_os("MOTE_VAULT_CONFIG").is_none() && !REGION_CLICKS.load(Ordering::Relaxed) {
                        return Err(e.into());
                    }
                    eprintln!("mote: global shortcut unavailable ({e}); use the menu{}", if cfg!(target_os = "linux") { " or `mote`" } else { "" });
                }
            }

            // MOTE_DRIVE=1 (development builds only; desktop/travel-check.mjs): each line on stdin is
            // `<number> <window> <expression>`; the number and its value are printed. `0 devices open` opens that window.
            #[cfg(debug_assertions)]
            if std::env::var_os("MOTE_DRIVE").is_some() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    for line in std::io::stdin().lines().map_while(Result::ok) {
                        let Some((n, (label, js))) = line.split_once(' ').and_then(|(n, l)| Some((n.to_string(), l.split_once(' ')?))) else { continue };
                        if (label, js) == ("devices", "open") {
                            let h = handle.clone();
                            let _ = handle.run_on_main_thread(move || {
                                open_devices(&h);
                                println!("DRIVE {n} true");
                            });
                        } else if let Some(w) = handle.get_webview_window(label) {
                            let _ = w.eval_with_callback(js, move |out| println!("DRIVE {n} {out}"));
                        } else {
                            println!("DRIVE {n} null");
                        }
                    }
                });
            }

            // MOTE_SUMMON=1 summons Mote once the page has loaded, for measuring (desktop/measure.mjs).
            // MOTE_EVAL and MOTE_REPORT (development builds only) run a page snippet after summoning and
            // print an expression's value 20 s later: how the CPU experiments in docs/DESKTOP.md were run.
            if std::env::var("MOTE_SUMMON").is_ok() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(5));
                    summon(&handle);
                    // MOTE_EVAL: a page snippet for measuring experiments (development builds only).
                    if !cfg!(debug_assertions) {
                        return;
                    }
                    if let (Ok(js), Some(w)) = (std::env::var("MOTE_EVAL"), mote(&handle)) {
                        std::thread::sleep(Duration::from_secs(3));
                        let _ = w.eval(&js);
                    }
                    // MOTE_REPORT: a page expression printed 20 s later (measuring experiments).
                    if let (Ok(js), Some(w)) = (std::env::var("MOTE_REPORT"), mote(&handle)) {
                        std::thread::sleep(Duration::from_secs(20));
                        let _ = w.eval_with_callback(&js, |out| println!("REPORT {out}"));
                    }
                });
            }

            // MOTE_SOAK=<minutes> (desktop/soak.mjs): every so many minutes, dismiss → summon → privacy stop →
            // summon, then ask the page for its status, printing one SOAK line per cycle. Runs until killed.
            if let Some(every) = std::env::var("MOTE_SOAK").ok().and_then(|m| m.parse::<u64>().ok()).filter(|m| *m > 0) {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let shown = |h: &AppHandle| mote(h).and_then(|w| w.is_visible().ok()).unwrap_or(false);
                    let wait = |s| std::thread::sleep(Duration::from_secs(s));
                    for cycle in 1u64.. {
                        wait(every * 60);
                        command(&handle, "dismiss");
                        wait(5);
                        let away = !shown(&handle);
                        summon(&handle);
                        wait(5);
                        let back = shown(&handle);
                        privacy_stop(&handle);
                        wait(3);
                        let stopped = !shown(&handle);
                        summon(&handle);
                        wait(5);
                        let ok = away && back && stopped && shown(&handle);
                        match mote(&handle) {
                            Some(w) => {
                                let _ = w.eval_with_callback("JSON.stringify(window.swarmCompanion ? window.swarmCompanion.status() : null)", move |status| {
                                    println!("SOAK cycle={cycle} windows_ok={ok} status={status}");
                                });
                            }
                            None => println!("SOAK cycle={cycle} windows_ok=false status=no-window"),
                        }
                    }
                });
            }

            // MOTE_SELFTEST=1 runs summon → dismiss → summon → privacy stop → summon
            // → quit by itself, printing the page's status and whether the overlay shows.
            if std::env::var("MOTE_SELFTEST").is_ok() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let shown = |h: &AppHandle| mote(h).and_then(|w| w.is_visible().ok()).unwrap_or(false);
                    let wait = |s| std::thread::sleep(Duration::from_secs(s));
                    wait(6);
                    println!("CHECK start shown={}", shown(&handle));
                    // Did the page load, and is the bridge there? (A blank page still runs the sound check.)
                    if let Some(w) = mote(&handle) {
                        let _ = w.eval_with_callback(
                            "JSON.stringify([location.href, document.readyState, !!window.__swarmDesktop, !!window.__TAURI_INTERNALS__])",
                            |page| println!("CHECK page [url, ready, bridge, ipc]: {page}"),
                        );
                    }
                    // Can sound start without a click? (A fresh audio context reports "running" if so.)
                    if let Some(w) = mote(&handle) {
                        let _ = w.eval("window.__soundCheck = new AudioContext(); window.__soundCheck.resume()");
                        wait(1);
                        let _ = w.eval_with_callback("window.__soundCheck.state", |state| println!("CHECK sound without a click: {state}"));
                        wait(1);
                        let _ = w.eval("window.__soundCheck.close(); delete window.__soundCheck");
                    }
                    for (step, act) in [("summon", 0), ("dismiss", 1), ("summon again", 0), ("privacy stop", 2), ("summon after stop", 0)] {
                        if act == 2 {
                            privacy_stop(&handle);
                        } else {
                            toggle(&handle);
                        }
                        wait(3);
                        println!("CHECK {step} shown={}", shown(&handle));
                    }
                    // The notes folder, only with a stand-in one (MOTE_VAULT_CONFIG), never the owner's.
                    if let (Some(root), Ok(_), Some(w)) = (vault::root(), std::env::var("MOTE_VAULT_CONFIG"), mote(&handle)) {
                        let report = |label: &'static str| {
                            let _ = w.eval_with_callback("JSON.stringify(window.swarmCompanion.notes())", move |v| println!("CHECK notes {label} [label, count]: {v}"));
                            wait(1);
                        };
                        report("at start");
                        println!("CHECK notes watching={}", vault::watching());
                        let _ = std::fs::write(root.join("Added.md"), "# Added outside Mote\n\nHello.");
                        wait(2);
                        report("after an outside edit");
                        let _ = w.eval("window.swarmCompanion.ask('Note: self test capture')");
                        wait(4);
                        report("after a capture");
                        let saved = std::fs::read_dir(root.join("Inbox")).map(|d| d.count()).unwrap_or(0);
                        println!("CHECK notes files in Inbox={saved}");
                        // Claude Code (U4), through the real `mote` command and a hook's own input.
                        let hook = |what: &str| {
                            let program = std::env::current_exe().map(|p| p.with_file_name("mote")).unwrap_or_default();
                            let child = std::process::Command::new(program)
                                .args(["hook", "claude-code"])
                                .env("MOTE_CHANNEL_DIR", events::dir(&handle).unwrap_or_default())
                                .stdin(std::process::Stdio::piped())
                                .spawn();
                            let Ok(mut child) = child else { return println!("CHECK hook couldn't run") };
                            if let Some(mut i) = child.stdin.take() {
                                let _ = std::io::Write::write_all(&mut i, format!(r#"{{"hook_event_name":"{what}","session_id":"self-test","cwd":"/x/Self test"}}"#).as_bytes());
                            }
                            println!("CHECK hook {what} ok={}", child.wait().is_ok_and(|s| s.success()));
                        };
                        let on_screen = |label: &'static str| {
                            let _ = w.eval_with_callback("JSON.stringify(document.querySelector('.reply').innerText)", move |v| println!("CHECK {label}: {v}"));
                            wait(1);
                        };
                        hook("Stop");
                        wait(5);
                        on_screen("with Claude Code off (should be unchanged)");
                        println!("CHECK listening={:?}", events::set(&handle, true).map(|_| events::on()));
                        hook("Stop");
                        wait(5);
                        on_screen("with Claude Code on");
                        println!("CHECK off again={:?}", events::set(&handle, false).map(|_| events::on()));
                        // Everyday actions (U2), also only with the stand-in settings.
                        let ipc = |label: &'static str, call: &str| {
                            let _ = w.eval(&format!("window.__got = null; window.__TAURI_INTERNALS__.invoke({call}).then((v) => (window.__got = ['ok', v]), (e) => (window.__got = ['refused', e]))"));
                            wait(1);
                            let _ = w.eval_with_callback("JSON.stringify(window.__got)", move |v| println!("CHECK {label}: {v}"));
                        };
                        ipc("can open", "'launch_list'");
                        ipc("open something unlisted", "'launch_open', { name: 'Terminal' }");
                        // Whether the clipboard can be read, never what is on it.
                        ipc("clipboard readable", "'clipboard_text').then(() => 'yes'");
                        command(&handle, "dismiss");
                        ipc("reminder while away", "'reminder_add', { at: Date.now() + 4000, text: 'self test' }");
                        println!("CHECK before the reminder shown={} kept={}", shown(&handle), reminders::count());
                        wait(6);
                        println!("CHECK after the reminder shown={} kept={}", shown(&handle), reminders::count());
                        let _ = w.eval_with_callback("JSON.stringify(document.querySelector('.reply').innerText)", |v| println!("CHECK reminder on screen: {v}"));
                        wait(1);
                        let _ = w.eval("window.swarmCompanion.ask('undo that')");
                        wait(4);
                        let left = std::fs::read_dir(root.join("Inbox")).map(|d| d.count()).unwrap_or(0);
                        println!("CHECK notes files in Inbox after undo={left}");
                        println!("ACCESS {}", access_report(&handle).replace('\n', " | "));
                        privacy_stop(&handle);
                        wait(1);
                        println!("CHECK notes watching after privacy stop={}", vault::watching());
                        summon(&handle);
                        wait(2);
                    }
                    // Perching (macOS): turn it on, check window rectangles reach the page and the canvas goes tall,
                    // turn it off. (Whether Mote then hops is a hand check: it needs the page drawing.)
                    if environment::available() {
                        command(&handle, "perch-on");
                        wait(3);
                        if let Some(w) = mote(&handle) {
                            let _ = w.eval_with_callback(
                                "JSON.stringify([document.documentElement.classList.contains('tall'), window.swarmCompanion.environment() && window.swarmCompanion.environment().occluders.length])",
                                |v| println!("CHECK perch on [tall canvas, windows seen]: {v}"),
                            );
                        }
                        wait(1);
                        command(&handle, "perch-off");
                        wait(2);
                        if let Some(w) = mote(&handle) {
                            let _ = w.eval_with_callback(
                                "JSON.stringify([document.documentElement.classList.contains('tall'), window.swarmCompanion.environment()])",
                                |v| println!("CHECK perch off [tall canvas, environment]: {v}"),
                            );
                        }
                        println!("CHECK perch off helper running={}", environment::running());
                        wait(1);
                    }
                    // Linux: a lock pauses drawing and an unlock brings Mote back. The lock itself is
                    // simulated here; the real signal (Hyprland's lock notifier) needs a person to unlock.
                    if REGION_CLICKS.load(Ordering::Relaxed) {
                        if let Some(w) = mote(&handle) {
                            let _ = w.eval("window.__frames = 0; (function f() { window.__frames++; requestAnimationFrame(f); })()");
                            let frames = |w: &WebviewWindow, label: &'static str| {
                                let _ = w.eval_with_callback("JSON.stringify([document.visibilityState, window.__frames])", move |v| {
                                    println!("CHECK {label} [visibility, frames so far]: {v}")
                                });
                            };
                            wait(1);
                            let h = handle.clone();
                            let _ = handle.run_on_main_thread(move || screen_locked(&h, true));
                            wait(2);
                            println!("CHECK locked shown={}", shown(&handle));
                            frames(&w, "locked, start");
                            wait(3);
                            frames(&w, "locked, 3 s later");
                            wait(1);
                            let h = handle.clone();
                            let _ = handle.run_on_main_thread(move || screen_locked(&h, false));
                            wait(3);
                            println!("CHECK unlocked shown={}", shown(&handle));
                            frames(&w, "unlocked");
                            wait(2);
                        }
                    }
                    // Linux: the control socket, as a key binding or Waybar would use it (`mote`).
                    #[cfg(target_os = "linux")]
                    {
                        use std::io::{BufRead, BufReader, Write};
                        use std::os::unix::net::UnixStream;
                        let socket = || events::dir(&handle).map(|d| channel::socket(&d));
                        let ask = |line: &str| -> String {
                            let Some(mut c) = socket().and_then(|p| UnixStream::connect(p).ok()) else { return "no socket".into() };
                            let _ = c.set_read_timeout(Some(Duration::from_secs(3)));
                            let _ = writeln!(c, "{line}");
                            let mut reply = String::new();
                            let _ = BufReader::new(c).read_line(&mut reply);
                            reply.trim_end().to_string()
                        };
                        let follower = socket().and_then(|p| UnixStream::connect(p).ok()).map(|mut c| {
                            let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
                            let _ = writeln!(c, "status --follow");
                            BufReader::new(c)
                        });
                        let mut follower = follower;
                        let mut next = |label: &str| {
                            let mut line = String::new();
                            if let Some(f) = follower.as_mut() {
                                let _ = f.read_line(&mut line);
                            }
                            println!("CHECK control follow {label}: {}", line.trim_end());
                        };
                        next("at start");
                        println!("CHECK control status: {}", ask("status"));
                        println!("CHECK control unknown command: {}", ask("open Terminal"));
                        println!("CHECK control dismiss: {}", ask("dismiss"));
                        wait(3);
                        println!("CHECK control after dismiss shown={}", shown(&handle));
                        next("after dismiss");
                        println!("CHECK control toggle: {}", ask("toggle"));
                        wait(3);
                        println!("CHECK control after toggle shown={}", shown(&handle));
                        next("after toggle");
                        println!("CHECK control privacy stop: {}", ask("privacy-stop"));
                        wait(2);
                        println!("CHECK control after privacy stop shown={}", shown(&handle));
                        next("after privacy stop");
                        println!("CHECK control summon: {}", ask("summon"));
                        wait(3);
                        println!("CHECK control after summon shown={}", shown(&handle));
                    }
                    handle.exit(0);
                });
            }

            // The click-through workaround: while Mote is out, tell the page where the cursor is.
            // Not needed with an input region.
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                if REGION_CLICKS.load(Ordering::Relaxed) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(33));
                if !SHOWN.load(Ordering::Relaxed) {
                    continue;
                }
                let (Some(w), Ok(cursor)) = (mote(&handle), handle.cursor_position()) else { continue };
                let (Ok(pos), Ok(scale)) = (w.outer_position(), w.scale_factor()) else { continue };
                let x = (cursor.x - pos.x as f64) / scale;
                let y = (cursor.y - pos.y as f64) / scale;
                let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.cursor({x:.1}, {y:.1})"));
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Mote's menu bar app")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                events::close();
                #[cfg(target_os = "linux")]
                {
                    control::stop();
                }
            }
        });
}
