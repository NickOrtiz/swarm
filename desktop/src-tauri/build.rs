fn main() {
    // The app's own commands, declared so the capability can grant them to the companion page.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["set_over_mote", "set_input_region", "companion_status"])),
    )
    .expect("tauri build");
}
