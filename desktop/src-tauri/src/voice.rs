// Natural voices for the characters that speak (Iris, Void; docs/DESKTOP.md, "Natural voices"): a local
// speech model (Kokoro), run by a helper process that `pnpm voice:setup` prepares. Optional: without it,
// or with the setting off, the page uses the system's own voices.
//
// The page sends one sentence at a time and gets its samples back; it plays them. The text goes to the
// helper's input and nowhere else, and nothing is written. The helper starts when first needed, ends after
// two quiet minutes (it holds a few hundred MB), and at once on privacy stop and quit.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

const SCRIPT: &str = include_str!("../../voice/speak.py");
const MAX_CHARS: usize = 700;
/// About five minutes of sound: more than any sentence.
const MAX_BYTES: usize = 16 * 1024 * 1024;
const IDLE: Duration = Duration::from_secs(120);

struct Pipes {
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    id: u32,
}

/// The process, apart from its pipes: it can be ended while a sentence is being made.
static CHILD: Mutex<Option<Child>> = Mutex::new(None);
static PIPES: Mutex<Option<Pipes>> = Mutex::new(None);
/// Goes up at every stop, so a sentence that was waiting its turn doesn't start the helper again.
static STOPS: AtomicU64 = AtomicU64::new(0);
static USED: AtomicU64 = AtomicU64::new(0);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Where `pnpm voice:setup` puts it (scripts/voice-setup.mjs has the same paths).
fn folder(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(debug_assertions) {
        if let Some(p) = std::env::var_os("MOTE_VOICE_DIR") {
            return Some(p.into());
        }
    }
    Some(app.path().app_data_dir().ok()?.join("voice"))
}

/// The setup finished: it writes this file last.
pub fn installed(app: &AppHandle) -> bool {
    folder(app).is_some_and(|f| f.join("ready").is_file())
}

/// End the helper now. Safe to call when nothing runs.
pub fn stop() {
    STOPS.fetch_add(1, Ordering::SeqCst);
    end();
}

fn end() {
    if let Some(mut c) = CHILD.lock().ok().and_then(|mut c| c.take()) {
        let _ = c.kill();
        std::thread::spawn(move || c.wait());
    }
}

fn running() -> Option<u32> {
    let mut c = CHILD.lock().ok()?;
    match c.as_mut()?.try_wait() {
        Ok(None) => c.as_ref().map(Child::id),
        _ => {
            c.take();
            None
        }
    }
}

fn start(app: &AppHandle) -> Result<Pipes, String> {
    let dir = folder(app).filter(|_| installed(app)).ok_or("natural voices aren't set up")?;
    let mut child = Command::new(dir.join("env/bin/python"))
        .args(["-I", "-c", SCRIPT])
        .arg(&dir)
        .current_dir(&dir)
        .stdin(Stdio::piped()) // closing it (or this app going away) ends the helper
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("the voice could not start ({e})"))?;
    let pipes = Pipes { stdin: child.stdin.take().expect("piped"), stdout: BufReader::new(child.stdout.take().expect("piped")), id: child.id() };
    let id = pipes.id;
    *CHILD.lock().map_err(|_| "busy")? = Some(child);
    std::thread::spawn(move || {
        while running() == Some(id) {
            std::thread::sleep(Duration::from_secs(5));
            if now().saturating_sub(USED.load(Ordering::Relaxed)) > IDLE.as_secs() && running() == Some(id) {
                end();
            }
        }
    });
    Ok(pipes)
}

fn valid(text: &str, voice: &str, speed: f64) -> bool {
    let name = voice.split_once('_').is_some_and(|(a, b)| a.len() == 2 && !b.is_empty() && format!("{a}{b}").bytes().all(|c| c.is_ascii_lowercase()));
    name && voice.len() <= 20 && !text.trim().is_empty() && text.chars().count() <= MAX_CHARS && (0.5..=2.0).contains(&speed)
}

/// What the helper says is coming: the sample rate and how many bytes.
fn header(line: &str) -> Result<(u32, usize), String> {
    let v: Value = serde_json::from_str(line).map_err(|_| "the voice stopped")?;
    let rate = v["rate"].as_u64().filter(|r| (8000..=96_000).contains(r)).ok_or("the voice could not say that")?;
    let bytes = v["bytes"].as_u64().filter(|b| *b > 0 && b % 2 == 0 && *b <= MAX_BYTES as u64).ok_or("the voice could not say that")?;
    Ok((rate as u32, bytes as usize))
}

fn exchange(p: &mut Pipes, ask: &Value) -> Result<Vec<u8>, String> {
    writeln!(p.stdin, "{ask}").and_then(|_| p.stdin.flush()).map_err(|_| "the voice stopped")?;
    let mut line = String::new();
    p.stdout.by_ref().take(4096).read_line(&mut line).map_err(|_| "the voice stopped")?;
    let (rate, bytes) = header(&line)?;
    // The rate first (4 bytes), then the samples: one block for the page.
    let mut out = vec![0; 4 + bytes];
    out[..4].copy_from_slice(&rate.to_le_bytes());
    p.stdout.read_exact(&mut out[4..]).map_err(|_| "the voice stopped")?;
    Ok(out)
}

#[tauri::command(async)]
pub fn voice_say(window: WebviewWindow, text: String, voice: String, speed: f64) -> Result<tauri::ipc::Response, String> {
    if window.label() != super::MOTE || !valid(&text, &voice, speed) {
        return Err("refused".into());
    }
    let stops = STOPS.load(Ordering::SeqCst);
    let mut pipes = PIPES.lock().map_err(|_| "busy")?; // one sentence at a time
    if STOPS.load(Ordering::SeqCst) != stops {
        return Err("stopped".into());
    }
    USED.store(now(), Ordering::Relaxed);
    if pipes.as_ref().map(|p| p.id) != running() || pipes.is_none() {
        *pipes = Some(start(window.app_handle())?);
    }
    // Stopped while it was starting: that stop may have found nothing to end yet.
    if STOPS.load(Ordering::SeqCst) != stops {
        end();
        return Err("stopped".into());
    }
    let said = exchange(pipes.as_mut().expect("started"), &json!({ "text": text, "voice": voice, "speed": speed }));
    USED.store(now(), Ordering::Relaxed);
    if said.is_err() {
        // Whatever went wrong, the pipes may be out of step: start afresh next time.
        *pipes = None;
        end();
    }
    said.map(tauri::ipc::Response::new)
}

/// Whether it is set up, and whether it starts out on: on a Mac yes, on Linux only once the owner tries it
/// (it is slower on older computers).
#[tauri::command]
pub fn voice_state(app: AppHandle) -> Value {
    json!({ "installed": installed(&app), "startsOn": cfg!(target_os = "macos") })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_sentence_in_a_named_voice() {
        assert!(valid("Status report.", "bm_george", 0.92));
        for voice in ["", "george", "../x", "bm_", "bm_George", "bm_a/b", "b_george"] {
            assert!(!valid("Hello.", voice, 1.0), "{voice}");
        }
        assert!(!valid("  ", "af_bella", 1.0));
        assert!(!valid(&"a".repeat(701), "af_bella", 1.0));
        assert!(!valid("Hello.", "af_bella", f64::NAN));
        assert!(!valid("Hello.", "af_bella", 9.0));
    }

    #[test]
    fn the_helpers_answer_is_checked() {
        assert_eq!(header(r#"{"rate":24000,"bytes":4800}"#), Ok((24000, 4800)));
        for bad in ["", "x", r#"{"error":"ValueError"}"#, r#"{"rate":24000,"bytes":0}"#, r#"{"rate":24000,"bytes":3}"#, r#"{"rate":24000,"bytes":99999999999}"#, r#"{"rate":1,"bytes":4}"#] {
            assert!(header(bad).is_err(), "{bad}");
        }
    }
}
