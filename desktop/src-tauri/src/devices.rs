// The owner's paired devices (docs/TRAVEL.md, "Connection"): pairing with a one-time code, and signing what
// they send each other. Being on the same network is never enough. No network code here: this makes and
// checks the text that a connection carries. The keys stay in this process and its file; the page never
// sees them.
//
// Signing proves who sent a message and that it arrives once. It doesn't hide it: the connection
// (Tailscale) encrypts.

use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

/// A code works once, for this long.
pub const CODE_FOR: Duration = Duration::from_secs(10 * 60);
/// Longest message taken off the wire. Five full notes fit.
pub const MAX_SEALED: usize = 32 * 1024;
const MAX_NAME: usize = 40;
/// Numbers are claimed on disk this many at a time, so none is used twice, even after a crash.
const CLAIM: u64 = 1000;
/// Messages may overtake each other by this many.
const WINDOW: u64 = 64;
/// No letters or digits that look alike (Crockford's base 32).
const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SECRET_LEN: usize = 20; // 100 bits
/// The address of the device showing the code comes first, so the owner never types one.
const ADDRESS_LEN: usize = 5;
const CODE_LEN: usize = ADDRESS_LEN + SECRET_LEN;
/// Where Mote listens; the few after it are for a second copy (tests).
pub const PORT: u16 = 46683;
pub const PORTS: u16 = 8;

type Key = [u8; 32];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize)]
struct Paired {
    #[serde(flatten)]
    device: Device,
    /// Its Tailscale address, and the port Mote listens on there.
    addr: SocketAddrV4,
    key: String,
    /// The highest number taken from it, as last saved.
    seen: u64,
}

#[derive(Serialize, Deserialize)]
struct Saved {
    v: u32,
    me: Device,
    /// Numbers below this may have been used.
    claimed: u64,
    devices: Vec<Paired>,
}

/// Either half of pairing. The device with the code answers a request with one of its own.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Introduction {
    v: u32,
    from: Device,
    port: u16,
    nonce: String,
    mac: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sealed {
    v: u32,
    from: String,
    to: String,
    n: u64,
    body: String,
    mac: String,
}

/// Numbers seen from one device since this started.
struct Seen {
    top: u64,
    /// Bit i: `top - i` was taken.
    taken: u64,
}

pub struct Devices {
    file: PathBuf,
    saved: Saved,
    next: u64,
    seen: HashMap<String, Seen>,
    /// The code on show here, if any.
    offered: Option<(Key, Instant)>,
    /// A request sent from here, waiting for its answer.
    asked: Option<(Key, String, SocketAddrV4)>,
}

impl Devices {
    /// Read `devices.json` in `dir`, or start one. A file that can't be read is an error, never replaced:
    /// it holds the pairings.
    pub fn load(dir: &Path, name: &str) -> Result<Devices, String> {
        let file = dir.join("devices.json");
        let saved = match fs::read(&file) {
            Ok(bytes) => {
                let s: Saved = serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", file.display()))?;
                if s.v != 1 || !device_ok(&s.me) || s.devices.iter().any(|p| !device_ok(&p.device) || !on_tailnet(*p.addr.ip()) || key_of(&p.key).is_none()) {
                    return Err(format!("{} isn't something this version can read", file.display()));
                }
                s
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let me = Device { id: hex(&random::<8>()?), name: clean_name(name).unwrap_or_else(|| "computer".into()) };
                Saved { v: 1, me, claimed: 0, devices: Vec::new() }
            }
            Err(e) => return Err(format!("{}: {e}", file.display())),
        };
        let next = saved.claimed;
        Ok(Devices { file, saved, next, seen: HashMap::new(), offered: None, asked: None })
    }

    pub fn me(&self) -> &Device {
        &self.saved.me
    }

    pub fn paired(&self) -> impl Iterator<Item = &Device> {
        self.saved.devices.iter().map(|p| &p.device)
    }

    pub fn address(&self, id: &str) -> Option<SocketAddrV4> {
        self.saved.devices.iter().find(|p| p.device.id == id).map(|p| p.addr)
    }

    /// What the owner calls a device (or this one, which the others hear when pairing).
    pub fn rename(&mut self, id: &str, name: &str) -> Result<(), String> {
        let name = clean_name(name).ok_or("it needs a name")?;
        if id == self.saved.me.id {
            self.saved.me.name = name;
        } else {
            self.saved.devices.iter_mut().find(|p| p.device.id == id).ok_or("not paired with that device")?.device.name = name;
        }
        self.save()
    }

    /// Stop trusting a device, at once.
    pub fn forget(&mut self, id: &str) -> Result<(), String> {
        self.saved.devices.retain(|p| p.device.id != id);
        self.seen.remove(id);
        self.save()
    }

    // ── pairing ──────────────────────────────────────────────────────────────

    /// The code to type on the other device. Replaces any earlier one.
    pub fn offer(&mut self, here: SocketAddrV4, now: Instant) -> Result<String, String> {
        // 32 letters: each random byte picks one evenly.
        let mut code = write_address(here).ok_or("not on Tailscale")?;
        code.extend(random::<SECRET_LEN>()?.iter().map(|b| LETTERS[(b % 32) as usize] as char));
        self.offered = Some((code_key(&code), now + CODE_FOR));
        Ok(code.as_bytes().chunks(5).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("-"))
    }

    pub fn stop_offering(&mut self) {
        self.offered = None;
    }

    pub fn offering(&mut self, now: Instant) -> bool {
        if self.offered.as_ref().is_some_and(|(_, until)| now >= *until) {
            self.offered = None;
        }
        self.offered.is_some()
    }

    /// The owner typed the other device's code here: what to send it, and where. `port` is where Mote
    /// listens here.
    pub fn ask(&mut self, typed: &str, port: u16) -> Result<(String, SocketAddrV4), String> {
        let code = read_code(typed).ok_or("that isn't a pairing code")?;
        let addr = read_address(&code).ok_or("that isn't a pairing code")?;
        let key = code_key(&code);
        let nonce = hex(&random::<16>()?);
        let request = introduce(&key, "ask", self.me(), port, &nonce, "");
        self.asked = Some((key, nonce, addr));
        Ok((request, addr))
    }

    /// A request arrived from `ip`. With the right code: paired here, and what to answer.
    pub fn answer(&mut self, request: &str, ip: Ipv4Addr, now: Instant) -> Result<(Device, String), String> {
        self.offering(now);
        let (key, _) = self.offered.as_ref().ok_or("not pairing now")?;
        let key = *key;
        let theirs = read_introduction(&key, "ask", request, "")?;
        if theirs.from.id == self.saved.me.id {
            return Err("that's this device".into());
        }
        let nonce = hex(&random::<16>()?);
        let reply = introduce(&key, "answer", self.me(), 0, &nonce, &theirs.nonce);
        let shared = shared_key(&key, &theirs.from.id, &theirs.nonce, &self.saved.me.id, &nonce);
        self.add(theirs.from.clone(), SocketAddrV4::new(ip, theirs.port), shared)?;
        self.offered = None; // once only
        Ok((theirs.from, reply))
    }

    /// The answer to `ask` arrived: paired here too.
    pub fn finish(&mut self, reply: &str) -> Result<Device, String> {
        let (key, nonce, addr) = self.asked.clone().ok_or("not pairing now")?;
        let theirs = read_introduction(&key, "answer", reply, &nonce)?;
        if theirs.from.id == self.saved.me.id {
            return Err("that's this device".into());
        }
        let shared = shared_key(&key, &self.saved.me.id, &nonce, &theirs.from.id, &theirs.nonce);
        self.add(theirs.from.clone(), addr, shared)?;
        self.asked = None;
        Ok(theirs.from)
    }

    fn add(&mut self, device: Device, addr: SocketAddrV4, key: Key) -> Result<(), String> {
        if !on_tailnet(*addr.ip()) || !(PORT..PORT + PORTS).contains(&addr.port()) {
            return Err("not on Tailscale".into());
        }
        self.seen.remove(&device.id);
        self.saved.devices.retain(|p| p.device.id != device.id);
        self.saved.devices.push(Paired { device, addr, key: hex(&key), seen: 0 });
        self.save()
    }

    // ── messages ─────────────────────────────────────────────────────────────

    /// Sign a message for a paired device.
    pub fn seal(&mut self, to: &str, body: &str) -> Result<String, String> {
        let key = self.key(to).ok_or("not paired with that device")?;
        if self.next >= self.saved.claimed {
            self.saved.claimed = self.next + CLAIM;
            if let Err(e) = self.save() {
                self.saved.claimed = self.next; // not claimed: try again next time
                return Err(e);
            }
        }
        let n = self.next + 1;
        self.next = n;
        let from = self.saved.me.id.clone();
        let mac = hex(&sign(&key, &["message", &from, to, &n.to_string(), body]).finalize().into_bytes());
        let sealed = serde_json::to_string(&Sealed { v: 1, from, to: to.into(), n, body: body.into(), mac }).map_err(|e| e.to_string())?;
        if sealed.len() > MAX_SEALED {
            return Err("too long".into());
        }
        Ok(sealed)
    }

    /// Check a message that arrived: who it's from, and what it says. Each is taken once. `lasting` says
    /// whether it matters that it's never taken again even after a restart (anything but a regular hello,
    /// which would otherwise be written to disk every second or so).
    pub fn open(&mut self, wire: &str, lasting: impl Fn(&str) -> bool) -> Result<(Device, String), String> {
        if wire.len() > MAX_SEALED {
            return Err("too long".into());
        }
        let m: Sealed = serde_json::from_str(wire).map_err(|_| "not a message")?;
        if m.v != 1 || m.to != self.saved.me.id {
            return Err("not for this device".into());
        }
        let key = self.key(&m.from).ok_or("not paired")?;
        check(sign(&key, &["message", &m.from, &m.to, &m.n.to_string(), &m.body]), &m.mac)?;

        let i = self.saved.devices.iter().position(|p| p.device.id == m.from).ok_or("not paired")?;
        let floor = self.saved.devices[i].seen;
        // After a restart, everything up to the last saved number counts as taken.
        let seen = self.seen.entry(m.from.clone()).or_insert(Seen { top: floor, taken: u64::MAX });
        if m.n > seen.top {
            let by = m.n - seen.top;
            seen.taken = if by >= WINDOW { 1 } else { (seen.taken << by) | 1 };
            seen.top = m.n;
        } else {
            let back = seen.top - m.n;
            if back >= WINDOW || seen.taken & (1 << back) != 0 {
                return Err("seen before".into());
            }
            seen.taken |= 1 << back;
        }
        if lasting(&m.body) {
            self.saved.devices[i].seen = seen.top;
            self.save()?;
        }
        Ok((self.saved.devices[i].device.clone(), m.body))
    }

    fn key(&self, id: &str) -> Option<Key> {
        self.saved.devices.iter().find(|p| p.device.id == id).and_then(|p| key_of(&p.key))
    }

    fn save(&self) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(&self.saved).map_err(|e| e.to_string())?;
        write_private(&self.file, &json)
    }
}

/// Written beside and moved into place, readable by the owner only. On disk once this returns.
pub fn write_private(file: &Path, bytes: &[u8]) -> Result<(), String> {
    let text = |e: std::io::Error| e.to_string();
    let temp = file.with_extension("json.new");
    let _ = fs::remove_file(&temp);
    let mut f = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&temp).map_err(text)?;
    f.write_all(bytes).and_then(|_| f.sync_all()).map_err(text)?;
    fs::rename(&temp, file).map_err(text)
}

/// A MAC over the parts, each with its length first, so no two lists of parts read the same.
fn sign(key: &Key, parts: &[&str]) -> Hmac<Sha256> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("any length works");
    for p in ["swarm-travel-1"].iter().chain(parts) {
        mac.update(&(p.len() as u64).to_be_bytes());
        mac.update(p.as_bytes());
    }
    mac
}

/// Compared in constant time.
fn check(mac: Hmac<Sha256>, given: &str) -> Result<(), String> {
    let given = key_of(given).ok_or("wrong signature")?;
    mac.verify_slice(&given).map_err(|_| "wrong signature".into())
}

fn code_key(code: &str) -> Key {
    sign(&[0; 32], &["code", code]).finalize().into_bytes().into()
}

/// New for every pairing, and tied to both devices.
fn shared_key(code: &Key, asker: &str, asker_nonce: &str, answerer: &str, answerer_nonce: &str) -> Key {
    sign(code, &["key", asker, asker_nonce, answerer, answerer_nonce]).finalize().into_bytes().into()
}

fn introduce(code: &Key, step: &str, me: &Device, port: u16, nonce: &str, to_nonce: &str) -> String {
    let mac = hex(&sign(code, &[step, &me.id, &me.name, &port.to_string(), nonce, to_nonce]).finalize().into_bytes());
    serde_json::to_string(&Introduction { v: 1, from: me.clone(), port, nonce: nonce.into(), mac }).expect("plain strings")
}

fn read_introduction(code: &Key, step: &str, wire: &str, to_nonce: &str) -> Result<Introduction, String> {
    if wire.len() > 1024 {
        return Err("too long".into());
    }
    let m: Introduction = serde_json::from_str(wire).map_err(|_| "not a pairing message")?;
    if m.v != 1 || !device_ok(&m.from) || m.nonce.len() != 32 {
        return Err("not a pairing message".into());
    }
    check(sign(code, &[step, &m.from.id, &m.from.name, &m.port.to_string(), &m.nonce, to_nonce]), &m.mac).map_err(|_| "wrong code")?;
    Ok(m)
}

/// As typed: any case, spaces and dashes ignored, O for 0 and I or L for 1.
fn read_code(typed: &str) -> Option<String> {
    let mut code = String::new();
    for c in typed.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let c = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        if !c.is_ascii() || !LETTERS.contains(&(c as u8)) || code.len() == CODE_LEN {
            return None;
        }
        code.push(c);
    }
    (code.len() == CODE_LEN).then_some(code)
}

/// Tailscale gives every device an address in 100.64.0.0/10.
pub fn on_tailnet(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 100 && (64..128).contains(&b)
}

/// The 22 bits that vary, and which port, as 5 letters.
fn write_address(at: SocketAddrV4) -> Option<String> {
    let port = at.port().checked_sub(PORT).filter(|p| *p < PORTS)?;
    if !on_tailnet(*at.ip()) {
        return None;
    }
    let bits = (u32::from(*at.ip()) & 0x3f_ffff) << 3 | u32::from(port);
    Some((0..ADDRESS_LEN).rev().map(|i| LETTERS[(bits >> (5 * i)) as usize & 31] as char).collect())
}

fn read_address(code: &str) -> Option<SocketAddrV4> {
    let mut bits = 0u32;
    for b in code.bytes().take(ADDRESS_LEN) {
        bits = bits << 5 | LETTERS.iter().position(|l| *l == b)? as u32;
    }
    let ip = Ipv4Addr::from(u32::from(Ipv4Addr::new(100, 64, 0, 0)) | bits >> 3);
    Some(SocketAddrV4::new(ip, PORT + (bits & 7) as u16))
}

fn device_ok(d: &Device) -> bool {
    d.id.len() == 16 && d.id.bytes().all(|b| b.is_ascii_hexdigit()) && clean_name(&d.name).as_deref() == Some(d.name.as_str())
}

fn clean_name(raw: &str) -> Option<String> {
    // No control characters, and none that reorder the text around them.
    let odd = |c: char| c.is_control() || matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
    let kept: String = raw.chars().filter(|c| !odd(*c)).take(MAX_NAME).collect();
    let name = kept.trim().to_string();
    (!name.is_empty()).then_some(name)
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0u8; N];
    fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut bytes)).map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn key_of(hex: &str) -> Option<Key> {
    if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let mut key = [0u8; 32];
    for (i, k) in key.iter_mut().enumerate() {
        *k = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).ok()?;
    }
    Some(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Temp {
            let d = std::env::temp_dir().join(format!("mote-dev-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&d);
            fs::create_dir_all(&d).unwrap();
            Temp(d)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const IP_A: Ipv4Addr = Ipv4Addr::new(100, 105, 68, 23);
    const IP_B: Ipv4Addr = Ipv4Addr::new(100, 118, 128, 5);
    const AT: SocketAddrV4 = SocketAddrV4::new(IP_A, PORT);
    const YES: fn(&str) -> bool = |_| true;
    const NO: fn(&str) -> bool = |_| false;

    fn pair(a: &mut Devices, b: &mut Devices) {
        let code = a.offer(AT, Instant::now()).unwrap();
        let (request, _) = b.ask(&code, PORT).unwrap();
        let (who, reply) = a.answer(&request, IP_B, Instant::now()).unwrap();
        assert_eq!(&who, b.me());
        assert_eq!(&b.finish(&reply).unwrap(), a.me());
    }

    fn two(name: &str) -> (Temp, Temp, Devices, Devices) {
        let (da, db) = (Temp::new(&format!("{name}-a")), Temp::new(&format!("{name}-b")));
        let mut a = Devices::load(&da.0, "Mac").unwrap();
        let mut b = Devices::load(&db.0, "Laptop").unwrap();
        pair(&mut a, &mut b);
        (da, db, a, b)
    }

    #[test]
    fn pairs_with_the_code_and_remembers() {
        let (da, _db, mut a, mut b) = two("pair");
        let sealed = b.seal(&a.me().id.clone(), "hi").unwrap();
        assert_eq!(a.open(&sealed, YES).unwrap(), (b.me().clone(), "hi".into()));
        let file = da.0.join("devices.json");
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let mut again = Devices::load(&da.0, "ignored").unwrap();
        assert_eq!(again.me(), a.me());
        let sealed = b.seal(&a.me().id.clone(), "still").unwrap();
        assert_eq!(again.open(&sealed, YES).unwrap().1, "still");
    }

    #[test]
    fn a_code_is_forgiving_to_type_and_strict_otherwise() {
        assert_eq!(read_code("abcde-01234 FGHJK-mnpqr stvwx").as_deref(), Some("ABCDE01234FGHJKMNPQRSTVWX"));
        assert_eq!(read_code("oil00-00000-00000-00000-00000").as_deref(), Some("0110000000000000000000000"));
        for bad in ["", "ABCDE", "ABCDE-01234-FGHJK-MNPQR-STVWXY", "UUUUU-01234-FGHJK-MNPQR-STVWX", "ÀBCDE-01234-FGHJK-MNPQR-STVWX"] {
            assert_eq!(read_code(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_code_says_where_and_each_learns_the_others_address() {
        for (ip, port) in [(IP_A, PORT), (IP_B, PORT + 7), (Ipv4Addr::new(100, 64, 0, 0), PORT), (Ipv4Addr::new(100, 127, 255, 255), PORT + 1)] {
            let at = SocketAddrV4::new(ip, port);
            assert_eq!(read_address(&write_address(at).unwrap()), Some(at));
        }
        for at in [SocketAddrV4::new(Ipv4Addr::new(192, 168, 1, 2), PORT), SocketAddrV4::new(Ipv4Addr::new(100, 128, 0, 1), PORT), SocketAddrV4::new(IP_A, 80)] {
            assert_eq!(write_address(at), None);
        }
        let (_da, _db, a, b) = two("address");
        assert_eq!(b.address(&a.me().id), Some(AT));
        assert_eq!(a.address(&b.me().id), Some(SocketAddrV4::new(IP_B, PORT)));
    }

    #[test]
    fn a_wrong_late_or_used_code_pairs_nothing() {
        let (da, db) = (Temp::new("code-a"), Temp::new("code-b"));
        let mut a = Devices::load(&da.0, "Mac").unwrap();
        let mut b = Devices::load(&db.0, "Laptop").unwrap();
        let now = Instant::now();
        let (request, _) = b.ask("00000-00000-00000-00000-00000", PORT).unwrap();
        assert_eq!(a.answer(&request, IP_B, now).unwrap_err(), "not pairing now");
        let code = a.offer(AT, now).unwrap();
        assert_eq!(a.answer(&request, IP_B, now).unwrap_err(), "wrong code");
        let (request, _) = b.ask(&code, PORT).unwrap();
        assert_eq!(a.answer(&request, IP_B, now + CODE_FOR).unwrap_err(), "not pairing now");
        let code = a.offer(AT, now).unwrap();
        let (request, _) = b.ask(&code, PORT).unwrap();
        let (_, reply) = a.answer(&request, IP_B, now).unwrap();
        assert_eq!(a.answer(&request, IP_B, now).unwrap_err(), "not pairing now"); // once only
        // An answer to some other request, or one that was changed, is refused.
        assert!(b.finish(&reply.replace("Mac", "Mad")).is_err());
        assert!(b.finish(&request).is_err());
        assert_eq!(b.paired().count(), 0);
        b.finish(&reply).unwrap();
        assert_eq!(b.paired().count(), 1);
    }

    #[test]
    fn refuses_what_was_changed_misdirected_or_forged() {
        let (_da, _db, mut a, mut b) = two("forge");
        let to = a.me().id.clone();
        let sealed = b.seal(&to, "back up").unwrap();
        for bad in [sealed.replace("back up", "wipe it"), sealed.replace("\"n\":1,", "\"n\":2,"), sealed.replace("\"v\":1", "\"v\":2"), "{}".into(), "x".repeat(MAX_SEALED + 1)] {
            assert_ne!(bad, sealed);
            assert!(a.open(&bad, YES).is_err());
        }
        assert!(b.open(&sealed, YES).is_err()); // its own, sent back
        // A third device, paired with the Mac only, can't speak as the laptop.
        let dc = Temp::new("forge-c");
        let mut c = Devices::load(&dc.0, "Phone").unwrap();
        pair(&mut a, &mut c);
        let (id_b, id_c) = (b.me().id.clone(), c.me().id.clone());
        assert!(a.open(&c.seal(&to, "x").unwrap().replace(&id_c, &id_b), YES).is_err());
        // None of the bad ones used up the real one.
        assert_eq!(a.open(&sealed, YES).unwrap().1, "back up");
    }

    #[test]
    fn takes_each_message_once_in_any_order_also_after_a_restart() {
        let (da, _db, mut a, mut b) = two("once");
        let to = a.me().id.clone();
        let m: Vec<String> = (0..100).map(|i| b.seal(&to, &format!("{i}")).unwrap()).collect();
        for i in [0, 2, 1, 70, 69, 10] {
            assert_eq!(a.open(&m[i], YES).unwrap().1, i.to_string());
        }
        for i in [0, 1, 2, 10, 69, 70] {
            assert!(a.open(&m[i], YES).is_err(), "{i} twice");
        }
        assert!(a.open(&m[5], YES).is_err()); // too old to tell
        a.open(&m[80], NO).unwrap(); // a hello: not written down
        let mut again = Devices::load(&da.0, "").unwrap();
        for i in [0, 60, 69, 70] {
            assert!(again.open(&m[i], YES).is_err(), "{i} after a restart");
        }
        assert!(again.open(&m[81], YES).is_ok());
    }

    #[test]
    fn never_reuses_a_number_after_a_crash() {
        let (_da, db, mut a, mut b) = two("crash");
        let to = a.me().id.clone();
        for i in 0..(CLAIM + 5) {
            a.open(&b.seal(&to, "x").unwrap(), NO).unwrap_or_else(|e| panic!("{i}: {e}"));
        }
        drop(b);
        let mut b = Devices::load(&db.0, "").unwrap();
        a.open(&b.seal(&to, "new").unwrap(), YES).unwrap();
    }

    #[test]
    fn forgets_and_pairs_again_with_a_new_key() {
        let (_da, _db, mut a, mut b) = two("forget");
        let to = a.me().id.clone();
        let old = b.seal(&to, "old").unwrap();
        a.forget(&b.me().id.clone()).unwrap();
        assert_eq!(a.open(&old, YES).unwrap_err(), "not paired");
        pair(&mut a, &mut b);
        assert_eq!(a.paired().count(), 1);
        assert!(a.open(&old, YES).is_err());
        assert!(a.open(&b.seal(&to, "new").unwrap(), YES).is_ok());
    }

    #[test]
    fn a_damaged_file_is_left_alone() {
        let d = Temp::new("damaged");
        fs::write(d.0.join("devices.json"), "{").unwrap();
        assert!(Devices::load(&d.0, "Mac").is_err());
        assert_eq!(fs::read_to_string(d.0.join("devices.json")).unwrap(), "{");
    }

    #[test]
    fn names_are_plain() {
        assert_eq!(clean_name(" Nick\u{202e}'s\n Mac ").as_deref(), Some("Nick's Mac"));
        assert_eq!(clean_name("\u{7}"), None);
    }
}
