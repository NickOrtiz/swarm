// The connection between the owner's devices (docs/TRAVEL.md): off until they turn it on. Mote listens on
// this computer's Tailscale address only, never on Wi-Fi or the internet, and takes one line per
// connection:
//
//   M <signed message>    from a paired device; checked by devices.rs before anything else reads it
//   P <pairing request>   only while a code is on show; answered with one line
//
// A message goes to the page, which checks it again and can only move Mote or show text. Nothing that
// arrives here can run, open or save anything.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, SyncSender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

use super::devices::{on_tailnet, write_private, Devices, MAX_SEALED, PORT, PORTS};
use super::{idle, vault, SETTINGS, LOCKED, MOTE};

/// A connection has this long to say its line.
const PATIENCE: Duration = Duration::from_secs(3);
const CONNECT: Duration = Duration::from_millis(1500);
/// Connections served at once; more are dropped.
const MAX_AT_ONCE: usize = 8;
/// Messages waiting for one device; more are dropped (the page copes with lost messages).
const MAX_QUEUED: usize = 16;
/// The page's own timers stop while Mote is away, so its clock ticks from here.
const TICK: Duration = Duration::from_secs(1);
/// Heard from within this long: in touch, for the Settings window.
const RECENT: Duration = Duration::from_secs(13);

/// The owner's setting.
static ON: AtomicBool = AtomicBool::new(false);
/// Also the owner's setting: Mote may move to and from here by itself.
static OWN: AtomicBool = AtomicBool::new(false);
/// And this one: Claude Code's updates are shared between the devices.
static NEWS: AtomicBool = AtomicBool::new(false);
/// Reminders are told wherever Mote is.
static REMINDERS: AtomicBool = AtomicBool::new(false);
/// What Mote remembers about time with the owner is kept the same on the devices.
static MEMORY: AtomicBool = AtomicBool::new(false);
static STOPPED: AtomicBool = AtomicBool::new(false);
static TICKING: AtomicBool = AtomicBool::new(false);
static PAIRED: Mutex<Option<Devices>> = Mutex::new(None);
static OPEN: Mutex<Option<Open>> = Mutex::new(None);
static HEARD: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

/// Listening. Dropping it closes the port and ends the senders.
struct Open {
    at: SocketAddrV4,
    alive: Arc<AtomicBool>,
    queues: HashMap<String, SyncSender<String>>,
}

impl Drop for Open {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Relaxed);
        let _ = TcpStream::connect_timeout(&SocketAddr::V4(self.at), Duration::from_millis(200)); // wake the listener so it sees that
    }
}

/// This computer's Tailscale address: the one it would use to reach Tailscale's own service address.
/// Choosing a route sends nothing.
fn tailscale_address() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("100.100.100.100:53").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if on_tailnet(ip) => Some(ip),
        _ => None,
    }
}

/// One line of at most `max` bytes, all of it within PATIENCE however slowly it comes.
fn read_line(stream: &mut TcpStream, max: usize) -> Option<String> {
    let until = Instant::now() + PATIENCE;
    let mut line = Vec::new();
    let mut part = [0u8; 4096];
    loop {
        let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
        stream.set_read_timeout(Some(left)).ok()?;
        let n = stream.read(&mut part).ok()?;
        if n == 0 {
            return None;
        }
        if let Some(end) = part[..n].iter().position(|b| *b == b'\n') {
            line.extend_from_slice(&part[..end]);
            return (line.len() <= max).then(|| String::from_utf8(line).ok())?;
        }
        line.extend_from_slice(&part[..n]);
        if line.len() > max {
            return None;
        }
    }
}

struct Busy(Arc<AtomicUsize>);
impl Drop for Busy {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Take connections until `alive` ends. `take` gets the line and who called, and may answer.
fn listen(listener: TcpListener, alive: Arc<AtomicBool>, take: impl Fn(&str, Ipv4Addr) -> Option<String> + Send + Sync + 'static) {
    let take = Arc::new(take);
    let busy = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            if !alive.load(Ordering::Relaxed) {
                return;
            }
            let Ok(mut stream) = stream else {
                std::thread::sleep(Duration::from_millis(100)); // out of file handles, say: don't spin
                continue;
            };
            let Ok(SocketAddr::V4(from)) = stream.peer_addr() else { continue };
            if !on_tailnet(*from.ip()) {
                continue;
            }
            if busy.fetch_add(1, Ordering::Relaxed) >= MAX_AT_ONCE {
                busy.fetch_sub(1, Ordering::Relaxed);
                continue;
            }
            let (done, take, alive) = (Busy(busy.clone()), take.clone(), alive.clone());
            std::thread::spawn(move || {
                let _done = done;
                let Some(line) = read_line(&mut stream, MAX_SEALED + 2) else { return };
                if !alive.load(Ordering::Relaxed) {
                    return;
                }
                if let Some(reply) = take(&line, *from.ip()) {
                    let _ = stream.set_write_timeout(Some(PATIENCE));
                    let _ = writeln!(stream, "{reply}");
                }
            });
        }
    });
}

/// Regular hellos aren't worth writing down each time; anything else is (devices.rs, `open`).
fn lasting(body: &str) -> bool {
    serde_json::from_str::<Value>(body).map_or(true, |v| v["t"] != "hello")
}

fn receive(app: &AppHandle, line: &str, from: Ipv4Addr) -> Option<String> {
    if let Some(wire) = line.strip_prefix("M ") {
        let (device, body) = PAIRED.lock().ok()?.as_mut()?.open(wire, lasting).ok()?;
        if let Ok(mut h) = HEARD.lock() {
            h.get_or_insert_with(HashMap::new).insert(device.id.clone(), Instant::now());
        }
        tell_page(app, &format!("travelMessage({},{})", json!(device.id), json!(body)));
    } else if let Some(request) = line.strip_prefix("P ") {
        let (_, reply) = PAIRED.lock().ok()?.as_mut()?.answer(request, from, Instant::now()).ok()?;
        refresh(app);
        return Some(reply);
    }
    None
}

fn tell_page(app: &AppHandle, call: &str) {
    if let Some(w) = app.get_webview_window(MOTE) {
        let _ = w.eval(&format!("window.__swarmDesktop && window.__swarmDesktop.{call}"));
    }
}

/// Open the port if it should be open and isn't, close it if it shouldn't be.
fn follow_network(app: &AppHandle) {
    let want = if ON.load(Ordering::Relaxed) && !STOPPED.load(Ordering::Relaxed) { tailscale_address() } else { None };
    let Ok(mut open) = OPEN.lock() else { return };
    if open.as_ref().map(|o| *o.at.ip()) == want {
        return;
    }
    *open = None;
    let Some(ip) = want else { return };
    let ports = if std::env::var_os("MOTE_VAULT_CONFIG").is_some() { PORTS } else { 1 };
    let Some(listener) = (PORT..PORT + ports).find_map(|p| TcpListener::bind((ip, p)).ok()) else { return };
    let Ok(SocketAddr::V4(at)) = listener.local_addr() else { return };
    let alive = Arc::new(AtomicBool::new(true));
    let handle = app.clone();
    listen(listener, alive.clone(), move |line, from| receive(&handle, line, from));
    *open = Some(Open { at, alive, queues: HashMap::new() });
}

/// What the page needs: whether this is on, which devices there are, and whether the screen is locked.
fn page_state() -> Value {
    let open = OPEN.lock().map(|o| o.is_some()).unwrap_or(false);
    let paired = PAIRED.lock().ok();
    let d = paired.as_ref().and_then(|p| p.as_ref());
    json!({
        "on": open && d.is_some(),
        "locked": LOCKED.load(Ordering::Relaxed) || screen_locked(),
        "own": OWN.load(Ordering::Relaxed),
        "idle": if open && OWN.load(Ordering::Relaxed) { idle::seconds() } else { None },
        "news": NEWS.load(Ordering::Relaxed),
        "reminders": REMINDERS.load(Ordering::Relaxed),
        "memory": MEMORY.load(Ordering::Relaxed),
        "me": d.map(|d| d.me().id.clone()),
        "name": d.map(|d| d.me().name.clone()),
        "devices": d.map(|d| d.paired().map(|p| json!({ "id": p.id, "name": p.name })).collect::<Vec<_>>()).unwrap_or_default(),
    })
}

fn refresh(app: &AppHandle) {
    tell_page(app, &format!("travel({})", page_state()));
}

fn start_ticking(app: &AppHandle) {
    if TICKING.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        while ON.load(Ordering::Relaxed) {
            follow_network(&app);
            if !STOPPED.load(Ordering::Relaxed) {
                refresh(&app);
            }
            std::thread::sleep(TICK);
        }
        if let Ok(mut o) = OPEN.lock() {
            *o = None;
        }
        TICKING.store(false, Ordering::Relaxed);
        refresh(&app);
        // Turned on again just as this ended.
        if ON.load(Ordering::Relaxed) {
            start_ticking(&app);
        }
    });
}

const OWN_MARK: &str = "devices-own";
const NEWS_MARK: &str = "devices-news";
const REMINDERS_MARK: &str = "devices-reminders";
const MEMORY_MARK: &str = "devices-memory";

/// Turn it on or off, and remember that.
fn set(app: &AppHandle, on: bool) -> Result<(), String> {
    let mark = vault::config_file(app, "devices-on").ok_or("no config folder")?;
    if !on {
        ON.store(false, Ordering::Relaxed);
        close();
        let _ = std::fs::remove_file(mark);
        return Ok(());
    }
    load(app)?;
    std::fs::write(mark, "").map_err(|e| e.to_string())?;
    ON.store(true, Ordering::Relaxed);
    start_ticking(app);
    Ok(())
}

fn load(app: &AppHandle) -> Result<(), String> {
    let mut paired = PAIRED.lock().map_err(|_| "busy")?;
    if paired.is_none() {
        let file = vault::config_file(app, "devices.json").ok_or("no config folder")?;
        let dir = file.parent().ok_or("no config folder")?;
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        *paired = Some(Devices::load(dir, if cfg!(target_os = "macos") { "Mac" } else { "Linux laptop" })?);
    }
    Ok(())
}

pub fn restore(app: &AppHandle) {
    for (setting, mark) in [(&OWN, OWN_MARK), (&NEWS, NEWS_MARK), (&REMINDERS, REMINDERS_MARK), (&MEMORY, MEMORY_MARK)] {
        setting.store(vault::config_file(app, mark).is_some_and(|p| p.exists()), Ordering::Relaxed);
    }
    if vault::config_file(app, "devices-on").is_some_and(|p| p.exists()) {
        if let Err(e) = set(app, true) {
            eprintln!("mote: travelling between devices is off: {e}");
        }
    }
}

/// Privacy stop or quitting: the port closes now, and any code on show is void.
pub fn stop() {
    STOPPED.store(true, Ordering::Relaxed);
    close();
}

fn close() {
    if let Ok(mut o) = OPEN.lock() {
        *o = None;
    }
    if let Some(d) = PAIRED.lock().ok().as_mut().and_then(|p| p.as_mut()) {
        d.stop_offering();
    }
}

/// The page says whether privacy stop is on (it can start and end there).
pub fn follow(app: &AppHandle, stopped: bool) {
    if STOPPED.swap(stopped, Ordering::Relaxed) == stopped {
        return;
    }
    if stopped {
        close();
    } else if ON.load(Ordering::Relaxed) {
        let app = app.clone();
        std::thread::spawn(move || {
            follow_network(&app);
            refresh(&app);
        });
    }
}

pub fn report_news() -> &'static str {
    if ON.load(Ordering::Relaxed) && NEWS.load(Ordering::Relaxed) { "shared" } else { "off" }
}

/// Reminders due here may be told on another device: it's on, connected, and there is one.
pub fn shares_reminders() -> bool {
    ON.load(Ordering::Relaxed)
        && REMINDERS.load(Ordering::Relaxed)
        && OPEN.lock().is_ok_and(|o| o.is_some())
        && PAIRED.lock().is_ok_and(|p| p.as_ref().is_some_and(|d| d.paired().next().is_some()))
}

pub fn report_reminders() -> &'static str {
    if ON.load(Ordering::Relaxed) && REMINDERS.load(Ordering::Relaxed) { "shared" } else { "off" }
}

pub fn report_memory() -> &'static str {
    if ON.load(Ordering::Relaxed) && MEMORY.load(Ordering::Relaxed) { "shared with your other devices" } else { "on this computer only" }
}

/// Whether how long ago this computer was used is being looked at.
pub fn report_idle() -> &'static str {
    if ON.load(Ordering::Relaxed) && OWN.load(Ordering::Relaxed) { "looked at" } else { "off" }
}

pub fn report() -> String {
    if !ON.load(Ordering::Relaxed) {
        return "off".into();
    }
    let n = PAIRED.lock().ok().and_then(|p| p.as_ref().map(|d| d.paired().count())).unwrap_or(0);
    match OPEN.lock().ok().and_then(|o| o.as_ref().map(|o| o.at)) {
        Some(at) => format!("listening on {at}, {n} paired. Only they are heard"),
        None => format!("on, not connected ({n} paired)"),
    }
}

// ── sending ──────────────────────────────────────────────────────────────────

/// One at a time and in order. A device that can't be reached just misses it.
fn sender(id: String, queue: Receiver<String>, alive: Arc<AtomicBool>) {
    for body in queue {
        if !alive.load(Ordering::Relaxed) {
            return;
        }
        let sealed = PAIRED.lock().ok().and_then(|mut p| {
            let d = p.as_mut()?;
            Some((d.address(&id)?, d.seal(&id, &body).ok()?))
        });
        let Some((at, sealed)) = sealed else { continue };
        let Ok(mut s) = TcpStream::connect_timeout(&SocketAddr::V4(at), CONNECT) else { continue };
        let _ = s.set_write_timeout(Some(CONNECT));
        let _ = s.write_all(format!("M {sealed}\n").as_bytes());
    }
}

#[tauri::command]
pub fn travel_send(window: WebviewWindow, to: String, message: String) -> Result<(), String> {
    if window.label() != MOTE {
        return Err("not for this window".into());
    }
    let mut open = OPEN.lock().map_err(|_| "busy")?;
    let open = open.as_mut().ok_or("not connected")?;
    if !open.queues.contains_key(&to) {
        if PAIRED.lock().map_err(|_| "busy")?.as_ref().and_then(|d| d.address(&to)).is_none() {
            return Err("not paired with that device".into());
        }
        let (tx, rx) = sync_channel(MAX_QUEUED);
        let (id, alive) = (to.clone(), open.alive.clone());
        std::thread::spawn(move || sender(id, rx, alive));
        open.queues.insert(to.clone(), tx);
    }
    open.queues[&to].try_send(message).map_err(|_| "too many waiting".into())
}

/// What the page keeps between starts: messages waiting to go, and ones brought here. Not in the page's
/// own storage, which reaches the disk some time later: a message is confirmed only once it's safe here.
const KEPT: &str = "travel.json";
const MAX_KEPT: usize = 512 * 1024;

#[tauri::command(async)]
pub fn travel_save(window: WebviewWindow, state: String) -> Result<(), String> {
    static ONE: Mutex<()> = Mutex::new(());
    if window.label() != MOTE || state.len() > MAX_KEPT {
        return Err("refused".into());
    }
    let _one = ONE.lock().map_err(|_| "busy")?;
    write_private(&vault::config_file(window.app_handle(), KEPT).ok_or("no config folder")?, state.as_bytes())
}

/// The page checks it field by field.
#[tauri::command]
pub fn travel_saved(window: WebviewWindow) -> Option<String> {
    let file = vault::config_file(window.app_handle(), KEPT).filter(|_| window.label() == MOTE)?;
    let size = std::fs::metadata(&file).ok()?.len();
    (size <= MAX_KEPT as u64).then(|| std::fs::read_to_string(file).ok())?
}

// ── the Settings window ───────────────────────────────────────────────────────

fn devices_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == SETTINGS { Ok(()) } else { Err("not for this window".into()) }
}

#[tauri::command]
pub fn devices_state(window: WebviewWindow) -> Result<Value, String> {
    devices_window(&window)?;
    load(window.app_handle())?;
    let connected = OPEN.lock().map(|o| o.is_some()).unwrap_or(false);
    let heard = HEARD.lock().map_err(|_| "busy")?;
    let mut paired = PAIRED.lock().map_err(|_| "busy")?;
    let d = paired.as_mut().ok_or("busy")?;
    let offering = d.offering(Instant::now());
    let recent = |id: &str| connected && heard.as_ref().and_then(|h| h.get(id)).is_some_and(|t| t.elapsed() < RECENT);
    Ok(json!({
        "on": ON.load(Ordering::Relaxed),
        "own": OWN.load(Ordering::Relaxed),
        "news": NEWS.load(Ordering::Relaxed),
        "reminders": REMINDERS.load(Ordering::Relaxed),
        "memory": MEMORY.load(Ordering::Relaxed),
        "stopped": STOPPED.load(Ordering::Relaxed),
        "connected": connected,
        "offering": offering,
        "me": d.me(),
        "devices": d.paired().map(|p| json!({ "id": p.id, "name": p.name, "inTouch": recent(&p.id) })).collect::<Vec<_>>(),
    }))
}

#[tauri::command(async)]
pub fn devices_on(window: WebviewWindow, on: bool) -> Result<(), String> {
    devices_window(&window)?;
    set(window.app_handle(), on)
}

/// May Mote move to and from this device by itself?
#[tauri::command(async)]
pub fn devices_own(window: WebviewWindow, on: bool) -> Result<(), String> {
    choose(&window, &OWN, OWN_MARK, on)
}

/// Are Claude Code's updates here told wherever Mote is, and the other devices' updates here?
#[tauri::command(async)]
pub fn devices_news(window: WebviewWindow, on: bool) -> Result<(), String> {
    choose(&window, &NEWS, NEWS_MARK, on)
}

/// Are reminders set here told wherever Mote is, and the other devices' reminders here?
#[tauri::command(async)]
pub fn devices_reminders(window: WebviewWindow, on: bool) -> Result<(), String> {
    choose(&window, &REMINDERS, REMINDERS_MARK, on)
}

/// Is what Mote remembers about time with the owner shared with the other devices?
#[tauri::command(async)]
pub fn devices_memory(window: WebviewWindow, on: bool) -> Result<(), String> {
    choose(&window, &MEMORY, MEMORY_MARK, on)
}

/// One of the settings above, remembered as a file that's there or not.
fn choose(window: &WebviewWindow, setting: &AtomicBool, mark: &str, on: bool) -> Result<(), String> {
    devices_window(window)?;
    let mark = vault::config_file(window.app_handle(), mark).ok_or("no config folder")?;
    setting.store(false, Ordering::Relaxed);
    if on {
        if let Some(folder) = mark.parent() {
            std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        }
        std::fs::write(mark, "").map_err(|e| e.to_string())?;
        setting.store(true, Ordering::Relaxed);
    } else if let Err(e) = std::fs::remove_file(mark) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(e.to_string());
        }
    }
    refresh(window.app_handle());
    Ok(())
}

/// A code to type on the other device.
#[tauri::command(async)]
pub fn devices_code(window: WebviewWindow) -> Result<String, String> {
    devices_window(&window)?;
    let at = OPEN.lock().map_err(|_| "busy")?.as_ref().map(|o| o.at).ok_or("Tailscale isn't connected here")?;
    PAIRED.lock().map_err(|_| "busy")?.as_mut().ok_or("busy")?.offer(at, Instant::now())
}

/// The other device's code, typed here: ask it, and pair if it agrees.
#[tauri::command(async)]
pub fn devices_ask(window: WebviewWindow, code: String) -> Result<String, String> {
    devices_window(&window)?;
    let here = OPEN.lock().map_err(|_| "busy")?.as_ref().map(|o| o.at).ok_or("Tailscale isn't connected here")?;
    let (request, at) = PAIRED.lock().map_err(|_| "busy")?.as_mut().ok_or("busy")?.ask(&code, here.port())?;
    let mut s = TcpStream::connect_timeout(&SocketAddr::V4(at), PATIENCE).map_err(|_| "that device can't be reached: is Mote running there, with travelling on?")?;
    s.set_write_timeout(Some(PATIENCE)).map_err(|e| e.to_string())?;
    s.write_all(format!("P {request}\n").as_bytes()).map_err(|e| e.to_string())?;
    let reply = read_line(&mut s, 1024).ok_or("that device didn't accept the code: check it, or show a new one")?;
    let device = PAIRED.lock().map_err(|_| "busy")?.as_mut().ok_or("busy")?.finish(&reply)?;
    refresh(window.app_handle());
    Ok(device.name)
}

#[tauri::command(async)]
pub fn devices_rename(window: WebviewWindow, id: String, name: String) -> Result<(), String> {
    devices_window(&window)?;
    PAIRED.lock().map_err(|_| "busy")?.as_mut().ok_or("busy")?.rename(&id, &name)?;
    refresh(window.app_handle());
    Ok(())
}

#[tauri::command(async)]
pub fn devices_forget(window: WebviewWindow, id: String) -> Result<(), String> {
    devices_window(&window)?;
    PAIRED.lock().map_err(|_| "busy")?.as_mut().ok_or("busy")?.forget(&id)?;
    if let Some(o) = OPEN.lock().map_err(|_| "busy")?.as_mut() {
        o.queues.remove(&id);
    }
    refresh(window.app_handle());
    Ok(())
}

// ── is the screen locked? ────────────────────────────────────────────────────

/// macOS says so in the session's own description. (On Linux, lock.rs watches for it.)
#[cfg(target_os = "macos")]
fn screen_locked() -> bool {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::boolean::CFBoolean;
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::string::CFString;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGSessionCopyCurrentDictionary() -> CFDictionaryRef;
    }
    // Safety: takes nothing; returns null or a dictionary that is ours to release.
    let session: CFDictionary<CFString, CFType> = unsafe {
        let d = CGSessionCopyCurrentDictionary();
        if d.is_null() {
            return false;
        }
        CFDictionary::wrap_under_create_rule(d)
    };
    let locked = session.find(CFString::from_static_string("CGSSessionScreenIsLocked")).and_then(|v| v.downcast::<CFBoolean>());
    locked.is_some_and(bool::from)
}

#[cfg(not(target_os = "macos"))]
fn screen_locked() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A connected pair on this computer, without the listener.
    fn pair() -> (TcpStream, TcpStream) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let a = TcpStream::connect(l.local_addr().unwrap()).unwrap();
        (a, l.accept().unwrap().0)
    }

    #[test]
    fn reads_one_line_and_no_more_than_it_should() {
        let (mut a, mut b) = pair();
        a.write_all(b"M hel").unwrap();
        a.write_all(b"lo\nM more\n").unwrap();
        assert_eq!(read_line(&mut b, 100).as_deref(), Some("M hello"));
        let (mut a, mut b) = pair();
        a.write_all(&[b'x'; 9000]).unwrap();
        assert_eq!(read_line(&mut b, 5000), None);
        let (mut a, mut b) = pair();
        a.write_all(b"\xff\xfe\n").unwrap();
        assert_eq!(read_line(&mut b, 100), None);
        let (a, mut b) = pair();
        drop(a);
        assert_eq!(read_line(&mut b, 100), None);
    }

    #[test]
    fn a_slow_sender_is_dropped_in_time() {
        let (mut a, mut b) = pair();
        std::thread::spawn(move || {
            while a.write_all(b"x").is_ok() {
                std::thread::sleep(Duration::from_millis(200));
            }
        });
        let start = Instant::now();
        assert_eq!(read_line(&mut b, 1000), None);
        assert!(start.elapsed() < PATIENCE + Duration::from_secs(1));
    }

    #[test]
    fn callers_from_outside_tailscale_get_nothing() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let at = l.local_addr().unwrap();
        let alive = Arc::new(AtomicBool::new(true));
        listen(l, alive.clone(), |_, _| panic!("read a stranger's line"));
        let mut s = TcpStream::connect(at).unwrap();
        let _ = s.write_all(b"M {}\n");
        s.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        assert!(matches!(s.read(&mut [0; 8]), Ok(0) | Err(_)));
        alive.store(false, Ordering::Relaxed);
    }

    #[test]
    fn only_hellos_go_unrecorded() {
        assert!(!lasting(r#"{"v":1,"t":"hello"}"#));
        for m in [r#"{"t":"depart"}"#, "not json", "[]"] {
            assert!(lasting(m));
        }
    }
}
