fn main() {
    // The app's own commands, declared so a capability can grant them to the (remote) companion page.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["over_mote", "probe_result"])),
    )
    .expect("tauri build");
}
