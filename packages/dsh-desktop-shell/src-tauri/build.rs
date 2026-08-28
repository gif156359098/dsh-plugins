fn main() {
    // 显式监听图标源（2026-08-26 教训：tauri-build 未声明 rerun-if-changed 覆盖
    // icons/*，改图标后 cargo 复用缓存的 resource.rc/lib，exe 内嵌图标不更新——
    // 现场证据：resource.rc mtime 早于 icon.ico，任务栏/文件图标显示旧版）。
    // 路径相对 package root（src-tauri/）。
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/source.svg");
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
                // 2026-08-28 修复：封面壁纸命令此前漏登记，导致 allow-splash-wallpaper
                // 权限未生成、capabilities 无法引用，前端 invoke 被 ACL 拒绝
                // （封面永远纯色）。与其余命令同格式。
                "splash_wallpaper",
                // 2026-08-31：主题跨 webview 同步命令（P1-2），与其余命令同格式。
                "shell_theme_sync",
            ])),
    )
    .expect("failed to run tauri-build");
}
