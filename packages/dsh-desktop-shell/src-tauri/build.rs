fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            // 为 app 自定义命令生成 ACL 权限（allow-<command> / deny-<command>，
            // 标识符下划线转连字符），供 capabilities 引用，使远程 URL 页面可调用该命令。
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "titlebar_action",
                "shell_retry",
                "shell_get_state",
                "shell_navigate",
                "shell_mark",
                "shell_open_external",
                "notify",
            ])),
    )
    .expect("failed to run tauri-build");
}
