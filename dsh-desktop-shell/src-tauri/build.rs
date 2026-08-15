fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            // 为 app 自定义命令生成 ACL 权限（allow-titlebar_action / deny-titlebar_action），
            // 供 capabilities 引用，使远程 URL 页面可调用该命令。
            .app_manifest(tauri_build::AppManifest::new().commands(&["titlebar_action"])),
    )
    .expect("failed to run tauri-build");
}
