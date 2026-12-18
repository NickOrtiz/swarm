fn main() {
    // macOS: Mote's ears (ears/main.swift), compiled to the sidecar path tauri.macos.conf.json bundles.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        build_ears();
    }
    // The app's own commands, declared so the capability can grant them to the companion page.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "set_over_mote",
            "set_input_region",
            "set_surface_width",
            "companion_status",
            "ears_start",
            "ears_stop",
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
