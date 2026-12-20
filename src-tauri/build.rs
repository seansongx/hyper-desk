fn main() {
    // Only elevate packaged builds with embedded assets, never the Vite client.
    if !tauri_build::is_dev() && std::env::var("PROFILE").as_deref() == Ok("release") {
        let windows = tauri_build::WindowsAttributes::new()
            .app_manifest(include_str!("windows-app-manifest.xml"));
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("failed to embed Windows application manifest");
    } else {
        tauri_build::build();
    }
}
