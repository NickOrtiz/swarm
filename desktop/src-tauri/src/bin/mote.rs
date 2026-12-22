// `mote`: sends one command to the running Mote app over its control socket (L2, docs/spikes/LINUX.md;
// the app's side is src/control.rs). For Hyprland key bindings and Waybar, where global shortcuts
// don't exist. The standard library only, so it starts at once.
//
//   mote toggle | summon | dismiss | ask | privacy-stop
//   mote wander|quiet|voice|captions on|off
//   mote status             one JSON line for Waybar
//   mote status --follow    a line now and one per change; waits for Mote when it isn't running
//
// Exit status: 0 done, 1 Mote refused it, 2 not a command, 3 Mote isn't running.

#[cfg(unix)]
fn main() {
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::net::UnixStream;
    use std::path::PathBuf;
    use std::process::exit;
    use std::time::Duration;

    const USAGE: &str = "\
usage: mote <command>
  toggle | summon | dismiss | ask | privacy-stop
  wander on|off   quiet on|off   voice on|off   captions on|off
  status [--follow]   (JSON for Waybar's custom module)";
    const OFF: &str = r#"{"text":"","alt":"off","class":["off"],"tooltip":"Mote isn't running"}"#;

    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "help" | "-h" | "--help") {
        println!("{USAGE}");
        exit(if args.is_empty() { 2 } else { 0 });
    }
    let line = args.join(" ");
    if line.len() > 64 || line.contains(char::is_control) {
        eprintln!("{USAGE}");
        exit(2);
    }
    let Some(sock) = std::env::var_os("MOTE_CONTROL_SOCKET").map(PathBuf::from).or_else(|| {
        std::env::var_os("XDG_RUNTIME_DIR").map(|d| PathBuf::from(d).join("swarm").join("mote.sock"))
    }) else {
        eprintln!("mote: XDG_RUNTIME_DIR isn't set");
        exit(3);
    };
    let connect = || {
        let mut c = UnixStream::connect(&sock).ok()?;
        writeln!(c, "{line}").ok()?;
        Some(BufReader::new(c))
    };

    if line == "status --follow" {
        // Waybar keeps this running: it never exits on its own, only when Waybar stops reading.
        let mut out = std::io::stdout().lock();
        let mut said_off = false;
        loop {
            if let Some(reader) = connect() {
                said_off = false;
                for l in reader.lines() {
                    let Ok(l) = l else { break };
                    if l.starts_with("error:") {
                        eprintln!("mote: {}", &l[7..]);
                        exit(1);
                    }
                    if writeln!(out, "{l}").and_then(|_| out.flush()).is_err() {
                        exit(0);
                    }
                }
            }
            if !said_off {
                if writeln!(out, "{OFF}").and_then(|_| out.flush()).is_err() {
                    exit(0);
                }
                said_off = true;
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    }

    let Some(mut reader) = connect() else {
        if line == "status" {
            println!("{OFF}");
            exit(0);
        }
        eprintln!("mote: Mote isn't running (start mote-desktop first)");
        exit(3);
    };
    let _ = reader.get_ref().set_read_timeout(Some(Duration::from_secs(5)));
    let mut reply = String::new();
    let _ = reader.read_line(&mut reply);
    let reply = reply.trim_end();
    match reply.strip_prefix("error: ") {
        Some(why) if why.starts_with("that's not a command") => {
            eprintln!("mote: {why}\n{USAGE}");
            exit(2);
        }
        Some(why) => {
            eprintln!("mote: {why}");
            exit(1);
        }
        None if reply == "ok" => {}
        None if reply.is_empty() => {
            eprintln!("mote: no answer");
            exit(1);
        }
        None => println!("{reply}"),
    }
}

#[cfg(not(unix))]
fn main() {
    eprintln!("mote: the control socket is for Linux");
    std::process::exit(2);
}
