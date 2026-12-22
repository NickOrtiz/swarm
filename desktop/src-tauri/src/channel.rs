// The local channel (docs/CHANNEL.md): a Unix socket only the owner can reach, plus a token. One JSON
// line in, one back. Used by the app (serve) and by the `mote` command (send), which is why nothing here
// depends on Tauri.
#![allow(dead_code)] // each program uses its half

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};

const MAX_LINE: u64 = 4096;
const PATIENCE: Duration = Duration::from_secs(1);

/// Where the socket and token live. MOTE_CHANNEL_DIR moves them, for tests.
pub fn dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("MOTE_CHANNEL_DIR") {
        return Some(d.into());
    }
    if cfg!(target_os = "macos") {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/dev.swarm.mote"))
    } else {
        Some(PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?).join("swarm"))
    }
}

fn socket(dir: &Path) -> PathBuf {
    dir.join("mote.sock")
}

fn token_file(dir: &Path) -> PathBuf {
    dir.join("channel-token")
}

fn read_token(dir: &Path) -> Option<String> {
    let t = fs::read_to_string(token_file(dir)).ok()?;
    (t.len() == 64).then_some(t)
}

/// The token, made on first use from the system's random source.
fn token(dir: &Path) -> std::io::Result<String> {
    if let Some(t) = read_token(dir) {
        return Ok(t);
    }
    let mut bytes = [0u8; 32];
    fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    let t: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let _ = fs::remove_file(token_file(dir));
    fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(token_file(dir))?.write_all(t.as_bytes())?;
    Ok(t)
}

/// Compared without stopping at the first difference.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

/// Listening, until dropped or stopped.
pub struct Server {
    path: PathBuf,
    open: Arc<AtomicBool>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.open.store(false, Ordering::Relaxed);
        let _ = UnixStream::connect(&self.path); // wake the listener so it sees that
        let _ = fs::remove_file(&self.path);
    }
}

/// Listen, passing each message that carries the token to `handle` (without the token).
pub fn serve(dir: &Path, handle: impl Fn(&Value) -> Result<(), String> + Send + 'static) -> Result<Server, String> {
    let text = |e: std::io::Error| e.to_string();
    if !dir.exists() {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir).map_err(text)?;
    }
    let path = socket(dir);
    if UnixStream::connect(&path).is_ok() {
        return Err("another Mote is already listening".into());
    }
    let _ = fs::remove_file(&path); // left behind by a crash
    let token = token(dir).map_err(text)?;
    let listener = UnixListener::bind(&path).map_err(text)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).map_err(text)?;
    let open = Arc::new(AtomicBool::new(true));
    let still = open.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if !still.load(Ordering::Relaxed) {
                return;
            }
            let Ok(stream) = stream else { continue };
            let _ = answer(stream, &token, &handle);
        }
    });
    Ok(Server { path, open })
}

fn answer(mut stream: UnixStream, token: &str, handle: &impl Fn(&Value) -> Result<(), String>) -> std::io::Result<()> {
    stream.set_read_timeout(Some(PATIENCE))?;
    stream.set_write_timeout(Some(PATIENCE))?;
    let mut line = String::new();
    BufReader::new((&stream).take(MAX_LINE)).read_line(&mut line)?;
    let result = check(&line, token).and_then(|m| handle(&m));
    let reply = match result {
        Ok(()) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e }),
    };
    writeln!(stream, "{reply}")
}

fn check(line: &str, token: &str) -> Result<Value, String> {
    let mut m: Value = serde_json::from_str(line).map_err(|_| "not a message")?;
    let given = m.as_object_mut().and_then(|o| o.remove("token"));
    if !given.as_ref().and_then(Value::as_str).is_some_and(|t| same(t, token)) {
        return Err("wrong token".into());
    }
    if m["v"] != 1 {
        return Err("unknown version".into());
    }
    Ok(m)
}

/// Send one message ("event" or "command" and its value). Gives up quickly if Mote isn't there.
pub fn send(dir: &Path, kind: &str, value: Value) -> Result<(), String> {
    let token = read_token(dir).ok_or("Mote isn't set up to listen")?;
    let mut stream = UnixStream::connect(socket(dir)).map_err(|_| "Mote isn't listening")?;
    stream.set_read_timeout(Some(PATIENCE)).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(PATIENCE)).map_err(|e| e.to_string())?;
    writeln!(stream, "{}", json!({ "v": 1, "token": token, kind: value })).map_err(|e| e.to_string())?;
    let mut line = String::new();
    BufReader::new((&stream).take(MAX_LINE)).read_line(&mut line).map_err(|e| e.to_string())?;
    let reply: Value = serde_json::from_str(&line).map_err(|_| "no answer")?;
    if reply["ok"] == true { Ok(()) } else { Err(reply["error"].as_str().unwrap_or("refused").into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn temp(name: &str) -> PathBuf {
        let d = PathBuf::from("/tmp").join(format!("mote-ch-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn delivers_with_the_token_and_refuses_without() {
        let d = temp("a");
        assert!(send(&d, "event", json!({})).is_err());
        let (tx, rx) = mpsc::channel();
        let server = serve(&d, move |m| tx.send(m.clone()).map_err(|e| e.to_string())).unwrap();
        assert_eq!(send(&d, "event", json!({ "type": "completed" })), Ok(()));
        assert_eq!(rx.recv().unwrap(), json!({ "v": 1, "event": { "type": "completed" } })); // no token passed on
        for f in [socket(&d), token_file(&d)] {
            assert_eq!(fs::metadata(f).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert_eq!(serve(&d, |_| Ok(())).err().unwrap(), "another Mote is already listening");
        fs::write(token_file(&d), "0".repeat(64)).unwrap();
        assert_eq!(send(&d, "event", json!({})), Err("wrong token".into()));
        assert!(rx.try_recv().is_err());
        drop(server);
        assert!(!socket(&d).exists());
        assert_eq!(send(&d, "event", json!({})), Err("Mote isn't listening".into()));
        // A socket left by a crash is replaced.
        drop(UnixListener::bind(socket(&d)).unwrap());
        assert!(serve(&d, |_| Ok(())).is_ok());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn survives_junk() {
        let d = temp("b");
        let _server = serve(&d, |_| Ok(())).unwrap();
        for junk in ["\n", "{}\n", "[1]\n", &format!("{}\n", "x".repeat(9000))] {
            let mut s = UnixStream::connect(socket(&d)).unwrap();
            let _ = s.write_all(junk.as_bytes());
        }
        assert_eq!(send(&d, "event", json!({})), Ok(()));
        fs::remove_dir_all(d).unwrap();
    }
}
