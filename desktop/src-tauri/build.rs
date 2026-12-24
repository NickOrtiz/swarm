fn main() {
    // macOS: Mote's ears (ears/main.swift), compiled to the sidecar path tauri.macos.conf.json bundles.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_ears();
        build_windows();
    }
    // The app's own commands, declared so the capability can grant them to the companion page.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "set_over_mote",
            "set_input_region",
            "companion_status",
            "ears_start",
            "ears_stop",
            "environment_watch",
            "vault_read",
            "vault_write",
            "vault_remove",
            "vault_open",
            "vault_watch",
            "launch_list",
            "launch_open",
            "reminder_add",
            "reminder_list",
            "reminder_remove",
            "clipboard_text",
            "travel_send",
            "travel_save",
            "travel_saved",
            "devices_state",
            "devices_on",
            "devices_own",
            "devices_news",
            "devices_reminders",
            "devices_memory",
            "devices_code",
            "devices_ask",
            "devices_rename",
            "devices_forget",
            "settings_state",
            "settings_set",
            "settings_do",
            "memory_save",
            "memory_saved",
            "voice_state",
            "voice_say",
        ])),
    )
    .expect("tauri build");
}

fn build_ears() {
    println!("cargo:rerun-if-changed=ears/main.swift");
    println!("cargo:rerun-if-changed=ears/Info.plist");
    let target = std::env::var("TARGET").expect("TARGET");
    let swift_target = if target.starts_with("aarch64") { "arm64-apple-macos12" } else { "x86_64-apple-macos12" };
    std::fs::create_dir_all("binaries").expect("binaries/");
    let out = format!("binaries/mote-ears-{target}");
    let status = std::process::Command::new("xcrun")
        .args(["swiftc", "-O", "-target", swift_target, "-o", &out, "ears/main.swift"])
        .args(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", "ears/Info.plist"])
        .status()
        .expect("xcrun swiftc (install the Xcode Command Line Tools)");
    assert!(status.success(), "building ears/main.swift failed");
}

/// macOS: the window helper for perching (windows/main.swift): rectangles only, no permission prompt.
fn build_windows() {
    println!("cargo:rerun-if-changed=windows/main.swift");
    let target = std::env::var("TARGET").expect("TARGET");
    let swift_target = if target.starts_with("aarch64") { "arm64-apple-macos12" } else { "x86_64-apple-macos12" };
    std::fs::create_dir_all("binaries").expect("binaries/");
    let out = format!("binaries/mote-windows-{target}");
    let status = std::process::Command::new("xcrun")
        .args(["swiftc", "-O", "-target", swift_target, "-o", &out, "windows/main.swift"])
        .status()
        .expect("xcrun swiftc (install the Xcode Command Line Tools)");
    assert!(status.success(), "building windows/main.swift failed");
}
