// Swarm's menu bar app (M9.1, docs/DESKTOP.md): Mote lives behind its mark in the menu bar and, when
// summoned, comes out onto a transparent layer over the screen.
//
// This is the desktop host adapter's native side. It owns the window, the menu bar item, the global
// shortcuts and the cursor; the companion page (src/companion, with src/hosts/desktop/bridge.ts) owns
// Mote. They exchange plain facts and commands only:
//   shell → page   window.__swarmDesktop.cursor(x, y) and .command(name)
//   page → shell   set_over_mote(over) or set_input_region(rects), and companion_status(status)
//   ears           page → shell ears_start(session, interim) / ears_stop(); shell → page
//                  window.__swarmEars(event) with what the on-device recognizer heard (macOS: ears/)
//
// Click-through, by platform (the page is told which with ?clicks=):
// - macOS (cursor): the window's is all or nothing, so while Mote is out the shell reports the cursor
//   about 30 times a second and the page says whether it is over Mote; the window takes clicks only then.
// - Linux (region): the overlay is a Wayland layer surface and the page's rectangles become its input
//   region (linux.rs). No cursor polling.
// Dismissed or stopped, the window is hidden and nothing is reported.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ears;
#[cfg(target_os = "linux")]
mod linux;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MOTE: &str = "mote";
const HABITAT: &str = "habitat";
/// The page's dismiss settles in 600 ms; hide the window just after.
const HIDE_AFTER: Duration = Duration::from_millis(650);

/// What the menu shows, as the page reports it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
struct Status {
    summoned: bool,
    stopped: bool,
    wander: bool,
    voice: bool,
    captions: bool,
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
    voice: CheckMenuItem<Wry>,
    captions: CheckMenuItem<Wry>,
    ears: CheckMenuItem<Wry>,
}

/// Whether the overlay is showing (cursor reports run only then).
static SHOWN: AtomicBool = AtomicBool::new(false);
/// Whether the window currently takes clicks (the pointer is over Mote; cursor mode).
static TAKING_CLICKS: AtomicBool = AtomicBool::new(false);
/// What became of the layer surface (Linux), for the self-test.
static OVERLAY_KIND: OnceLock<String> = OnceLock::new();
/// How many rectangles the page last asked to take clicks (region mode), for the self-test.
static LAST_REGION: Mutex<Option<usize>> = Mutex::new(None);

/// The click-through method this platform uses (the page is told with ?clicks=).
const CLICKS: &str = if cfg!(target_os = "linux") { "region" } else { "cursor" };

/// The companion page, see-through, told it is in the desktop shell, starting tucked away.
fn companion_url() -> WebviewUrl {
    let query = format!("companion.html?transparent&desktop&dismissed&clicks={CLICKS}");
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
    if let Some(w) = mote(app) {
        let _ = w.show();
        SHOWN.store(true, Ordering::Relaxed);
    }
}

fn hide(app: &AppHandle) {
    SHOWN.store(false, Ordering::Relaxed);
    if let Some(w) = mote(app) {
        TAKING_CLICKS.store(false, Ordering::Relaxed);
        #[cfg(target_os = "linux")]
        linux::set_input_region(&w, Vec::new());
        #[cfg(not(target_os = "linux"))]
        let _ = w.set_ignore_cursor_events(true);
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
    command(app, "privacy-stop");
    hide(app);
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
    if window.label() != MOTE {
        return;
    }
    let over = over && SHOWN.load(Ordering::Relaxed);
    if TAKING_CLICKS.swap(over, Ordering::Relaxed) != over {
        let _ = window.set_ignore_cursor_events(!over);
    }
}

/// A rectangle that should take clicks, in the page's CSS px (region mode).
#[derive(Clone, Copy, Debug, Deserialize)]
struct InputRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Region mode (Linux): the page's rectangles become the overlay's input region. Elsewhere, ignored.
#[tauri::command]
fn set_input_region(window: WebviewWindow, rects: Vec<InputRect>) {
    if window.label() != MOTE {
        return;
    }
    let rects: Vec<(i32, i32, i32, i32)> = rects
        .iter()
        .filter(|r| [r.x, r.y, r.w, r.h].iter().all(|v| v.is_finite()) && r.w > 0.0 && r.h > 0.0)
        .take(64)
        .map(|r| (r.x.floor() as i32, r.y.floor() as i32, r.w.ceil() as i32, r.h.ceil() as i32))
        .collect();
    if let Ok(mut last) = LAST_REGION.lock() {
        *last = Some(rects.len());
    }
    // Dismissed or stopped: nothing takes clicks, whatever the page says.
    let rects = if SHOWN.load(Ordering::Relaxed) { rects } else { Vec::new() };
    #[cfg(target_os = "linux")]
    linux::set_input_region(&window, rects);
    #[cfg(not(target_os = "linux"))]
    let _ = rects;
}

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
    let _ = shell.voice.set_checked(status.voice);
    let _ = shell.captions.set_checked(status.captions);
    let _ = shell.ears.set_checked(status.ears);
    let _ = shell.ears.set_text(match (ears::AVAILABLE, status.ears, status.listening) {
        (false, _, _) => "Answer to its name (needs macOS for now)",
        (true, true, true) => "Answer to its name: listening",
        (true, true, false) => "Answer to its name (when Mote is out)",
        (true, false, _) => "Answer to its name",
    });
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
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![set_over_mote, set_input_region, companion_status, ears::ears_start, ears::ears_stop])
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // menu bar only, no Dock icon

            // The overlay: the primary display's work area (below the menu bar), hidden until summoned.
            let monitor = app.primary_monitor()?.expect("a display");
            let scale = monitor.scale_factor();
            let area = monitor.work_area();
            let window = WebviewWindowBuilder::new(app, MOTE, companion_url())
                .title("Mote")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .visible_on_all_workspaces(true)
                .focused(false)
                .visible(false)
                .position(area.position.x as f64 / scale, area.position.y as f64 / scale)
                .inner_size(area.size.width as f64 / scale, area.size.height as f64 / scale)
                .build()?;
            #[cfg(target_os = "linux")]
            {
                let kind = linux::make_overlay(&window);
                eprintln!("Mote: layer shell {kind}");
                let _ = OVERLAY_KIND.set(kind);
                linux::set_input_region(&window, Vec::new());
            }
            #[cfg(not(target_os = "linux"))]
            window.set_ignore_cursor_events(true)?;

            // The menu.
            let toggle_item = MenuItem::with_id(app, "toggle", "Summon Mote", true, Some("Cmd+Shift+M"))?;
            let stop_item = MenuItem::with_id(app, "stop", "Privacy stop", true, Some("Alt+Cmd+Shift+M"))?;
            let wander_item = CheckMenuItem::with_id(app, "wander", "Wander along the top", true, true, None::<&str>)?;
            let voice_item = CheckMenuItem::with_id(app, "voice", "Voice", true, true, None::<&str>)?;
            let captions_item = CheckMenuItem::with_id(app, "captions", "Captions", true, false, None::<&str>)?;
            // Ears: off until the owner turns them on; on-device only; the system's microphone dot shows while listening.
            let ears_item = CheckMenuItem::with_id(app, "ears", "Answer to its name", ears::AVAILABLE, false, None::<&str>)?;
            let habitat_item = MenuItem::with_id(app, "habitat", "Open the Habitat", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Mote", true, Some("Cmd+Q"))?;
            let menu = Menu::with_items(
                app,
                &[
                    &toggle_item,
                    &stop_item,
                    &PredefinedMenuItem::separator(app)?,
                    &wander_item,
                    &voice_item,
                    &captions_item,
                    &ears_item,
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
                voice: voice_item,
                captions: captions_item,
                ears: ears_item.clone(),
            });
            // Mote's mark (the ring and dot). macOS: a template image it tints for light and dark menu bars.
            // Linux trays (Waybar) show icons as they are: the light one, for dark bars.
            let tray = TrayIconBuilder::with_id("mote");
            #[cfg(target_os = "macos")]
            let tray = tray.icon_templated(tauri::include_image!("icons/tray.png"));
            #[cfg(not(target_os = "macos"))]
            let tray = tray.icon(tauri::include_image!("icons/tray-light.png"));
            tray.tooltip("Mote")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| {
                    let state = |f: fn(&Status) -> bool| app.state::<Shell>().status.lock().map(|s| f(&s)).unwrap_or(false);
                    match event.id().as_ref() {
                        "toggle" => toggle(app),
                        "stop" => privacy_stop(app),
                        // Check items flip themselves when clicked; the page's status is the truth.
                        "wander" => command(app, if state(|s| s.wander) { "wander-off" } else { "wander-on" }),
                        "voice" => command(app, if state(|s| s.voice) { "voice-off" } else { "voice-on" }),
                        "captions" => command(app, if state(|s| s.captions) { "captions-off" } else { "captions-on" }),
                        "ears" => command(app, if state(|s| s.ears) { "ears-off" } else { "ears-on" }),
                        "habitat" => open_habitat(app),
                        "quit" => {
                            ears::stop();
                            app.exit(0)
                        }
                        _ => {}
                    }
                })
                .build(app)?;

            // Global shortcuts. On Wayland they may be refused (no global key grabs); then the menu, and
            // later the control socket with Hyprland binds (docs/spikes/LINUX.md, L2), stand in. Never fatal.
            let shortcuts = app.global_shortcut();
            for key in [toggle_key, stop_key] {
                if let Err(e) = shortcuts.register(key) {
                    eprintln!("Mote: global shortcut not available ({e})");
                }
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
                    println!("CHECK clicks: {CLICKS}");
                    if cfg!(target_os = "linux") {
                        println!("CHECK layer shell: {}", OVERLAY_KIND.get().map(String::as_str).unwrap_or("not set up"));
                    }
                    println!("CHECK start shown={}", shown(&handle));
                    // Can sound start without a click? (A fresh audio context reports "running" if so.)
                    if let Some(w) = mote(&handle) {
                        let _ = w.eval("window.__soundCheck = new AudioContext(); window.__soundCheck.resume()");
                        wait(1);
                        let _ = w.eval_with_callback("window.__soundCheck.state", |state| println!("CHECK sound without a click: {state}"));
                        wait(1);
                        let _ = w.eval("window.__soundCheck.close(); delete window.__soundCheck");
                        // Which renderer draws Mote, and on what: a software GL (llvmpipe) would explain high CPU.
                        let _ = w.eval_with_callback(
                            "(() => { const g = document.getElementById('mote')?.getContext('webgl2'); if (!g) return 'Canvas 2D'; const i = g.getExtension('WEBGL_debug_renderer_info'); return 'WebGL2 on ' + (i ? g.getParameter(i.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)); })()",
                            |r| println!("CHECK renderer: {r}"),
                        );
                        wait(1);
                    }
                    for (step, act) in [("summon", 0), ("dismiss", 1), ("summon again", 0), ("privacy stop", 2), ("summon after stop", 0)] {
                        if act == 2 {
                            privacy_stop(&handle);
                        } else {
                            toggle(&handle);
                        }
                        wait(3);
                        println!("CHECK {step} shown={}", shown(&handle));
                        if CLICKS == "region" && step == "summon" {
                            let n = LAST_REGION.lock().ok().and_then(|l| *l);
                            println!("CHECK input region from the page: {}", n.map(|n| format!("{n} rectangles")).unwrap_or("none received".into()));
                        }
                    }
                    handle.exit(0);
                });
            }

            // Cursor mode (macOS): while Mote is out, tell the page where the cursor is.
            #[cfg(not(target_os = "linux"))]
            let handle = app.handle().clone();
            #[cfg(not(target_os = "linux"))]
            std::thread::spawn(move || loop {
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
        .run(tauri::generate_context!())
        .expect("Mote's menu bar app");
}
