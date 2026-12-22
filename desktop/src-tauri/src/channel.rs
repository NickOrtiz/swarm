// The local channel (docs/CHANNEL.md): one Unix socket only the owner can reach. A line starting with `{`
// is an event from another program and needs the token; any other line is one of Mote's own commands
// (control.rs, Linux). Used by the app (serve) and by the `mote` command (send, connect), which is why
// nothing here depends on Tauri.
#![allow(dead_code)] // each program uses its half

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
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
        // The owner's runtime folder. Never /tmp.
        let runtime = PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR")?);
        runtime.is_absolute().then(|| runtime.join("swarm"))
    }
}

pub fn socket(dir: &Path) -> PathBuf {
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

/// The folder must be a real folder, ours, and closed to everyone else.
fn folder_ok(dir: &Path, uid: u32) -> Result<(), String> {
    let meta = fs::symlink_metadata(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    if !meta.is_dir() {
        return Err(format!("{} isn't a folder", dir.display()));
    }
    if meta.uid() != uid {
        return Err(format!("{} belongs to someone else", dir.display()));
    }
    if meta.mode() & 0o077 != 0 {
        return Err(format!("{} is open to other users (chmod 700 it)", dir.display()));
    }
    Ok(())
}

/// Bind the socket: refuses when another Mote already answers there, clears one left by a crash.
fn bind(dir: &Path) -> Result<UnixListener, String> {
    let text = |e: std::io::Error| e.to_string();
    if !dir.exists() {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir).map_err(text)?;
    }
    // On Linux the folder is the guard for commands. On macOS it's the app's own settings folder, inside
    // the owner's Library, and only events (with the token) are taken.
    if cfg!(target_os = "linux") {
        folder_ok(dir, fs::metadata("/proc/self").map_err(text)?.uid())?;
    }
    let sock = socket(dir);
    if let Ok(meta) = fs::symlink_metadata(&sock) {
        if UnixStream::connect(&sock).is_ok() {
            return Err("another Mote is already listening".into());
        }
        if !meta.file_type().is_socket() {
            return Err(format!("{} is there and isn't a socket", sock.display()));
        }
        fs::remove_file(&sock).map_err(text)?;
    }
    let listener = UnixListener::bind(&sock).map_err(text)?;
    fs::set_permissions(&sock, fs::Permissions::from_mode(0o600)).map_err(text)?;
    Ok(listener)
}

/// Listen. `event` gets each message that carries the token (without the token); `command` gets every
/// other line and the connection, to answer and to keep if it needs to (`status --follow`).
pub fn serve(
    dir: &Path,
    event: impl Fn(&Value) -> Result<(), String> + Send + 'static,
    command: impl Fn(&str, UnixStream) -> std::io::Result<()> + Send + 'static,
) -> Result<Server, String> {
    let listener = bind(dir)?;
    let token = token(dir).map_err(|e| e.to_string())?;
    let open = Arc::new(AtomicBool::new(true));
    let still = open.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if !still.load(Ordering::Relaxed) {
                return;
            }
            let Ok(stream) = stream else { continue };
            let _ = answer(stream, &token, &event, &command);
        }
    });
    Ok(Server { path: socket(dir), open })
}

fn answer(
    mut stream: UnixStream,
    token: &str,
    event: &impl Fn(&Value) -> Result<(), String>,
    command: &impl Fn(&str, UnixStream) -> std::io::Result<()>,
) -> std::io::Result<()> {
    stream.set_read_timeout(Some(PATIENCE))?;
    stream.set_write_timeout(Some(PATIENCE))?;
    let mut line = String::new();
    BufReader::new((&stream).take(MAX_LINE)).read_line(&mut line)?;
    if !line.starts_with('{') {
        return command(&line, stream);
    }
    let reply = match check(&line, token).and_then(|m| event(&m)) {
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

/// Send one command line; the answer is read from what comes back.
pub fn connect(dir: &Path, line: &str) -> Option<BufReader<UnixStream>> {
    let mut stream = UnixStream::connect(socket(dir)).ok()?;
    writeln!(stream, "{line}").ok()?;
    Some(BufReader::new(stream))
}

/// Send one event. Gives up quickly if Mote isn't there.
pub fn send(dir: &Path, event: Value) -> Result<(), String> {
    let token = read_token(dir).ok_or("Mote isn't set up to listen")?;
    let mut stream = UnixStream::connect(socket(dir)).map_err(|_| "Mote isn't listening")?;
    stream.set_read_timeout(Some(PATIENCE)).map_err(|e| e.to_string())?;
    stream.set_write_timeout(Some(PATIENCE)).map_err(|e| e.to_string())?;
    writeln!(stream, "{}", json!({ "v": 1, "token": token, "event": event })).map_err(|e| e.to_string())?;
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

    fn echo(line: &str, mut c: UnixStream) -> std::io::Result<()> {
        writeln!(c, "heard {}", line.trim_end())
    }

    #[test]
    fn delivers_with_the_token_and_refuses_without() {
        let d = temp("a");
        assert!(send(&d, json!({})).is_err());
        let (tx, rx) = mpsc::channel();
        let server = serve(&d, move |m| tx.send(m.clone()).map_err(|e| e.to_string()), echo).unwrap();
        assert_eq!(send(&d, json!({ "type": "completed" })), Ok(()));
        assert_eq!(rx.recv().unwrap(), json!({ "v": 1, "event": { "type": "completed" } })); // no token passed on
        for f in [socket(&d), token_file(&d)] {
            assert_eq!(fs::metadata(f).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert_eq!(serve(&d, |_| Ok(()), echo).err().unwrap(), "another Mote is already listening");
        fs::write(token_file(&d), "0".repeat(64)).unwrap();
        assert_eq!(send(&d, json!({})), Err("wrong token".into()));
        assert!(rx.try_recv().is_err());
        drop(server);
        assert!(!socket(&d).exists());
        assert_eq!(send(&d, json!({})), Err("Mote isn't listening".into()));
        // A socket left by a crash is replaced.
        drop(UnixListener::bind(socket(&d)).unwrap());
        assert!(serve(&d, |_| Ok(()), echo).is_ok());
        // A plain file in its place is left alone.
        fs::write(socket(&d), "x").unwrap();
        assert!(serve(&d, |_| Ok(()), echo).is_err());
        assert_eq!(fs::read_to_string(socket(&d)).unwrap(), "x");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn commands_go_their_own_way_and_never_as_events() {
        let d = temp("c");
        let _server = serve(&d, |_| panic!("not an event"), echo).unwrap();
        let mut reply = String::new();
        connect(&d, "wander on").unwrap().read_line(&mut reply).unwrap();
        assert_eq!(reply, "heard wander on\n");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn refuses_a_folder_others_can_open() {
        let d = temp("d");
        fs::DirBuilder::new().mode(0o700).create(&d).unwrap();
        let uid = fs::metadata(&d).unwrap().uid();
        assert!(folder_ok(&d, uid).is_ok());
        assert!(folder_ok(&d, uid + 1).is_err());
        fs::set_permissions(&d, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(folder_ok(&d, uid).is_err());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn survives_junk() {
        let d = temp("b");
        let _server = serve(&d, |_| Ok(()), echo).unwrap();
        for junk in ["\n", "{}\n", "[1]\n", &format!("{}\n", "x".repeat(9000))] {
            let mut s = UnixStream::connect(socket(&d)).unwrap();
            let _ = s.write_all(junk.as_bytes());
        }
        assert_eq!(send(&d, json!({})), Ok(()));
        fs::remove_dir_all(d).unwrap();
    }
}
