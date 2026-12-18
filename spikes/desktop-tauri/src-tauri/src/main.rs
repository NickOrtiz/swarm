// Throwaway M9.1 spike (docs/spikes/DESKTOP.md): the companion view in a Tauri menu bar shell,
// built to match the Electron spike so the two can be compared.
//
//   cargo run                                   the menu bar app (needs `pnpm dev` in the repo root)
//   SWARM_START=<url> cargo run                 start on another companion URL (the measuring script)
//
// Tauri's click-through is all or nothing: while clicks pass through, the page gets no mouse moves.
// So the shell reads the global cursor position ~30 times a second and asks the page (eval) whether
// it is over Mote; the page answers through one command, and the window takes clicks only then.
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

static OVER: AtomicBool = AtomicBool::new(false);
static SUMMONED: AtomicBool = AtomicBool::new(true);
/// Started dismissed (the measuring script's `?dismissed`): no cursor reports until summoned.
static START_DISMISSED: AtomicBool = AtomicBool::new(false);

/// Runs in the page: answer the shell's cursor reports, and send the feature probe once.
const INSTALL: &str = r#"
(() => {
  window.__swarmCursor = (x, y) => {
    const c = window.swarmCompanion;
    if (!c) return;
    const v = Boolean(c.hitTest(x, y));
    if (v !== window.__swarmOver) {
      window.__swarmOver = v;
      window.__TAURI_INTERNALS__.invoke('over_mote', { over: v });
    }
  };
  setTimeout(async () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    let onDevice = null;
    try {
      if (SR && typeof SR.available === 'function') onDevice = await SR.available({ langs: ['en-US'], processLocally: true });
    } catch (e) { onDevice = 'error: ' + e.message; }
    const report = {
      speechRecognition: Boolean(SR),
      onDeviceAvailableApi: Boolean(SR && typeof SR.available === 'function'),
      onDevice,
      folderPicker: typeof window.showDirectoryPicker === 'function',
      getUserMedia: Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      companion: Boolean(window.swarmCompanion),
      state: window.swarm ? window.swarm.snapshot().state : null,
      summoned: window.swarmCompanion ? window.swarmCompanion.isSummoned() : null,
      drawnBounds: window.swarmCompanion ? window.swarmCompanion.bounds() : null,
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      userAgent: navigator.userAgent,
    };
    window.__TAURI_INTERNALS__.invoke('probe_result', { json: JSON.stringify(report) });
  }, 6000);
})();
"#;

#[tauri::command]
fn over_mote(window: WebviewWindow, over: bool) {
    if OVER.swap(over, Ordering::Relaxed) != over {
        let _ = window.set_ignore_cursor_events(!over);
    }
}

#[tauri::command]
fn probe_result(json: String) {
    println!("PROBE {json}");
}

fn mote(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("mote")
}

fn run(app: &AppHandle, js: &str) {
    if let Some(w) = mote(app) {
        let _ = w.eval(js);
    }
}

fn toggle(app: &AppHandle) {
    START_DISMISSED.store(false, Ordering::Relaxed);
    let now = !SUMMONED.load(Ordering::Relaxed);
    SUMMONED.store(now, Ordering::Relaxed);
    run(app, if now { "swarmCompanion.summon()" } else { "swarmCompanion.dismiss()" });
}

fn privacy_stop(app: &AppHandle) {
    SUMMONED.store(false, Ordering::Relaxed);
    run(app, "swarmCompanion.privacyStop()");
}

fn main() {
    let start = std::env::var("SWARM_START").unwrap_or_else(|_| "http://127.0.0.1:5173/companion.html?transparent".into());
    if start.contains("dismissed") {
        START_DISMISSED.store(true, Ordering::Relaxed);
    }
    let strip = std::env::var("SWARM_WINDOW").map(|v| v == "strip").unwrap_or(false);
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
        .invoke_handler(tauri::generate_handler![over_mote, probe_result])
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // menu bar only, no Dock icon

            let monitor = app.primary_monitor()?.expect("a display");
            let scale = monitor.scale_factor();
            let area = monitor.work_area(); // below the menu bar, physical pixels
            let x = area.position.x as f64 / scale;
            let y = area.position.y as f64 / scale;
            let w = area.size.width as f64 / scale;
            let h = (area.size.height as f64 / scale).min(if strip { 420.0 } else { f64::MAX });

            let window = WebviewWindowBuilder::new(app, "mote", WebviewUrl::External(start.parse().expect("a URL")))
                .title("Mote")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .visible_on_all_workspaces(true)
                .focused(false)
                .position(x, y)
                .inner_size(w, h)
                .initialization_script(INSTALL)
                .on_page_load(|_w, payload| println!("PAGE {:?} {}", payload.event(), payload.url()))
                .build()?;
            window.set_ignore_cursor_events(true)?;

            let summon_item = MenuItem::with_id(app, "toggle", "Summon / dismiss Mote", true, Some("Cmd+Shift+M"))?;
            let stop_item = MenuItem::with_id(app, "stop", "Privacy stop", true, Some("Alt+Cmd+Shift+M"))?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&summon_item, &stop_item, &PredefinedMenuItem::separator(app)?, &quit_item])?;
            TrayIconBuilder::new()
                .title("◍")
                .tooltip("Mote")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "toggle" => toggle(app),
                    "stop" => privacy_stop(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            let shortcuts = app.global_shortcut();
            shortcuts.register(toggle_key)?;
            shortcuts.register(stop_key)?;

            // The click-through workaround: report the cursor to the page ~30 times a second.
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_millis(33));
                if !SUMMONED.load(Ordering::Relaxed) || START_DISMISSED.load(Ordering::Relaxed) {
                    continue; // nothing to click while Mote is away
                }
                let (Some(w), Ok(cursor)) = (mote(&handle), handle.cursor_position()) else { continue };
                let (Ok(pos), Ok(scale)) = (w.outer_position(), w.scale_factor()) else { continue };
                let cx = (cursor.x - pos.x as f64) / scale;
                let cy = (cursor.y - pos.y as f64) / scale;
                let _ = w.eval(&format!("window.__swarmCursor && window.__swarmCursor({cx:.1}, {cy:.1})"));
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the spike app");
}
