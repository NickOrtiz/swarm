// The clipboard (U2, docs/ASSISTANT.md): read once, only when the owner asks Mote to save it. Never
// watched. Anything a password manager marked as secret is refused.

use tauri::WebviewWindow;

const MAX_CHARS: usize = 15_000;

fn check(text: String) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("There's no text on the clipboard.".into());
    }
    if text.chars().count() > MAX_CHARS {
        return Err("That's too long for one note.".into());
    }
    Ok(text)
}

const SECRET: &str = "That was marked as a secret (a password, perhaps), so I left it alone.";

#[cfg(target_os = "macos")]
fn read() -> Result<String, String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    let board = NSPasteboard::generalPasteboard();
    let types = board.types().ok_or("There's no text on the clipboard.")?;
    // The markers password managers use: nspasteboard.org.
    if types.iter().any(|t| matches!(t.to_string().as_str(), "org.nspasteboard.ConcealedType" | "org.nspasteboard.TransientType")) {
        return Err(SECRET.into());
    }
    let text = board.stringForType(unsafe { NSPasteboardTypeString });
    Ok(text.map(|s| s.to_string()).unwrap_or_default())
}

#[cfg(not(target_os = "macos"))]
fn read() -> Result<String, String> {
    let run = |args: &[&str]| {
        let out = std::process::Command::new("wl-paste").args(args).output().map_err(|_| "Saving the clipboard needs wl-clipboard here.")?;
        Ok::<_, String>(String::from_utf8_lossy(&out.stdout).into_owned())
    };
    if run(&["--list-types"])?.contains("x-kde-passwordManagerHint") {
        return Err(SECRET.into());
    }
    run(&["--no-newline", "--type", "text"])
}

/// The error is a sentence for the owner.
#[tauri::command(async)]
pub fn clipboard_text(window: WebviewWindow) -> Result<String, String> {
    if window.label() != super::MOTE {
        return Err("not allowed".into());
    }
    check(read()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_empty_and_huge() {
        assert!(check(" \n".into()).is_err());
        assert!(check("x".repeat(MAX_CHARS + 1)).is_err());
        assert_eq!(check("a\nb".into()).unwrap(), "a\nb");
    }
}
