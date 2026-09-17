mod launcher;
// 文件名含连字符（brief 指定 window-state.rs），模块名 window_state 需 #[path] 映射
// （Rust 模块解析不做 _/- 归一化，裸 `mod window_state;` 会 E0583）。
#[path = "window-state.rs"]
mod window_state;
#[path = "service-info.rs"]
mod service_info;
#[path = "tray-hint.rs"]
mod tray_hint;
#[path = "aumid-brand.rs"]
mod aumid_brand;
pub mod server;
mod health;

use launcher::{default_launcher_path, load_launcher, LauncherConfig};
use notify_rust::NotificationResponse;
use server::{kill_process_tree, port_open, spawn_server};
use std::sync::{Arc, Mutex};
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

/// 窗口恢复前台后的宽限期：宽限期内的 notify 视为"后台期间排队事件的延迟处理"，
/// 放行展示（任务在后台完成，用户需要提醒）；超出宽限期且窗口在前台则抑制
/// （任务在前台完成，用户已看到结果，切到后台后不应再补弹）。见 notify 注释（8/18 修复）。
const FOREGROUND_RESTORE_GRACE: std::time::Duration = std::time::Duration::from_secs(3);

pub struct ShellState {
    pub config: Option<LauncherConfig>,
    pub launcher_path: std::path::PathBuf,
    // 最近一次推送的启动状态：骨架页加载完成后经 shell_get_state 主动拉取，
    // 消除 setup 期 eval 首推竞态（修复轮 1，Task 4 review concern 2）。
    pub current_state: Option<serde_json::Value>,
    // 启动流程进行中标志：shell_retry 防重入（审查 M3）。
    pub retry_in_flight: bool,
    // 最近一次成功展示的系统通知原始 payload（Task 5）：点击回调派发
    // dsh-desktop:focus 事件时携带原始会话信息；同时作为可观测性留存。
    pub last_notify_payload: Option<serde_json::Value>,
    // 窗口前台时间线（8/18 修复）：WindowEvent::Focused 维护"最近一次进入前台"
    // 时刻。notify 抑制判定用它区分"任务在前台完成"（长期前台 → 抑制）与
    // "任务在后台完成、通知延迟到窗口恢复后处理"（宽限期内 → 放行展示）。
    pub last_focus_enter: Option<std::time::SystemTime>,
    // 壳拉起的服务进程句柄（Task 6）：关闭窗口按配置停服时 take 出来
    // kill_process_tree；run_startup 超时分支 kill 成功后同样 take 置空，
    // 避免对已终止进程重复 taskkill（审查 M4）。
    pub child: Option<std::process::Child>,
    // 壳拉起服务的 stdout 解析出的 dsh web 认证 URL（带 launch token；
    // 0.1.2 起 dsh web 强制 token 认证）。spawn 后由 server.rs 读线程填充；
    // 复用已有服务/未 spawn 时恒为 None。
    pub launch_url: Option<Arc<Mutex<Option<String>>>>,
    // 托盘是否创建成功（修复轮 1）：托盘不可用（创建/菜单失败）时关闭请求
    // 不能走"隐藏"分支（无托盘可恢复，应用看似死了服务还在跑），按
    // closeToTray=false 语义停服放行直接退出。
    pub tray_ok: bool,
    // 窗口状态落盘节流（2026-08-27）：Resized/Moved 节流 + 最大化变化立即写。
    pub last_window_save: Option<std::time::Instant>,
    pub last_window_snapshot: Option<window_state::WindowState>,
    // 窗口状态已应用标记（2026-08-28 bug 修复）：restore_window_state 确认恢复
    // 生效（或超时尽力而为）后置 true，落盘守卫据此放行。此前用
    // current_state.is_none() 判断"封面期"，但启动流程一开始就 push loading 状态
    // （current_state 非 None），守卫失效，封面期拖动/缩放/关闭仍会覆盖记忆状态。
    pub window_state_applied: bool,
    // 托盘首次隐藏提示（2026-08-31，P1-4；2026-09-01 改持久化）：安装后第一次
    // "关闭到托盘"时弹系统通知（"仍在后台运行"），避免用户误以为应用已退出；
    // 置位即落盘 tray-hint.json（见 tray_hint_path），跨进程不再重复提示——
    // 此前为进程内布尔，每次启动后第一次关闭都会再次提示。
    pub tray_hint_shown: bool,
}

// ---- 关闭到托盘（2026-08-19）----
// 配置：launcher.json options.closeToTray（缺省 true）。true → 关闭请求隐藏窗口
// （服务继续，托盘恢复）；false → 停止壳拉起的服务后放行关闭（直接退出）。
// 托盘常驻：左键单击切换窗口显隐；右键菜单「显示窗口 / 退出」（退出同样停服）。

/// 关闭决策（纯函数，最终修复波 I-1 提纯，可单测）：closeToTray=true（config
/// 缺失时缺省 true）且托盘可用（tray_ok）→ 隐藏到托盘；其余 → 停服放行关闭。
fn should_hide_on_close(config: Option<&LauncherConfig>, tray_ok: bool) -> bool {
    config.map(|c| c.options.close_to_tray).unwrap_or(true) && tray_ok
}

/// 窗口恢复统一序列（托盘单击/菜单/通知点击/单实例共用）：show + unminimize + set_focus。
fn show_window(app: &AppHandle) {
    if let Some(w) = app.get_window("main") {
        // 健康埋点（0.1.1）：窗口操作同样跨进程，登记以便卡死时定位。
        let _ = health::traced("window.show", || w.show());
        let _ = health::traced("window.unminimize", || w.unminimize());
        let _ = health::traced("window.set_focus", || w.set_focus());
    }
}

/// 停止壳拉起的服务（Task 6 语义扩展）：take 出 child 句柄，锁外 kill_process_tree；
/// 无句柄（非壳拉起/已退出）no-op。供 CloseRequested（closeToTray=false）与托盘退出共用。
fn stop_shell_started_service(app: &AppHandle) {
    let state = app.state::<Mutex<ShellState>>();
    let child = {
        let mut guard = state.lock().unwrap();
        guard.child.take()
    };
    if let Some(mut c) = child {
        match kill_process_tree(&mut c) {
            Ok(()) => {
                append_log("退出：已终止壳拉起的服务");
                // 服务已停：删除 service.json（宿主卡片显示"未启动"；taskkill 残留由探活兜底）
                if let Err(e) = service_info::remove(&service_info_path()) {
                    append_log(&format!("service-info: 删除失败: {e}"));
                }
            }
            Err(e) => append_log(&format!("退出：终止服务失败: {e}")),
        }
    }
}

#[tauri::command]
fn titlebar_action(webview: tauri::Webview, action: String) -> Result<(), String> {
    // 注意：add_child 之后窗口含多个 webview，is_webview_window=false，
    // WebviewWindow 参数无法解析（"current webview is not a WebviewWindow"），
    // 故用 Webview 参数 + webview.window() 取窗口句柄。见 SPIKE.md。
    let window = webview.window();
    match action.as_str() {
        "minimize" => window.minimize().map_err(|e| e.to_string()),
        "toggle_maximize" => {
            if window.is_maximized().unwrap_or(false) {
                window.unmaximize().map_err(|e| e.to_string())
            } else {
                window.maximize().map_err(|e| e.to_string())
            }
        }
        "close" => window.close().map_err(|e| e.to_string()),
        _ => Err(format!("unknown titlebar action: {action}")),
    }
}

// 主题跨 webview 同步（2026-08-31，P1-2）：内容 webview 上报 Web UI 实际
// color-scheme（THEME_SYNC_SCRIPT 检测 <html> 内联 style），壳转发到标题栏
// webview（label main = titlebar.html）设置 data-scheme——标题栏取色跟随
// Web UI 主题而非系统，用户手动切主题与系统不一致时标题栏不割裂。
// 仅 macOS 标题栏可见；win32/linux 为 0×0 幽灵 webview，eval 无害。
// scheme 已由脚本侧过滤为 light/dark，{:?} 转义防字符串注入。
#[tauri::command]
fn shell_theme_sync(app: tauri::AppHandle, scheme: String) -> Result<(), String> {
    if let Some(wv) = app.get_webview("main") {
        let _ = health::traced("eval:theme_sync", || {
            wv.eval(&format!(
                "window.__setShellScheme && window.__setShellScheme({scheme:?})"
            ))
        });
    }
    Ok(())
}

// ---- 日志助手（Task 4）----
// 日志目录由 launcher.json 默认路径推导：~/.dsh/plugins/dsh-desktop/logs/shell.log
// （$DSH_HOME 存在时以其替代 ~）。

fn log_path() -> std::path::PathBuf {
    default_launcher_path()
        .parent()
        .map(|p| p.join("logs/shell.log"))
        .unwrap_or_else(|| std::path::PathBuf::from("shell.log"))
}

// ---- 窗口状态记忆（2026-08-27）----
// 状态文件与 launcher.json 同目录（插件数据目录），卸载清理一并覆盖。
// 持续落盘（Resized/Moved 节流 + 最大化变化立即写）：进程被杀（taskkill）后
// 重启也能恢复上次退出状态——"只在退出时保存"会丢失被杀场景的最新状态。

/// 插件数据目录（~/.dsh/plugins/dsh-desktop，DSH_HOME 存在时以其替代 ~）。
fn plugin_dir() -> std::path::PathBuf {
    default_launcher_path()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

// ---- 封面壁纸（2026-08-27）----
// 壁纸由插件侧（dsh-desktop 的 bing-wallpaper.ts）后台下载缓存到插件目录；
// 壳只读文件转 data URL 交给封面页——无缓存/损坏时返回 None，封面保持纯色
// （首次安装 / 下载失败的自然降级，壳无需感知设置开关）。

/// 壁纸缓存文件路径。
fn splash_wallpaper_path_in(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join("splash-wallpaper.jpg")
}

/// JPEG 字节 → data URL（纯函数，可单测）。
fn jpeg_data_url(bytes: &[u8]) -> String {
    use base64::Engine;
    format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

/// 封面壁纸读取：存在则返回 data URL；缺失/读取失败返回 None（纯色兜底）。
#[tauri::command]
fn splash_wallpaper() -> Result<Option<String>, String> {
    let path = splash_wallpaper_path_in(&plugin_dir());
    match std::fs::read(&path) {
        Ok(bytes) => Ok(Some(jpeg_data_url(&bytes))),
        Err(_) => Ok(None),
    }
}

fn window_state_path() -> std::path::PathBuf {
    plugin_dir().join("window-state.json")
}

/// 服务运行信息快照路径（2026-08-29 动态端口配套）：与 window-state.json 同目录，
/// 卸载清理（cleanupDesktopData 的 window-state.json 同批）一并覆盖。
fn service_info_path() -> std::path::PathBuf {
    plugin_dir().join("service.json")
}

/// 托盘首次隐藏提示标志路径（2026-09-01）：与 window-state.json 同目录，卸载清理
/// （cleanupDesktopData）一并覆盖——重装/清理后重新提示，符合"安装后第一次"语义。
fn tray_hint_path() -> std::path::PathBuf {
    plugin_dir().join("tray-hint.json")
}

/// 当前 Unix 秒（service.json started_at 用）。
fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// 服务地址回写（2026-08-29）：导航成功即落盘 service.json（尽力而为，失败仅记日志），
/// 宿主设置卡片经 /api/dsh-desktop/service 显示当前服务地址。
fn save_service_info(port: u16, url: &str, source: &str, pid: Option<u32>) {
    if let Err(e) = service_info::save(
        &service_info_path(),
        &service_info::ServiceInfo {
            port,
            url: url.to_string(),
            source: source.to_string(),
            pid,
            started_at: now_unix_secs(),
        },
    ) {
        append_log(&format!("service-info: 写入失败: {e}"));
    }
}

/// Resized/Moved 节流间隔：拖动期间每秒 ≤2 次写盘。
const WINDOW_STATE_SAVE_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);

/// 落盘判定（纯函数，可单测）：maximized 状态变化（用户明确动作）或距上次
/// 落盘 ≥ interval → 写盘。无历史（首次）→ 写。
fn should_persist_window_state(
    prev: Option<&window_state::WindowState>,
    maximized: bool,
    last_save: Option<std::time::Instant>,
    now: std::time::Instant,
    interval: std::time::Duration,
) -> bool {
    let changed = prev.map(|s| s.maximized != maximized).unwrap_or(true);
    let due = last_save
        // checked_duration_since：now < last_save（时钟异常）时 None → 按 0 处理
        // （brief 原 duration_since 在本工具链返回 Duration 无 unwrap_or_default）。
        .map(|t| now.checked_duration_since(t).unwrap_or_default() >= interval)
        .unwrap_or(true);
    changed || due
}

/// 进程启动时刻（A5 启动时间线基准）：首次调用时记录，供 append_log 输出 elapsed。
fn started_at() -> std::time::Instant {
    static STARTED: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    *STARTED.get_or_init(std::time::Instant::now)
}

fn append_log(line: &str) {
    if let Some(parent) = log_path().parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path())
    {
        let _ = writeln!(
            f,
            "[{} +{:>6}ms] {line}",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f"),
            started_at().elapsed().as_millis()
        );
    }
}

// 仅 macOS 布局分支使用（Task 9 平台门控后，非 macOS 构建无引用）。
#[cfg(target_os = "macos")]
const TITLEBAR_HEIGHT: f64 = 40.0;

// A3 退避（2026-08-20）：慢窗口间隔从 500ms 收窄到 300ms；快窗口（前 2s）用 150ms。
const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(300);
const STARTUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
// 端口就绪后等待 dsh web stdout 认证 URL 出现的上限（dsh-web-app 在
// webserver listen 后打印 `dsh web: <url>?token=...`，通常紧随端口就绪；
// 超时回退无 token URL——旧版 dsh 无认证 / WebView2 已有有效 cookie 场景）。
const LAUNCH_URL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

fn layout_bounds(window_width: f64, window_height: f64) -> (tauri::Rect, tauri::Rect) {
    #[cfg(target_os = "macos")]
    {
        let titlebar = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, TITLEBAR_HEIGHT)),
        };
        let content = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, TITLEBAR_HEIGHT)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(
                window_width,
                window_height - TITLEBAR_HEIGHT,
            )),
        };
        (titlebar, content)
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Task 9：config 默认 webview（label main，titlebar.html）收缩为 0×0
        // 幽灵 webview——不渲染、不接收输入、永不导航远程 URL；内容 webview
        // 铺满全窗承载注入式悬浮标题栏（TITLEBAR_SCRIPT）。见 SPIKE.md Task 9
        // "实现路径修正"：初始化脚本只能在 WebviewBuilder 创建时挂载，add_child
        // 内容 webview 是全平台唯一的脚本载体，必须保留。
        let ghost = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(0.0, 0.0)),
        };
        let content = tauri::Rect {
            position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
            size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, window_height)),
        };
        (ghost, content)
    }
}

// ---- 启动状态机（Task 4）----
// 状态经 content webview eval window.__onShellState(state) 推送（骨架页已就绪）。

fn push_state(app: &AppHandle, state: serde_json::Value) {
    // 先落共享状态（骨架页加载后经 shell_get_state 主动拉取，兜底 eval 首推竞态；
    // 见修复轮 1），再 eval 推送。调用方不得持有 ShellState 锁（std Mutex 不可重入）。
    app.state::<Mutex<ShellState>>()
        .lock()
        .unwrap()
        .current_state = Some(state.clone());
    if let Some(wv) = app.get_webview("content") {
        let js = format!("window.__onShellState({state})");
        let _ = health::traced("eval:push_state", || wv.eval(&js));
    }
}

// 重试防重入（审查 M3）：shell_retry 同步置位 retry_in_flight，run_startup 线程
// 退出（含所有分支与 panic 栈展开）时经 RAII guard 复位，避免连点重试双拉起服务。
struct StartupInFlightGuard {
    app: AppHandle,
}

impl Drop for StartupInFlightGuard {
    fn drop(&mut self) {
        if let Some(state) = self.app.try_state::<Mutex<ShellState>>() {
            if let Ok(mut guard) = state.lock() {
                guard.retry_in_flight = false;
            }
        }
    }
}

fn run_startup(app: AppHandle) {
    std::thread::spawn(move || {
        // 锁内只做配置快照读取，随后释放——push_state 需要再次上锁写 current_state，
        // 持锁调用会死锁（std Mutex 不可重入）。原 300ms 首推等待已移除：
        // 首推竞态由骨架页 shell_get_state 主动拉取兜底（修复轮 1）。
        let state = app.state::<Mutex<ShellState>>();
        let _inflight = StartupInFlightGuard { app: app.clone() };
        let cfg = state.lock().unwrap().config.clone();
        let Some(cfg) = cfg else {
            append_log("launcher: 未找到启动配置");
            push_state(
                &app,
                serde_json::json!({
                    "phase": "error",
                    "reason": "未找到启动配置，请先在 Web 版设置中创建快捷方式",
                    "logPath": log_path().display().to_string(),
                }),
            );
            return;
        };
        let port = cfg.server.port;

        push_state(
            &app,
            serde_json::json!({ "phase": "loading", "detail": "探测端口…" }),
        );
        append_log(&format!(
            "launcher: {}",
            serde_json::to_string(&cfg).unwrap_or_default()
        ));
        if port_open(port, std::time::Duration::from_millis(300)) {
            // 复用已在运行的服务（如用户手动开着的 Web 版）：地址回写
            // （source=existing），设置卡片显示既有实例地址。
            save_service_info(port, &cfg.server.url, "existing", None);
            push_state(
                &app,
                serde_json::json!({ "phase": "loading", "detail": "端口就绪，加载页面…" }),
            );
            navigate_content(&app, &cfg.server.url);
            return;
        }
        if !cfg.options.auto_start {
            push_state(
                &app,
                serde_json::json!({
                    "phase": "error",
                    "reason": format!("服务未运行（端口 {port}），且已关闭自动启动"),
                    "logPath": log_path().display().to_string(),
                }),
            );
            return;
        }
        // 防御：解析层已保证 command 非空（launcher.rs 校验），此处兜底避免
        // build_spawn_command 对空 command panic（Task 3 审查 M-2 指针）。
        if cfg.server.command.is_empty() {
            push_state(
                &app,
                serde_json::json!({
                    "phase": "error",
                    "reason": "配置无效：server.command 不能为空",
                    "logPath": log_path().display().to_string(),
                }),
            );
            return;
        }

        push_state(
            &app,
            serde_json::json!({ "phase": "loading", "detail": "启动服务…" }),
        );
        // 动态端口（2026-08-29）：优先官方默认 3080（与 Web 版一致、地址稳定）；
        // 3080 被占（端口占用导致无法启动）时由 OS 分配空闲端口并注入
        // `--port <p>` 拉起。命令已显式 --port 时尊重用户指定（不注入），
        // 探测目标取显式端口。
        let explicit = server::explicit_port(&cfg.server.command);
        let launch_port = explicit.unwrap_or_else(server::pick_free_port);
        let mut spawn_cfg = cfg.clone();
        spawn_cfg.server.command = server::inject_port_arg(&cfg.server.command, launch_port);
        match spawn_server(&spawn_cfg.server) {
            Ok(spawned) => {
                // 已由壳拉起：记录 child 句柄与 stdout 认证 URL 槽位到共享状态
                // （Task 6 关闭窗口时按配置停服；0.1.2 起导航用带 token 的 URL）。
                // 锁内仅短写，push_state 在锁外（std Mutex 不可重入，见修复轮 2 锁重构模式）。
                {
                    let mut guard = state.lock().unwrap();
                    guard.child = Some(spawned.child);
                    guard.launch_url = Some(spawned.launch_url);
                }
                push_state(
                    &app,
                    serde_json::json!({ "phase": "loading", "detail": "等待端口就绪…" }),
                );
                // 最终修复波 I-2：等待端口期间监控子进程退出（设计规格 §8
                // "拉起失败（退出码非零）→ 错误态显示退出码"）。手动轮询替代
                // wait_for_port：每次间隔 try_wait——服务 spawn 成功但随即退出
                // （坏 cwd、启动即崩）时提前推错误态并显示退出码，不再白等
                // STARTUP_TIMEOUT；超时总时长语义保持 60s。
                let deadline = std::time::Instant::now() + STARTUP_TIMEOUT;
                // A3 退避（2026-08-20）：前 2s 每 150ms 探测，之后 POLL_INTERVAL（300ms）
                let fast_until = std::time::Instant::now() + std::time::Duration::from_secs(2);
                let mut exited_status: Option<std::process::ExitStatus> = None;
                let mut ready = false;
                while std::time::Instant::now() < deadline {
                    if port_open(launch_port, std::time::Duration::from_millis(200)) {
                        ready = true;
                        break;
                    }
                    let exited = {
                        let mut guard = state.lock().unwrap();
                        match guard.child.as_mut() {
                            Some(c) => match c.try_wait() {
                                Ok(Some(s)) => Some(s),
                                Ok(None) => None,
                                // try_wait Err（权限等）：记日志继续轮询，不中断启动流程。
                                Err(e) => {
                                    append_log(&format!("启动等待：检查子进程状态失败: {e}"));
                                    None
                                }
                            },
                            None => None,
                        }
                    };
                    if let Some(status) = exited {
                        // 子进程已退出：句柄自 state 取走（关窗不再 taskkill 已退出进程）。
                        {
                            let mut guard = state.lock().unwrap();
                            guard.child.take();
                        }
                        exited_status = Some(status);
                        break;
                    }
                    let now = std::time::Instant::now();
                    let step = if now < fast_until {
                        std::time::Duration::from_millis(150)
                    } else {
                        POLL_INTERVAL
                    };
                    std::thread::sleep(step);
                }
                if let Some(status) = exited_status {
                    let code = status
                        .code()
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| "未知（可能被信号终止）".into());
                    append_log(&format!("launcher: 服务进程退出，退出码 {code}"));
                    push_state(
                        &app,
                        serde_json::json!({
                            "phase": "error",
                            "reason": format!("服务启动后立即退出（退出码 {code}），请检查 server.command 与 cwd"),
                            "logPath": log_path().display().to_string(),
                        }),
                    );
                } else if ready {
                    append_log("startup: 端口就绪");
                    // 0.1.2 起 dsh web 强制浏览器 token 认证：无 token 且无有效
                    // cookie 的访问返回 401。dsh web 在 stdout 打印
                    // `dsh web: <url>?token=...`（webserver listen 后），读线程已
                    // 解析进 launch_url——端口就绪后短暂等待该 URL（通常紧随其
                    // 后），拿到则导航认证 URL；超时回退无 token URL（旧版 dsh
                    // 无认证 / WebView2 已有有效 cookie 的场景兼容）。
                    let launch_url = {
                        let deadline = std::time::Instant::now() + LAUNCH_URL_TIMEOUT;
                        loop {
                            let url = state
                                .lock()
                                .unwrap()
                                .launch_url
                                .as_ref()
                                .and_then(|u| u.lock().unwrap().clone());
                            if url.is_some() {
                                break url;
                            }
                            // 服务已退出则不再等（避免白等超时窗口）
                            let exited = {
                                let mut guard = state.lock().unwrap();
                                match guard.child.as_mut() {
                                    Some(c) => c.try_wait().ok().flatten().is_some(),
                                    None => true,
                                }
                            };
                            if exited || std::time::Instant::now() >= deadline {
                                break None;
                            }
                            std::thread::sleep(std::time::Duration::from_millis(100));
                        }
                    };
                    // 服务地址回写（2026-08-29）：壳拉起动态端口实例导航前落盘
                    // service.json（source=shell + 进程 id），设置卡片显示当前地址。
                    let pid = state.lock().unwrap().child.as_ref().map(|c| c.id());
                    let url =
                        launch_url.unwrap_or_else(|| format!("http://127.0.0.1:{launch_port}"));
                    if url.contains("token=") {
                        append_log("startup: 已取得带 launch token 的认证 URL");
                    } else {
                        append_log("startup: 未取得认证 URL（旧版 dsh 或超时），使用无 token 地址");
                    }
                    save_service_info(launch_port, &url, "shell", pid);
                    push_state(
                        &app,
                        serde_json::json!({ "phase": "loading", "detail": "端口就绪，加载页面…" }),
                    );
                    navigate_content(&app, &url);
                } else {
                    // 超时：终止服务进程树，避免 Task 6 关闭窗口时对已终止进程再
                    // taskkill（审查 M4）。child 句柄自 state 取回（Task 6 起存于
                    // ShellState.child）：锁内仅 take 并尽快释放，kill_process_tree
                    // （阻塞 taskkill）在锁外执行。
                    {
                        let mut guard = state.lock().unwrap();
                        if let Some(mut c) = guard.child.take() {
                            drop(guard);
                            match kill_process_tree(&mut c) {
                                Ok(()) => {}
                                // kill 失败（修复轮 1 M6）：句柄已 take、关窗时 child
                                // 为 None 不会重试——如实记日志，提示服务可能残留需手动清理。
                                Err(e) => append_log(&format!(
                                    "启动超时：终止服务进程树失败（{e}）；关闭窗口不会重试，服务可能残留，请手动清理"
                                )),
                            }
                        }
                    }
                    push_state(
                        &app,
                        serde_json::json!({
                            "phase": "error",
                            "reason": format!("等待端口 {launch_port} 超时（{}s），服务可能启动失败", STARTUP_TIMEOUT.as_secs()),
                            "logPath": log_path().display().to_string(),
                        }),
                    );
                }
            }
            Err(e) => {
                append_log(&e);
                push_state(
                    &app,
                    serde_json::json!({
                        "phase": "error",
                        "reason": e,
                        "logPath": log_path().display().to_string(),
                    }),
                );
            }
        }
    });
}

// 就绪握手（Task 8 骨架屏渐变）：端口就绪后不再由 Rust 直接导航（文档硬切），
// 而是推送 ready 状态（含规范化 url）；骨架页收到后淡出（~300ms）并 invoke
// shell_navigate 完成导航。竞态兜底：骨架页加载完成时经 shell_get_state 主动
// 拉取，拉到 ready 同样淡出导航；页面内防重入标志保证只导航一次。
fn ready_state_for_url(url: &str) -> Result<serde_json::Value, String> {
    let u: tauri::Url = url
        .parse()
        .map_err(|e| format!("无效的服务 URL：{url}（{e}）"))?;
    Ok(serde_json::json!({ "phase": "ready", "url": u.to_string() }))
}

/// 就绪恢复目标（校验实际窗口状态用；Place/Default 均为物理像素）。
enum RestoreGoal {
    /// 恢复最大化（work_areas：校验用工作区矩形集合）。
    Maximize {
        work_areas: Vec<tauri::PhysicalRect<i32, u32>>,
    },
    /// 恢复普通态尺寸与位置。
    Place {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    },
    /// 无记录 / 记忆位置不可见：默认尺寸 + 居中（位置由 center() 决定，不校验）。
    Default {
        width: u32,
        height: u32,
    },
}

/// 恢复应用后等待窗口消息循环处理的时间（set_size/set_position/maximize 异步生效）。
const RESTORE_VERIFY_DELAY: std::time::Duration = std::time::Duration::from_millis(150);
/// 拖动等待/校验重试的轮询间隔。
const RESTORE_RETRY_INTERVAL: std::time::Duration = std::time::Duration::from_millis(100);
/// 恢复总时限（拖动等待 + 校验重试共用）：超时后最后强制应用一次并放行。
const RESTORE_RETRY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);
/// 位置/尺寸校验容差（物理像素）：set_position/set_size 生效后应精确一致，
/// 容差仅吸收 DPI 舍入等微小偏差。
const RESTORE_TOL_PX: u32 = 2;
/// 最大化尺寸校验容差（物理像素）：Windows 无边框窗口最大化时 outer rect 会
/// 超出工作区若干像素（实测 -8 偏移 +16 尺寸），须放宽到 32px。
const RESTORE_MAXIMIZE_TOL_PX: u32 = 32;

/// Windows 左键是否按下（"用户正在拖动窗口"的判据；GetAsyncKeyState 查询全局
/// 异步键状态，对模拟输入同样有效）。
#[cfg(windows)]
fn left_button_pressed() -> bool {
    // SAFETY: GetAsyncKeyState 只查询键状态，无副作用、无先决条件。
    unsafe {
        (windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(
            windows::Win32::UI::Input::KeyboardAndMouse::VK_LBUTTON.0 as i32,
        ) as i32)
            & 0x8000
            != 0
    }
}

/// 应用恢复目标（幂等，可重复调用）：Maximize 前若已（被 move loop 部分）最大化
/// 先还原再最大化——强制 Windows 重新计算 placement，修正"状态已最大化但矩形
/// 错乱"的残留；Place/Default 前若被误最大化同样先还原（最大化态下
/// set_position/set_size 的语义不确定）。
fn apply_restore_goal(w: &tauri::Window, goal: &RestoreGoal) {
    match goal {
        RestoreGoal::Maximize { .. } => {
            if w.is_maximized().unwrap_or(false) {
                let _ = w.unmaximize();
            }
            let _ = w.maximize();
        }
        RestoreGoal::Place { x, y, width, height } => {
            if w.is_maximized().unwrap_or(false) {
                let _ = w.unmaximize();
            }
            let _ =
                w.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(*x, *y)));
            let _ = w.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(*width, *height)));
        }
        RestoreGoal::Default { width, height } => {
            if w.is_maximized().unwrap_or(false) {
                let _ = w.unmaximize();
            }
            let _ = w.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(*width, *height)));
            let _ = w.center();
        }
    }
}

/// 实际窗口状态与恢复目标是否一致（纯函数，可单测）。maximized 校验额外要求
/// outer 尺寸接近某工作区——move loop 残留的"is_maximized=true 但矩形仍是封面
/// 小窗"（用户报告 bug 的现场形态）必须判为未生效继续重试。
fn restore_goal_matches(
    actual: &window_state::WindowState,
    goal: &RestoreGoal,
    tol: u32,
    max_tol: u32,
) -> bool {
    match goal {
        RestoreGoal::Maximize { work_areas } => {
            actual.maximized
                && work_areas.iter().any(|m| {
                    actual.width.abs_diff(m.size.width) <= max_tol
                        && actual.height.abs_diff(m.size.height) <= max_tol
                })
        }
        RestoreGoal::Place { x, y, width, height } => {
            !actual.maximized
                && actual.x.abs_diff(*x) <= tol
                && actual.y.abs_diff(*y) <= tol
                && actual.width.abs_diff(*width) <= tol
                && actual.height.abs_diff(*height) <= tol
        }
        RestoreGoal::Default { width, height } => {
            !actual.maximized
                && actual.width.abs_diff(*width) <= tol
                && actual.height.abs_diff(*height) <= tol
        }
    }
}

/// 恢复应用循环（后台线程，2026-08-28 拖动竞态修复）：Windows 上左键按下
/// （用户按住标题栏拖动窗口，move loop 激活）或窗口最小化时等待不应用——
/// move loop 期间 set_size/set_position/maximize 会被拖动循环覆盖或部分生效
/// （bug 现场：窗口停在封面小尺寸、主内容挤在错误视口出现滚动条、悬浮标题栏
/// 不可见，手动最小化再还原才恢复）；其余时刻应用目标并校验实际状态，不符则
/// 重试；超时后最后强制应用一次。完成后置位 window_state_applied（放行后续
/// 落盘）并推送 ready 状态让封面淡出导航——主内容首次出现时窗口已是目标尺寸。
fn restore_apply_loop(app: &AppHandle, goal: RestoreGoal, ready_state: serde_json::Value) {
    let deadline = std::time::Instant::now() + RESTORE_RETRY_TIMEOUT;
    loop {
        let Some(w) = app.get_window("main") else {
            // 窗口已销毁（直接退出等）：恢复无意义，结束。
            return;
        };
        // 等待条件：最小化（任务栏残留视口不适用）或 Windows 拖动中。
        let waiting = w.is_minimized().unwrap_or(false)
            || {
                #[cfg(windows)]
                {
                    left_button_pressed()
                }
                #[cfg(not(windows))]
                {
                    false
                }
            };
        if waiting {
            if std::time::Instant::now() >= deadline {
                apply_restore_goal(&w, &goal);
                append_log("window: 恢复超时（窗口持续拖动/最小化），最后尝试一次");
                break;
            }
            std::thread::sleep(RESTORE_RETRY_INTERVAL);
            continue;
        }
        apply_restore_goal(&w, &goal);
        // 给窗口消息循环处理时间（set_size/set_position/maximize 异步生效）。
        std::thread::sleep(RESTORE_VERIFY_DELAY);
        let ok = current_window_snapshot(app)
            .map(|a| restore_goal_matches(&a, &goal, RESTORE_TOL_PX, RESTORE_MAXIMIZE_TOL_PX))
            .unwrap_or(false);
        if ok {
            match &goal {
                RestoreGoal::Maximize { .. } => append_log("window: 已恢复最大化（校验通过）"),
                RestoreGoal::Place { x, y, width, height } => append_log(&format!(
                    "window: 已恢复 {width}×{height} @ ({x},{y})（校验通过）"
                )),
                RestoreGoal::Default { width, height } => append_log(&format!(
                    "window: 默认尺寸 {width}×{height} 居中（校验通过）"
                )),
            }
            break;
        }
        if std::time::Instant::now() >= deadline {
            append_log("window: 恢复校验重试超时，窗口状态可能未完全恢复");
            break;
        }
        std::thread::sleep(RESTORE_RETRY_INTERVAL);
    }
    // 放行后续落盘：确认生效（或超时尽力而为）后窗口状态即"恢复后的真实状态"；
    // 重试期间窗口可能被 move loop 扰动，保持 false 防止过渡期交互污染
    // window-state.json（2026-08-28 bug 修复同源守卫）。
    app.state::<Mutex<ShellState>>()
        .lock()
        .unwrap()
        .window_state_applied = true;
    push_state(app, ready_state);
}

/// 就绪恢复（启动封面方案升级，2026-08-27；拖动竞态修复 2026-08-28）：读取
/// 上次退出窗口状态并应用——maximized → maximize；普通态且矩形与任一显示器
/// 工作区相交 → 恢复尺寸位置（低于 min 尺寸 clamp）；无记录/不可见 → 默认
/// 1280×800 居中（原 grow_window 行为）。封面阶段（640×400）不应用，就绪
/// 切换时才恢复。应用在后台线程完成（见 restore_apply_loop），确认生效后
/// 才推送 ready_state 让封面淡出导航。
fn restore_window_state(app: &AppHandle, ready_state: serde_json::Value) {
    let Some(w) = app.get_window("main") else {
        return;
    };
    let scale = w.scale_factor().unwrap_or(1.0);
    // 目标解析（只解析不执行；应用与校验在后台线程，见 restore_apply_loop）。
    let goal = match window_state::load(&window_state_path()) {
        None => RestoreGoal::Default {
            width: (window_state::DEFAULT_WINDOW_SIZE.0 * scale).round() as u32,
            height: (window_state::DEFAULT_WINDOW_SIZE.1 * scale).round() as u32,
        },
        Some(state) => {
            // Monitor::work_area() 返回工作区矩形（物理像素，&PhysicalRect 引用
            // 故 .clone()）；available_monitors 为标准 API。
            let monitors = w
                .available_monitors()
                .map(|ms| ms.iter().map(|m| m.work_area().clone()).collect::<Vec<_>>())
                .unwrap_or_default();
            match window_state::resolve_placement(&state, &monitors) {
                window_state::PlacementAction::Maximize => RestoreGoal::Maximize {
                    work_areas: monitors,
                },
                window_state::PlacementAction::Place { x, y, width, height } => {
                    RestoreGoal::Place { x, y, width, height }
                }
                window_state::PlacementAction::Default => RestoreGoal::Default {
                    width: (window_state::DEFAULT_WINDOW_SIZE.0 * scale).round() as u32,
                    height: (window_state::DEFAULT_WINDOW_SIZE.1 * scale).round() as u32,
                },
            }
        }
    };
    let app = app.clone();
    std::thread::spawn(move || {
        restore_apply_loop(&app, goal, ready_state);
    });
}

/// 当前窗口状态快照（物理像素；最小化/取句柄失败时 None）。
fn current_window_snapshot(app: &AppHandle) -> Option<window_state::WindowState> {
    let w = app.get_window("main")?;
    if w.is_minimized().unwrap_or(false) {
        return None; // 最小化的伪 resize 不落盘（2026-08-26 修复同源）
    }
    let pos = w.outer_position().ok()?;
    let size = w.outer_size().ok()?;
    Some(window_state::WindowState {
        maximized: w.is_maximized().unwrap_or(false),
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    })
}

/// 窗口状态节流落盘（Resized/Moved 事件调用）：落盘判定见
/// should_persist_window_state；写盘（阻塞 IO）在锁外执行，失败仅记日志。
fn maybe_save_window_state(app: &AppHandle) {
    let Some(snapshot) = current_window_snapshot(app) else {
        return;
    };
    let state = app.state::<Mutex<ShellState>>();
    let mut guard = state.lock().unwrap();
    // 封面阶段守卫（2026-08-28 bug 修复）：窗口状态未应用（启动 loading/error 期，
    // 窗口还是 640×400 封面小窗）不落盘——此阶段用户拖动/缩放/最大化等交互会把
    // 封面尺寸覆盖写进 window-state.json，冲掉上次退出记忆的真实窗口状态，导致
    // 就绪恢复时窗口不放大/不还原（"点过标题栏就不恢复尺寸"）。restore_window_state
    // 应用窗口状态后才放行。注意不能用 current_state.is_none() 判断——启动流程
    // 一开始就 push loading，current_state 在封面期已非 None。
    if !guard.window_state_applied {
        return;
    }
    let now = std::time::Instant::now();
    if !should_persist_window_state(
        guard.last_window_snapshot.as_ref(),
        snapshot.maximized,
        guard.last_window_save,
        now,
        WINDOW_STATE_SAVE_INTERVAL,
    ) {
        return;
    }
    guard.last_window_save = Some(now);
    guard.last_window_snapshot = Some(snapshot.clone());
    drop(guard);
    match window_state::save(&window_state_path(), &snapshot) {
        Ok(()) => {}
        Err(e) => append_log(&format!("window-state: 保存失败: {e}")),
    }
}

/// CloseRequested 补写（不节流）：关闭到托盘隐藏 / 直接退出前保存最终状态。
/// 封面阶段守卫与 maybe_save_window_state 同源（2026-08-28）：封面期点关闭
/// （隐藏到托盘、服务继续）也不得把封面小窗状态写入记忆。
fn save_window_state_now(app: &AppHandle) {
    let state = app.state::<Mutex<ShellState>>();
    if !state.lock().unwrap().window_state_applied {
        return;
    }
    let Some(snapshot) = current_window_snapshot(app) else {
        return;
    };
    match window_state::save(&window_state_path(), &snapshot) {
        Ok(()) => {}
        Err(e) => append_log(&format!("window-state: 退出保存失败: {e}")),
    }
}

fn navigate_content(app: &AppHandle, url: &str) {
    match ready_state_for_url(url) {
        Ok(state) => {
            // 就绪序列：恢复窗口状态（后台线程：封面小窗 → 主窗口尺寸/位置/
            // 最大化，含拖动等待与校验重试，完成后触发 Resized 同步 content
            // webview bounds），恢复确认后再推 ready 让封面淡出导航——主内容
            // 首次出现时窗口已是目标尺寸，不会出现小视口滚动条/标题栏错位
            // （2026-08-28 拖动竞态修复）。
            restore_window_state(app, state);
        }
        Err(reason) => {
            append_log(&format!("navigate: 无效 URL {url}"));
            push_state(
                app,
                serde_json::json!({
                    "phase": "error",
                    "reason": reason,
                    "logPath": log_path().display().to_string(),
                }),
            );
        }
    }
}

// ---- 外部链接处理（bug 修复：壳内点击 AI 回复中的链接无反应）----
// 背景：内容 webview 构建时未注册 on_navigation/on_new_window，wry/WebView2 对未
// 处理的 NewWindowRequested 一律 SetHandled(true) 静默拒绝；官方 UI 的 markdown
// 外部链接全部带 target="_blank"（dsh-client-ui-primitives renderSafeLink 只对
// http/https 加 target），点击时 window.open 返回 null、什么都不发生（普通浏览器
// 里是新标签页）。修复：本地 URL（tauri 自定义协议页 + launcher.json server.url
// 同源）放行；其余 URL 交给系统默认浏览器打开并取消导航/拒绝新窗口。

/// 导航放行判定（纯函数，可单测）：骨架页（tauri 自定义协议，macOS/Linux 为
/// tauri://localhost，Windows 上表现为 http(s)://tauri.localhost）与 DSH 服务
/// origin（launcher.json server.url 同源）放行；其余一律视为外部。
fn is_allowed_local(url: &tauri::Url, server_url: &Option<tauri::Url>) -> bool {
    if url.scheme() == "tauri" || url.domain() == Some("tauri.localhost") {
        return true;
    }
    match server_url {
        Some(server) => {
            url.scheme() == server.scheme()
                && url.host_str() == server.host_str()
                && url.port() == server.port()
        }
        None => false,
    }
}

/// 系统浏览器打开外部 URL（跨平台经 tauri-plugin-opener）；失败仅记日志，
/// 不影响页面（导航已取消/新窗口已拒绝，页面状态不变）。
fn open_in_browser(app: &AppHandle, url: &tauri::Url) {
    use tauri_plugin_opener::OpenerExt;
    match app.opener().open_url(url.as_str(), None::<&str>) {
        Ok(()) => append_log(&format!("link: 已交给系统浏览器 {url}")),
        Err(e) => append_log(&format!("link: 系统浏览器打开失败 {url}: {e}")),
    }
}

/// 外部 URL 处理：仅 http/https/mailto/tel 交给系统默认程序；其余 scheme
/// （about:/data:/file: 等）静默取消，不交给系统（防未知 scheme 被错误关联）。
fn handle_external(app: &AppHandle, url: &tauri::Url) {
    match url.scheme() {
        "http" | "https" | "mailto" | "tel" => open_in_browser(app, url),
        _ => append_log(&format!("link: 已阻止非浏览器 scheme 的外部导航 {url}")),
    }
}

/// 页面侧外部链接打开的入口（2026-08-25 修复）：BRIDGE_SCRIPT 的 capture click
/// 拦截器发现异源 http/https/mailto/tel 链接后 invoke 本命令。scheme 白名单与
/// open_in_browser 复用 handle_external（与 on_navigation/on_new_window 路径一致）。
/// 返回 Ok 而非 Err（URL 非法时记日志静默），避免页面侧 catch 链产生噪音。
#[tauri::command]
fn shell_open_external(app: AppHandle, url: String) -> Result<(), String> {
    let u: tauri::Url = url.parse().map_err(|e| format!("无效 URL {url}: {e}"))?;
    handle_external(&app, &u);
    Ok(())
}

// 骨架页淡出完成后调用：导航 content webview 到目标服务 URL（Task 8 就绪握手）。
#[tauri::command]
fn shell_navigate(app: AppHandle, url: String) -> Result<(), String> {
    let u: tauri::Url = url.parse().map_err(|e| format!("无效 URL {url}: {e}"))?;
    let Some(wv) = app.get_webview("content") else {
        return Err("content webview 不存在".into());
    };
    health::traced("navigate:content", || wv.navigate(u)).map_err(|e| e.to_string())?;
    append_log(&format!("navigate: 已导航 {url}"));
    Ok(())
}

#[tauri::command]
fn shell_retry(app: AppHandle) -> Result<(), String> {
    // 防重入（审查 M3）：上一次启动流程仍在进行时忽略重复重试；
    // 复位由 run_startup 线程退出时的 StartupInFlightGuard 完成。
    let state = app.state::<Mutex<ShellState>>();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.retry_in_flight {
            return Ok(());
        }
        guard.retry_in_flight = true;
    }
    run_startup(app);
    Ok(())
}

// 骨架页加载完成后主动拉取最近一次启动状态（含错误态），
// 兜底 setup 期 eval 首推竞态（修复轮 1，Task 4 review concern 2）。
#[tauri::command]
fn shell_get_state(app: AppHandle) -> Result<Option<serde_json::Value>, String> {
    let state = app.state::<Mutex<ShellState>>();
    let guard = state.lock().map_err(|e| e.to_string())?;
    Ok(guard.current_state.clone())
}

/// 页面侧时间点上报（A5 启动时间线）：页面 JS 经 __dshDesktop.mark(name) 调用，
/// 把页面侧时刻以 elapsed 记入日志（骨架页 go() 与注入脚本自动上报等）。
#[tauri::command]
fn shell_mark(name: String) -> Result<(), String> {
    append_log(&format!("mark: {name}"));
    Ok(())
}

// ---- 通知桥（Task 5）----
// 桥对象经 content webview 创建时的 WebviewBuilder::initialization_script 注入：
// Webview2 AddScriptToExecuteOnDocumentCreated 语义，骨架页与远程导航后的每个
// 新文档都生效（消除 SPIKE ③ 记录的 setup-eval 加载竞态）。

const BRIDGE_SCRIPT: &str = r#"
  window.__dshDesktop = Object.freeze({
    version: 2,
    notify: (payload) => window.__TAURI_INTERNALS__.invoke('notify', { payload }),
    // 沉浸状态（shell.overlay 沉浸条目联动，Task 2）：核心聚合后经此通知壳。
    // 纯文档属性驱动：写在文档根元素上，注入 CSS 选择器延迟匹配，
    // 与悬浮标题栏元素的注入时序无关；浏览器/旧壳下无调用方即无效果。
    setOverlay: (open) => {
      if (open) document.documentElement.setAttribute('data-dsh-overlay', 'true')
      else document.documentElement.removeAttribute('data-dsh-overlay')
    },
    // 启动时间线（A5）：页面侧时刻上报（invoke shell_mark，失败静默）。
    mark: (name) => window.__TAURI_INTERNALS__.invoke('shell_mark', { name }).catch(() => {})
  });
  // 自动上报导航后文档的加载时刻（A5；每个新文档生效——本地骨架页与远程 Web UI 均有注入）。
  document.addEventListener('DOMContentLoaded', function () {
    window.__dshDesktop.mark('webui_dom_loaded')
  })
  window.addEventListener('load', function () {
    window.__dshDesktop.mark('webui_load')
  })
  // 外部链接拦截（2026-08-25 修复，tauri issue #15872）：WebView2 的
  // on_new_window 对 target="_blank" 链接点击不触发（注册了回调也静默无反应），
  // 点击外链"什么都不发生"的根因。改在文档 capture 阶段拦截异源
  // http/https/mailto/tel 链接：preventDefault 取消默认行为（新窗口请求/导航），
  // 再 invoke shell_open_external 交给系统默认程序打开。同源链接不拦截
  // （内部导航照常）；javascript:/data:/file: 等 scheme 不拦截（保持默认行为）。
  // 注：仅顶层文档生效（AddScriptToExecuteOnDocumentCreated 不注入 iframe），
  // 官方 Web UI 无 iframe 场景；on_navigation/on_new_window 保留作 Rust 侧兜底。
  document.addEventListener('click', (e) => {
    const t = e.target
    const a = t && t.closest ? t.closest('a[href]') : null
    if (!a) return
    let u
    try {
      u = new URL(a.href)
    } catch {
      return
    }
    if (u.origin === location.origin) return
    const p = u.protocol
    if (p !== 'http:' && p !== 'https:' && p !== 'mailto:' && p !== 'tel:') return
    e.preventDefault()
    e.stopPropagation()
    window.__TAURI_INTERNALS__.invoke('shell_open_external', { url: u.href }).catch(() => {})
  }, true)
"#;

// 主题跨 webview 同步脚本（2026-08-31，P1-2）：内容 webview 每个文档执行。
// Web UI 在 <html> 内联 style 写入 color-scheme（React 渲染，与系统设置无关）；
// 检测到 light/dark 时 invoke shell_theme_sync 通知壳，壳再 eval 到标题栏
// webview（macOS 可见的 titlebar.html）设置 data-scheme。骨架页等无
// color-scheme 声明（计算值 normal）不上报，标题栏回退系统主题兜底。
// 变更经 MutationObserver + rAF 节流合并高频 style/class 变化（与
// TITLEBAR_SCRIPT 的主题跟随同款节流模式）。
const THEME_SYNC_SCRIPT: &str = r#"
  (function () {
    function scheme() {
      var cs = ''
      try {
        cs = getComputedStyle(document.documentElement).colorScheme || ''
      } catch (e) {
        return ''
      }
      return cs === 'light' || cs === 'dark' ? cs : ''
    }
    function report() {
      var s = scheme()
      if (s) {
        window.__TAURI_INTERNALS__.invoke('shell_theme_sync', { scheme: s }).catch(function () {})
      }
    }
    function boot() {
      report()
      var dirty = false
      function schedule() {
        if (dirty) return
        dirty = true
        window.requestAnimationFrame(function () {
          dirty = false
          report()
        })
      }
      var mo = new MutationObserver(schedule)
      mo.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      })
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot)
    } else {
      boot()
    }
  })()
"#;

// 禁用浏览器原生右键菜单（Task 8）：WebView2 / WKWebView 的默认上下文菜单均由
// DOM contextmenu 事件驱动，capture 阶段 preventDefault 即可抑制；应用自身的
// 自定义右键菜单（若官方 UI 实现）不受影响。Linux webkit2gtk 本无默认菜单，
// 此脚本为空操作。注：wry 0.55 提供 Windows 专用原生开关
// with_default_context_menus(false)，但 tauri 2.11 的 WebviewBuilder 未透传，
// JS 方案为三平台统一的最小实现（titlebar.html 内同样内置一行，见该文件）。
const CONTEXT_MENU_SCRIPT: &str = r#"
  document.addEventListener('contextmenu', (e) => e.preventDefault(), true);
"#;

// Task 9 悬浮标题栏注入脚本：ui/titlebar-inject.js（include_str! 编译进二进制，
// 无需前端资源打包）。与页面同文档：容器 pointer-events:none 穿透点击到 Web 元素，
// 拖拽条/按钮独占输入；data-tauri-drag-region 由 tauri 核心 drag.js 处理
// （拖拽 + 双击最大化）。骨架页第一帧即生效（服务未起也可用窗口按钮）。
const TITLEBAR_SCRIPT: &str = include_str!("../../ui/titlebar-inject.js");

/// 通知负载（桥 `window.__dshDesktop.notify(payload)` 传入）。
/// 字段经 camelCase 序列化：type/title/body/sessionId（serde rename_all + type 显式映射）。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifyPayload {
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    pub body: String,
    pub session_id: Option<String>,
}

// 纯校验逻辑（可单测）：空 title/body（含纯空白）拒绝。
fn validate_notify_payload(payload: &NotifyPayload) -> Result<(), String> {
    if payload.title.trim().is_empty() || payload.body.trim().is_empty() {
        return Err("title/body 不能为空".into());
    }
    Ok(())
}

// 会话标识映射为系统通知 id（u32）：纯数字直接用；否则 FNV-1a 32 位哈希（稳定）。
// 平台差异（审查 I-1）：notify-rust 仅在 Linux(xdg replaces_id) 与 legacy macOS 读取
// id——同会话重复通知互相替换；Windows 后端不读取 id，同会话多条通知在通知中心堆叠。
fn session_id_to_u32(session_id: &str) -> u32 {
    if let Ok(n) = session_id.parse::<u32>() {
        return n;
    }
    let mut hash: u32 = 0x811c_9dc5;
    for b in session_id.bytes() {
        hash ^= u32::from(b);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    hash
}

// ---- Windows 品牌 AUMID 注册检测（bug 修复：toast 静默丢弃）----
// unpackaged Win32 应用注册 AUMID 的途径：① Start Menu（或桌面）快捷方式的
// System.AppUserModel.ID 属性（安装器/插件快捷方式创建时写入）；② HKCU 注册表
// Software\Classes\AppUserModelId\<aumid> 的 DisplayName/IconUri（2026-09-01 起
// 由 aumid_brand 模块启动期注册，npm 直装形态无安装器也生效）。两者都未注册时
// 用该 AUMID 调 CreateToastNotifierWithId + Show() 会返回 Ok 但 toast 被
// Win10/11 静默丢弃——必须检测后回退 notify-rust 默认的 PowerShell AUMID
// （系统自带注册，必显示）。
// 2026-09-01 修正：原 is_dev_exe_path() 守卫（镜像 tauri-plugin-notification
// desktop.rs 的"dev 不设 AUMID"判断）已删除——注册表方案在所有形态（含 dev）
// 启动期执行注册，注册成功即 AUMID 有效，dev 不再回退 PowerShell；注册失败时
// registered_ok=false 且无 .lnk 仍走兜底，无静默丢弃风险。见 brand_aumid_usable。
//
// 快捷方式检测实现：.lnk 的 ExtraData PropertyStore 以 UTF-16LE 原样存储该属性值，
// 扫描 .lnk 字节即可；AUMID 字符串不会以其他形式出现在 .lnk 中（TargetPath
// 等路径不含它），无注册即无匹配。

/// .lnk 字节里是否含 AUMID 的 UTF-16LE 编码（纯函数，可单测）。
#[cfg(windows)]
fn lnk_contains_aumid(bytes: &[u8], aumid: &str) -> bool {
    let needle: Vec<u8> = aumid.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    if needle.is_empty() {
        return false;
    }
    bytes.windows(needle.len()).any(|w| w == needle)
}

/// 递归收集目录下的 .lnk 文件。
#[cfg(windows)]
fn lnk_files_under(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            lnk_files_under(&path, out);
        } else if path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
        {
            out.push(path);
        }
    }
}

/// 品牌 AUMID 是否已注册：用户级/机器级开始菜单 + 桌面（含 OneDrive 重定向）
/// 任一 .lnk 携带该 AUMID 属性即视为已注册。
#[cfg(windows)]
fn aumid_registered(aumid: &str) -> bool {
    let mut lnks = Vec::new();
    if let Some(appdata) = std::env::var_os("APPDATA") {
        lnk_files_under(
            &std::path::PathBuf::from(&appdata).join("Microsoft/Windows/Start Menu/Programs"),
            &mut lnks,
        );
    }
    if let Some(progdata) = std::env::var_os("PROGRAMDATA") {
        lnk_files_under(
            &std::path::PathBuf::from(&progdata).join("Microsoft/Windows/Start Menu/Programs"),
            &mut lnks,
        );
    }
    if let Some(userprofile) = std::env::var_os("USERPROFILE") {
        lnk_files_under(
            &std::path::PathBuf::from(&userprofile).join("Desktop"),
            &mut lnks,
        );
        lnk_files_under(
            &std::path::PathBuf::from(&userprofile).join("OneDrive/Desktop"),
            &mut lnks,
        );
    }
    for lnk in &lnks {
        if let Ok(bytes) = std::fs::read(lnk) {
            if lnk_contains_aumid(&bytes, aumid) {
                return true;
            }
        }
    }
    false
}

// ---- C1 AUMID 检测缓存（2026-08-20）----
// 现状：每次 notify 都全盘扫描 .lnk（aumid_registered），快捷方式多时 10-50ms+。
// 方案：进程内缓存结果 + 目录 mtime 轻量失效——后续通知只重读四个根目录的
// metadata.modified() 与上次快照比较（µs 级），变化才重新全盘扫描。
// 权衡：同秒内增删快捷方式未被 mtime 捕获时，AUMID 判定延迟到下次 mtime 变化
// ——影响仅为 toast 用 PowerShell AUMID 兜底显示（不静默丢失），可接受。

#[cfg(windows)]
struct AumidCache {
    registered: bool,
    dir_mtimes: Vec<(std::path::PathBuf, Option<std::time::SystemTime>)>,
}

#[cfg(windows)]
static AUMID_CACHE: std::sync::Mutex<Option<AumidCache>> = std::sync::Mutex::new(None);

/// 四个 AUMID 注册根目录的 (路径, mtime) 快照（用户/机器开始菜单 + 桌面 + OneDrive 桌面）。
#[cfg(windows)]
fn scan_root_dirs() -> Vec<(std::path::PathBuf, Option<std::time::SystemTime>)> {
    let mut dirs = Vec::new();
    if let Some(appdata) = std::env::var_os("APPDATA") {
        dirs.push(
            std::path::PathBuf::from(&appdata).join("Microsoft/Windows/Start Menu/Programs"),
        );
    }
    if let Some(progdata) = std::env::var_os("PROGRAMDATA") {
        dirs.push(
            std::path::PathBuf::from(&progdata).join("Microsoft/Windows/Start Menu/Programs"),
        );
    }
    if let Some(userprofile) = std::env::var_os("USERPROFILE") {
        dirs.push(std::path::PathBuf::from(&userprofile).join("Desktop"));
        dirs.push(std::path::PathBuf::from(&userprofile).join("OneDrive/Desktop"));
    }
    dirs.into_iter()
        .map(|d| {
            let mtime = std::fs::metadata(&d).and_then(|m| m.modified()).ok();
            (d, mtime)
        })
        .collect()
}

/// 缓存失效判定（纯函数，可单测）：无缓存或目录 mtime 集合变化 → 需重扫。
#[cfg(windows)]
fn aumid_cache_stale(
    cache: Option<&AumidCache>,
    dirs: &[(std::path::PathBuf, Option<std::time::SystemTime>)],
) -> bool {
    match cache {
        None => true,
        Some(c) => c.dir_mtimes != dirs,
    }
}

/// AUMID 注册检测（带进程内缓存）：首次全盘扫描，之后目录 mtime 无变化则复用。
#[cfg(windows)]
fn aumid_registered_cached(aumid: &str) -> bool {
    let mut cache = AUMID_CACHE.lock().unwrap();
    let dirs = scan_root_dirs();
    if aumid_cache_stale(cache.as_ref(), &dirs) {
        let registered = aumid_registered(aumid);
        *cache = Some(AumidCache {
            registered,
            dir_mtimes: dirs,
        });
        registered
    } else {
        cache.as_ref().unwrap().registered
    }
}

/// 品牌 AUMID 是否可用于 toast（2026-09-01 起含注册表方案）：AUMID 已注册——
/// 快捷方式（.lnk 属性，aumid_registered_cached）或本进程启动期注册表注册
/// （aumid_brand::registered_ok）任一成立即可。
///
/// 2026-09-01 修正：不再校验 is_dev_exe_path()——原守卫镜像
/// tauri-plugin-notification desktop.rs 的"未注册 AUMID 的 toast 被静默丢弃"
/// 假设；9/1 起 ensure_brand_aumid 在**所有启动形态**（含 dev）都执行注册表
/// 注册，注册成功即 AUMID 有效，dev 形态（target\{debug,release} 下跑）发布
/// 同一身份不再需要回退 PowerShell（注册失败时 registered_ok=false 且无 .lnk
/// 仍会回退，静默丢弃风险不存在）。
#[cfg(windows)]
fn brand_aumid_usable(app: &AppHandle) -> bool {
    aumid_registered_cached(&app.config().identifier) || aumid_brand::registered_ok()
}

/// 启动期注册 Windows toast 品牌 AUMID（2026-09-01）：释放品牌图标到插件目录 +
/// 写 HKCU 注册表 DisplayName/IconUri，npm 直装形态（无安装器）通知不再回退
/// PowerShell 归属。失败仅记日志（回退 .lnk 扫描 / PowerShell AUMID，同旧版）。
/// 2026-09-01 实测修正：同时释放 512×512 PNG（show_brand_toast 的
/// appLogoOverride 用）——注册表 IconUri 只服务通知中心资产，toast 左上角
/// 图标须 XML 显式指定（见 aumid-brand.rs 头注释）。
#[cfg(windows)]
fn ensure_brand_aumid(app: &AppHandle) {
    let icon_path = plugin_dir().join(aumid_brand::BRAND_ICON_FILE);
    let ok = aumid_brand::ensure_brand_icon(&plugin_dir())
        .and_then(|()| aumid_brand::ensure_brand_icon_png(&plugin_dir()))
        .and_then(|()| {
            aumid_brand::ensure_registered(&app.config().identifier, "DSH", &icon_path)
        })
        .is_ok();
    aumid_brand::record_registration(ok);
    append_log(if ok {
        "aumid: 品牌 AUMID 注册成功（toast 显示 DSH 名称与图标）"
    } else {
        "aumid: 品牌 AUMID 注册失败（回退 PowerShell AUMID）"
    });
}

// 前台判定（bug 修复：Windows 聚焦抑制失效）。tao 的 is_focused 在 Windows 上
// 是 is_active && is_focused，其中 is_focused 只由顶层窗口的 WM_SETFOCUS /
// WM_KILLFOCUS 置位——本壳的内容 webview 是顶层窗口的 WS_CHILD 子窗口（wry
// create_container_hwnd），用户点击页面后键盘焦点落在 WebView2 子窗口上，顶层
// 窗口收到 WM_KILLFOCUS 后 is_focused 恒为 false（即使窗口正处前台），原
// is_focused() 判定导致前台抑制永不生效（前台后台都弹通知）。Windows 改用
// GetForegroundWindow() == hwnd 的真实前台判定，语义与 Codex Desktop 的
// "Only when unfocused"（app/window 焦点）一致；macOS（keyWindow）/ Linux
// （GTK active）的 is_focused 不受子窗口影响，继续沿用。
#[cfg(windows)]
fn is_foreground_window(hwnd: windows::Win32::Foundation::HWND) -> bool {
    // SAFETY: GetForegroundWindow 无副作用、无先决条件；hwnd 取自当前窗口句柄。
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() == hwnd }
}

fn window_in_foreground(app: &AppHandle) -> bool {
    let Some(w) = app.get_window("main") else {
        return false;
    };
    #[cfg(windows)]
    {
        let Ok(hwnd) = w.hwnd() else {
            return false;
        };
        is_foreground_window(hwnd)
    }
    #[cfg(not(windows))]
    {
        w.is_focused().unwrap_or(false)
    }
}

/// 通知抑制判定（8/18 修复）：返回 true = 抑制系统通知。
///
/// 背景：notify 的抑制原本只看"执行时刻"的窗口前台状态，但当窗口在任务完成前
/// 已切到后台（最小化/遮挡）时，WebView2 可能挂起或延迟页面 JS，宿主
/// host/session-status 帧被排队到窗口恢复可见后才处理，notify 也在恢复后才执行。
/// 此时"执行时刻"已不是"任务完成时刻"：任务在前台完成 → 通知延迟到后台执行 →
/// 误弹出（用户已看到完成结果）；任务在后台完成 → 通知延迟到窗口恢复后执行 →
/// 被误抑制（用户没看到完成提醒）。
///
/// 修复：以窗口前台时间线（WindowEvent::Focused 维护的最近进入前台时刻）判定——
/// - 窗口当前不在前台 → 不抑制（任务在后台完成，立即/照常展示）。
/// - 窗口在前台且"最近进入前台"在宽限期（FOREGROUND_RESTORE_GRACE）内 →
///   窗口刚从后台恢复，本通知是后台期间排队事件的延迟处理 → 放行展示。
/// - 窗口在前台且非宽限期（长期前台，含从未记录过进入时刻的保守分支）→
///   任务在前台完成，用户已看到结果 → 抑制，切到后台后不补弹。
fn should_suppress_notification(
    foreground: bool,
    last_focus_enter: Option<std::time::SystemTime>,
    now: std::time::SystemTime,
    grace: std::time::Duration,
) -> bool {
    if !foreground {
        return false;
    }
    match last_focus_enter {
        // 无恢复记录（如焦点事件缺失）：保守按长期前台处理（与旧行为一致）
        None => true,
        Some(enter) => !now
            .duration_since(enter)
            .map(|elapsed| elapsed <= grace)
            .unwrap_or(false),
    }
}

/// 品牌 toast 图标的本地路径字符串（正斜杠；纯函数可单测）。
/// tauri-winrt-notification 的 Toast::icon() 内部拼 `src="file:///{}"`——
/// 此处只传正斜杠路径，**不得**再带 file:/// 前缀（否则双重前缀图片加载失败）。
#[cfg(windows)]
fn brand_icon_path() -> String {
    local_path_slashes(&plugin_dir().join(aumid_brand::BRAND_ICON_PNG_FILE))
}

/// Windows 本地路径 → 正斜杠路径字符串（WinRT image src 消费；纯函数可单测）。
#[cfg(windows)]
fn local_path_slashes(path: &std::path::Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// 品牌 toast 展示（Win10/11，2026-09-01 无图标问题修复）：notify-rust 4.18 的
/// Windows 后端无 appLogoOverride API（其 icon() 只生成正文 <image>），而通知
/// 平台对本 AUMID 的资产缓存为空（实测 HandlerAssets 无记录、写注册表 IconUri
/// 不触发刷新；仅 DisplayName 生效——名称显示 DSH 但图标缺失），故改为
/// tauri-winrt-notification 直接构造 XML——显式
/// <image placement="appLogoOverride" src="file:///.../brand-icon.png"/>，
/// 图标显示不依赖系统对 AUMID 的资产解析。512×512 PNG 由系统缩放渲染 48×48
/// （多帧 .ico 会被选中小帧放大导致模糊——实测对比）。
/// click 为 Some 时挂 on_activated（通知点击 → 聚焦窗口 + 派发 focus 事件，
/// 与旧 notify-rust wait_for_response 同一个 WinRT ToastNotification.Activated
/// 事件通道）；None 时不挂（托盘提示，恢复窗口是托盘图标的职责）。
#[cfg(windows)]
fn show_brand_toast(
    app: &AppHandle,
    title: &str,
    body: &str,
    click: Option<NotifyPayload>,
) -> Result<(), String> {
    use tauri_winrt_notification::{IconCrop, Sound, Toast};
    let mut toast = Toast::new(&app.config().identifier)
        .title(title)
        .text1("")
        .text2(body)
        .sound(Some(Sound::Default))
        .icon(
            std::path::Path::new(&brand_icon_path()),
            IconCrop::Square,
            "DSH",
        );
    if let Some(payload) = click {
        let app = app.clone();
        toast = toast.on_activated(move |_| {
            on_notification_clicked(&app, &payload);
            Ok(())
        });
    }
    toast.show().map_err(|e| e.to_string())
}

#[tauri::command]
fn notify(app: AppHandle, payload: NotifyPayload) -> Result<(), String> {
    if let Err(e) = validate_notify_payload(&payload) {
        append_log("notify: 拒绝空 title/body");
        return Err(e);
    }
    // 聚焦抑制：窗口在前台时不弹系统通知。
    // 注意：add_child 后窗口含多 webview，get_webview_window("main") 恒为 None
    // （SPIKE ②），必须用 get_window("main") 取窗口判断焦点。
    // 8/18 修复：抑制判定从"执行时刻前台"升级为"完成时刻前台"——窗口不可见时
    // WebView2 会挂起/延迟页面 JS，host/session-status 帧排队到窗口恢复后才处理，
    // 导致 notify 在恢复后执行。若窗口长期前台（任务在前台完成，用户已看到结果），
    // 即使之后切到后台也不应补弹（用户报告的"切后台后弹出"）；若窗口刚从后台恢复
    // （宽限期内），该通知是后台期间完成任务的延迟处理，应放行展示。见
    // should_suppress_notification 注释。
    let now = std::time::SystemTime::now();
    let foreground = window_in_foreground(&app);
    if should_suppress_notification(
        foreground,
        app.state::<Mutex<ShellState>>()
            .lock()
            .unwrap()
            .last_focus_enter,
        now,
        FOREGROUND_RESTORE_GRACE,
    ) {
        append_log("notify: 窗口已聚焦，抑制通知");
        return Ok(());
    }
    if foreground {
        append_log("notify: 窗口刚恢复前台，放行后台完成的通知");
    }
    // 展示与点击监听放后台线程。tauri-plugin-notification 2.3.3（crates.io 最新）
    // 无 on_notification_received，点击事件只有 notify-rust 的 NotificationHandle 能
    // 拿到（Windows 经 winrt toast Activated 事件，进程存活时派发到本进程）；插件保留
    // 注册供 JS 侧 API 使用，本桥不走插件。见 SPIKE.md Task 5 决策。
    std::thread::spawn(move || {
        // Windows 品牌 toast（2026-09-01 无图标修复）：品牌 AUMID 可用时走
        // show_brand_toast——显式 appLogoOverride，不依赖系统对 AUMID 的资产
        // 解析（注册表 IconUri 在这台 Win10 22H2 上不生效，系统已缓存空资产；
        // 见 show_brand_toast 注释）。点击回调由 on_activated 派发（与旧
        // wait_for_response 同一 WinRT 事件通道）。失败仅记日志（不额外回退，
        // 与旧版缺陷静默的粒度一致）。
        #[cfg(windows)]
        if brand_aumid_usable(&app) {
            match show_brand_toast(&app, &payload.title, &payload.body, Some(payload.clone())) {
                Ok(()) => {
                    if let Ok(mut state) = app.state::<Mutex<ShellState>>().lock() {
                        state.last_notify_payload = serde_json::to_value(&payload).ok();
                    }
                    append_log(&format!("notify: 已展示通知 title={}", payload.title));
                }
                Err(e) => append_log(&format!("notify: 品牌 toast 展示失败: {e}")),
            }
            return;
        }
        // 兜底「品牌不可用 / 非 Windows」：notify-rust 默认 AUMID（Windows 为
        // PowerShell，系统自带注册必显示）。
        let mut n = notify_rust::Notification::new();
        n.summary(&payload.title).body(&payload.body);
        // id 平台差异（审查 I-1）：仅 Linux(xdg replaces_id)/legacy macOS 读取，
        // Windows 后端不读取（同会话通知堆叠）。保留映射覆盖非 Windows 平台。
        if let Some(sid) = &payload.session_id {
            if !sid.is_empty() {
                n.id(session_id_to_u32(sid));
            }
        }
        // Windows 通知铃声（bug 修复）：notify-rust 未设 sound_name 时 windows.rs
        // build_toast 传 sound(None)，tauri-winrt-notification 渲染成
        // <audio silent="true"/>——通知永远静音。显式指定 "Default"（Sound::Default
        // → 不写 audio 元素 → 系统默认通知铃声，跟随系统/应用通知设置）。
        // macOS 的 maybe_sound(None) 语义不同（无自定义声音，不产生静音标记），
        // 待 darwin 构建验证后再决定是否同样显式指定。
        #[cfg(windows)]
        n.sound_name("Default");
        match n.show() {
            Ok(handle) => {
                // 展示成功后才缓存（审查 M-2）：last_notify_payload 语义为
                // "最近一次成功展示"；点击回调按通知捕获 payload 防串号，此处缓存
                // 供可观测性与后续任务取用。
                if let Ok(mut state) = app.state::<Mutex<ShellState>>().lock() {
                    state.last_notify_payload = serde_json::to_value(&payload).ok();
                }
                append_log(&format!("notify: 已展示通知 title={}", payload.title));
                // 等待用户动作：Default = 点击通知本体，Action = 点击动作按钮（本桥未加
                // 按钮），Closed = 被关闭/超时。仅点击时聚焦窗口并派发 dsh-desktop:focus。
                let _ = handle.wait_for_response(|response: &NotificationResponse| {
                    if matches!(
                        response,
                        NotificationResponse::Default | NotificationResponse::Action(_)
                    ) {
                        on_notification_clicked(&app, &payload);
                    }
                });
            }
            Err(e) => append_log(&format!("notify: 展示失败: {e}")),
        }
    });
    Ok(())
}

// 通知点击回调（wait_for_response 线程）：聚焦主窗口 + content webview
// 派发 dsh-desktop:focus CustomEvent（detail 携带原始 payload）。
fn on_notification_clicked(app: &AppHandle, payload: &NotifyPayload) {
    append_log(&format!("notify: 通知被点击 type={}", payload.kind));
    show_window(app);
    if let Some(wv) = app.get_webview("content") {
        // detail 为 camelCase 序列化的原始 payload（type/title/body/sessionId），
        // 页面侧按 sessionId 定位会话；缺失时按"当前会话"处理（Plan 2）。
        let detail = serde_json::to_value(payload).unwrap_or_else(|_| serde_json::json!({}));
        let js = format!(
            "window.dispatchEvent(new CustomEvent('dsh-desktop:focus', {{ detail: {detail} }}))"
        );
        let _ = health::traced("eval:notify_click", || wv.eval(&js));
    }
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            titlebar_action,
            shell_retry,
            shell_get_state,
            shell_mark,
            shell_navigate,
            shell_open_external,
            splash_wallpaper,
            notify,
            shell_theme_sync
        ])
        .setup(|app| {
            // launcher.json 解析（Task 2）：--launcher 参数优先，缺省用
            // $DSH_HOME（或 ~/.dsh）下的默认路径；解析失败 eprintln! 降级
            // 并记入 shell.log（约束"加载详情与错误均记日志"，审查 I1）。
            // args_os + to_string_lossy（最终修复波）：非 UTF-8 参数不再 panic
            // （args() 遇非 UTF-8 直接 panic），以替换字符降级。
            let launcher_path = std::env::args_os()
                .map(|a| a.to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .windows(2)
                .find(|w| w[0] == "--launcher")
                .map(|w| std::path::PathBuf::from(&w[1]))
                .unwrap_or_else(default_launcher_path);
            let config = match load_launcher(&launcher_path) {
                Ok(cfg) => Some(cfg),
                Err(e) => {
                    eprintln!("[dsh-desktop-shell] {e}");
                    append_log(&format!("launcher: {e}"));
                    None
                }
            };
            // 外部链接处理：捕获 server.url 的 origin（config 即将移入 ShellState，
            // 内容 webview 的导航/新窗口判定需要它；解析失败 = 无放行清单，所有
            // 非本地 URL 一律视为外部）。
            let server_url: Option<tauri::Url> = config
                .as_ref()
                .and_then(|c| tauri::Url::parse(&c.server.url).ok());
            app.manage(Mutex::new(ShellState {
                config,
                launcher_path,
                current_state: None,
                retry_in_flight: false,
                last_notify_payload: None,
                last_focus_enter: None,
                child: None,
                launch_url: None,
                tray_ok: false,
                last_window_save: None,
                last_window_snapshot: None,
                window_state_applied: false,
                // 持久化标志：读取 tray-hint.json，已提示过（shown=true）→ 本次
                // 启动不再提示；缺失/损坏 → 未提示过（安装后首次关闭时提示）。
                tray_hint_shown: tray_hint::load(&tray_hint_path())
                    .map(|h| h.shown)
                    .unwrap_or(false),
            }));
            // Windows toast 品牌注册（2026-09-01）：setup 早期执行，不依赖窗口/
            // 托盘；失败仅记日志（见 ensure_brand_aumid 注释）。
            #[cfg(windows)]
            ensure_brand_aumid(&app.handle());

            let window = app.get_window("main").expect("main window missing");
            // 跨平台标题栏（Task 2）：Windows 毛玻璃。Mica（Win11）→ Acrylic（Win10 1703+）
            // 回退；均失败则记日志并尽力给标题栏加 .solid 类回退纯色（eval 已加载感知：
            // 页面未就绪时挂 DOMContentLoaded，元素缺失不抛错；setup 期 eval 仍可能早于
            // 页面存在而被丢弃——失败无害，仅美观降级，永不白屏；SPIKE ③ 同源竞态，
            // 此处不做状态机依赖）。
            #[cfg(target_os = "windows")]
            {
                use tauri::utils::config::WindowEffectsConfig;
                use tauri::window::Effect;
                let effects = |effects: Vec<Effect>| WindowEffectsConfig {
                    effects,
                    state: None,
                    radius: None,
                    color: None,
                };
                if health::traced("set_effects:mica", || {
                    window.set_effects(effects(vec![Effect::Mica]))
                })
                .is_err()
                {
                    if health::traced("set_effects:acrylic", || {
                        window.set_effects(effects(vec![Effect::Acrylic]))
                    })
                    .is_err()
                    {
                        append_log("titlebar: Mica/Acrylic 均不可用，使用纯色兜底");
                        let _ = app.get_webview("main").map(|w| {
                            w.eval("const f=()=>{const b=document.getElementById('bar');if(b)b.classList.add('solid')};document.readyState==='loading'?document.addEventListener('DOMContentLoaded',f):f()")
                        });
                    }
                }
            }
            // 布局基准：inner_size（客户端区，不含 Windows 无边框窗口的隐形 resize 边框），
            // 并换算为逻辑尺寸（DPI 缩放），layout_bounds 全程使用逻辑坐标。见 task-1-report 修复轮 1（I1）。
            let scale = window.scale_factor().unwrap_or(1.0);
            let inner = window.inner_size().unwrap_or_default().to_logical::<f64>(scale);
            let (titlebar_bounds, content_bounds) =
                layout_bounds(inner.width, inner.height);

            // 布局（Task 4 调整，Task 1 SPIKE 结论）：config 默认 webview（label main）
            // 加载 titlebar.html 充当标题栏（顶部 40px，只显示本地标题栏，永不导航远程 URL）；
            // 内容 webview 由 add_child 创建（label content，加载 skeleton.html）。
            // （tauri 2.11：WebviewBuilder 无 build()，须用 Window::add_child(builder, position, size)；
            //   WebviewBuilder / Manager::get_webview / Window::add_child 均需 tauri "unstable" feature，见 SPIKE.md）
            health::traced("set_bounds:titlebar:setup", || {
                app.get_webview("main")
                    .expect("main webview missing")
                    .set_bounds(titlebar_bounds)
            })?;

            // 桥注入（Task 5）：创建时链式 .initialization_script(BRIDGE_SCRIPT)，
            // Webview2 AddScriptToExecuteOnDocumentCreated 语义——骨架页与远程
            // 导航后的每个新文档都先注入再执行页面脚本，消除 SPIKE ③ 的 setup-eval
            // 加载竞态（Webview 运行时无 on_page_load，仅 WebviewBuilder 创建期可挂）。
            let mut builder = tauri::webview::WebviewBuilder::new(
                "content",
                tauri::WebviewUrl::App("skeleton.html".into()),
            )
            // 启动白屏修复（2026-08-27）：WebView2 合成器在页面首帧前默认白色
            // （DefaultBackgroundColor 默认白），导航 skeleton.html（深色封面
            // rgb(21,21,23)）与封面淡出后导航 Web UI 期间都会露出白屏；内联 CSS
            // 管不到合成帧。background_color 映射 WebView2 DefaultBackgroundColor，
            // 首帧前背景即封面色，同时兜住远程导航的二次白屏。
            .background_color(tauri::webview::Color(21, 21, 23, 255))
            // 官方 HTML5 DnD 兼容（工作区/会话拖拽排序修复）：内容 webview 是
            // WebviewBuilder::new 手建、不读窗口配置（tauri.conf.json 的
            // dragDropEnabled 只对从配置创建的 webview 生效），
            // drag_drop_handler_enabled 缺省 true——WebView2 下 wry 会注册 OLE
            // drop target 以接收 tauri://drag-drop 文件拖放事件，吞掉页面内的
            // dragstart/dragover/drop（官方排序拖不动、光标显示禁止拖拽）。
            // 壳无任何文件拖放功能，禁用零成本；官方 API 文档：Disabling is
            // required to use HTML5 drag and drop APIs on the frontend on Windows。
            // 回归由 config_drag_drop_tests 源码断言兜底。
            .disable_drag_drop_handler()
            .initialization_script(BRIDGE_SCRIPT)
            .initialization_script(THEME_SYNC_SCRIPT)
            .initialization_script(CONTEXT_MENU_SCRIPT);
            // Task 9：悬浮标题栏仅 Win/Linux 注入（macOS 由原生红绿灯 +
            // titlebar.html 承担标题栏职责）。
            #[cfg(not(target_os = "macos"))]
            {
                builder = builder.initialization_script(TITLEBAR_SCRIPT);
            }
            // 外部链接处理（bug 修复）：本地 URL 放行；外部 URL 交给系统浏览器。
            // on_navigation 拦"原地导航"（无 target 的 <a>、服务端 redirect），
            // on_new_window 拦 target="_blank" / window.open —— 后者不注册时 wry
            // 默认 SetHandled(true) 静默拒绝，即"点击无反应"的根因。
            let link_app = app.handle().clone();
            let link_server_url = server_url.clone();
            builder = builder.on_navigation(move |url| {
                if is_allowed_local(url, &link_server_url) {
                    return true;
                }
                handle_external(&link_app, url);
                false
            });
            let link_app = app.handle().clone();
            let link_server_url = server_url.clone();
            builder = builder.on_new_window(move |url, _features| {
                if is_allowed_local(&url, &link_server_url) {
                    return tauri::webview::NewWindowResponse::Allow;
                }
                handle_external(&link_app, &url);
                tauri::webview::NewWindowResponse::Deny
            });
            let content = app
                .get_window("main")
                .expect("main window missing")
                .add_child(builder, content_bounds.position, content_bounds.size)?;
            let _ = content;

            // resize 同步两个 webview bounds。
            // （注意：标题栏 webview 即 config 默认 webview（label main）；本窗口已无
            //  label "titlebar" 的 webview，get_webview("titlebar") 恒为 None。）
            let app_handle = app.handle().clone();
            let win = app.get_window("main").expect("main window missing");
            win.on_window_event(move |event| {
                // 前台时间线（8/18 修复）：Focused 事件维护 last_focus_enter，
                // notify 抑制据此区分"任务前台完成"与"后台完成延迟处理"。日志供
                // 现场核对（shell.log 时间线：窗口何时切走/恢复，通知何时到达）。
                if let WindowEvent::Focused(focused) = event {
                    let now = std::time::SystemTime::now();
                    let state = app_handle.state::<Mutex<ShellState>>();
                    let mut guard = state.lock().unwrap();
                    if *focused {
                        guard.last_focus_enter = Some(now);
                        append_log("window: 获得焦点（前台）");
                    } else {
                        append_log("window: 失去焦点（后台）");
                    }
                }
                // 关闭到托盘（2026-08-19）：closeToTray=true 且托盘可用（tray_ok）→
                // prevent_close + hide（服务不停，child 句柄保留，托盘退出时再停）；
                // 其余情况（false / 托盘创建失败）→ 停服后放行关闭（Tauri 默认最后
                // 窗口关闭即退出 run loop，符合"直接退出"语义）。修复轮 1：托盘失败
                // 时不能隐藏（无托盘可恢复，应用看似死了服务还在跑）。最终修复波 I-1：
                // 决策提纯为 should_hide_on_close，锁内读 config + tray_ok 后调用。
                if let WindowEvent::CloseRequested { .. } = event {
                    save_window_state_now(&app_handle);
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let state = app_handle.state::<Mutex<ShellState>>();
                    let hide = {
                        let guard = state.lock().unwrap();
                        should_hide_on_close(guard.config.as_ref(), guard.tray_ok)
                    };
                    if hide {
                        api.prevent_close();
                        if let Some(w) = app_handle.get_window("main") {
                            let _ = health::traced("window.hide:close", || w.hide());
                        }
                        // 托盘首次隐藏提示（2026-08-31，P1-4；2026-09-01 持久化）：
                        // 安装后第一次关闭到托盘时弹系统通知，告知"仍在后台运行、
                        // 点击托盘恢复"——窗口直接消失无提示时用户会误以为应用已退出
                        // （服务仍在后台）。置位即落盘 tray-hint.json，之后跨进程
                        // 静默（不再提示）。走 notify-rust 与通知桥同一通道（tauri
                        // 2.11 TrayIcon 无气泡 API）；Windows AUMID 处理与 notify 桥
                        // 同款（未注册时回退 PowerShell AUMID）。通知无需点击回调
                        // （恢复窗口是托盘图标的职责）。
                        let hint = {
                            let state = app_handle.state::<Mutex<ShellState>>();
                            let mut guard = state.lock().unwrap();
                            if guard.tray_hint_shown {
                                false
                            } else {
                                guard.tray_hint_shown = true;
                                true
                            }
                        };
                        if hint {
                            // 置位即落盘（锁外，同 window-state 模式）：进程被杀/
                            // 崩溃也不丢失标志；落盘失败仅记日志（下次启动可能
                            // 再提示一次，尽力而为）。
                            if let Err(e) = tray_hint::save(
                                &tray_hint_path(),
                                &tray_hint::TrayHint { shown: true },
                            ) {
                                append_log(&format!("tray: 首次隐藏提示标志落盘失败: {e}"));
                            }
                            let hint_app = app_handle.clone();
                            std::thread::spawn(move || {
                                // 2026-09-01 无图标修复：品牌 AUMID 可用时与 notify
                                // 桥同走 show_brand_toast（显式 appLogoOverride）。
                                // 无需点击回调（恢复窗口是托盘图标的职责）。
                                #[cfg(windows)]
                                if brand_aumid_usable(&hint_app) {
                                    match show_brand_toast(
                                        &hint_app,
                                        "DSH 仍在后台运行",
                                        "窗口已最小化到托盘，点击托盘图标可恢复。",
                                        None,
                                    ) {
                                        Ok(()) => append_log("tray: 已展示首次隐藏提示"),
                                        Err(e) => append_log(&format!(
                                            "tray: 首次隐藏提示失败: {e}"
                                        )),
                                    }
                                    return;
                                }
                                let mut n = notify_rust::Notification::new();
                                n.summary("DSH 仍在后台运行")
                                    .body("窗口已最小化到托盘，点击托盘图标可恢复。");
                                match n.show() {
                                    Ok(_) => append_log("tray: 已展示首次隐藏提示"),
                                    Err(e) => {
                                        append_log(&format!("tray: 首次隐藏提示失败: {e}"))
                                    }
                                }
                            });
                        }
                        append_log("关闭请求：已隐藏到托盘（服务继续运行）");
                    } else {
                        // 外层日志只反映决策本身；停服与否/成败由
                        // stop_shell_started_service 内部日志体现（无壳拉起服务时
                        // child=None，此处仅记退出决策，避免"停止壳拉起的服务"失真）。
                        stop_shell_started_service(&app_handle);
                        append_log("关闭请求：直接退出（关闭到托盘未启用或托盘不可用）");
                    }
                }
                if let WindowEvent::Resized(size) = event {
                    // 最小化时 Windows 把客户区收缩为任务栏残留尺寸（实测 144×20），
                    // tao 仍发 Resized；若照常同步 content webview bounds，页面视口会
                    // 收到 <1024 的 resize，触发 DSH Web AppFrame 的响应式断点
                    // （SIDEBAR_AUTO_COLLAPSE=1024）自动折叠侧边栏——浏览器最小化时
                    // 布局视口保持不变，无此问题（2026-08-26 修复；现场证据：最小化
                    // → 视口 144×20 → frame data-sidebar-collapsed=true → 折叠，
                    // 恢复 → 1280×800 → 展开）。最小化期间窗口不可见，webview 尺寸
                    // 无需跟随；恢复时 Resized 带真实尺寸照常同步。
                    let minimized = app_handle
                        .get_window("main")
                        .map(|w| w.is_minimized().unwrap_or(false))
                        .unwrap_or(false);
                    if minimized {
                        return;
                    }
                    // Resized 为物理像素，先按当前缩放换算为逻辑尺寸再布局。
                    let scale = app_handle
                        .get_window("main")
                        .and_then(|w| w.scale_factor().ok())
                        .unwrap_or(1.0);
                    let logical = size.to_logical::<f64>(scale);
                    let (tb, ct) = layout_bounds(logical.width, logical.height);
                    // 健康埋点：窗口尺寸变化只进环形缓冲（不写盘），异常 dump 时回放。
                    health::note_window_event(
                        "Resized",
                        format!("{}x{}", logical.width, logical.height),
                    );
                    if let (Some(titlebar_wv), Some(content_wv)) = (
                        app_handle.get_webview("main"),
                        app_handle.get_webview("content"),
                    ) {
                        let _ = health::traced("set_bounds:titlebar", || titlebar_wv.set_bounds(tb));
                        let _ = health::traced("set_bounds:content", || content_wv.set_bounds(ct));
                    }
                    maybe_save_window_state(&app_handle);
                }
                if let WindowEvent::Moved(_) = event {
                    health::note_window_event("Moved", String::new());
                    maybe_save_window_state(&app_handle);
                }
            });

            // 托盘（2026-08-19 关闭到托盘）：常驻。左键单击切换窗口显隐；
            // 右键菜单「显示窗口 / 退出」。图标优先应用默认图标，兜底
            // include_image!（品牌 32x32；macOS 菜单栏 template 图标优化
            // 留待 darwin 构建验证，见设计 §5.2）。
            // 修复轮 1（审查 Important + Minor）：菜单/托盘任一构建失败都记日志
            // 降级不崩溃（不能 ? 传播——setup 错误会中止应用启动），并视为托盘
            // 不可用（tray_ok=false → 关闭按 closeToTray=false 语义直接退出）。
            let menu = (|| -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
                Ok(MenuBuilder::new(app)
                    .item(&MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)?)
                    .item(&MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?)
                    .build()?)
            })();
            let tray_ok = match menu {
                Ok(menu) => match TrayIconBuilder::with_id("main")
                    .icon(
                        app.default_window_icon()
                            .cloned()
                            .unwrap_or_else(|| tauri::include_image!("icons/32x32.png")),
                    )
                    .tooltip("DSH")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id().as_ref() {
                        "show" => show_window(app),
                        "quit" => {
                            stop_shell_started_service(app);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        // 只处理左键 Up（Down/Up 双事件若不区分会切换两次）
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            let visible = app
                                .get_window("main")
                                .map(|w| w.is_visible().unwrap_or(false))
                                .unwrap_or(false);
                            if visible {
                                let _ = app
                                    .get_window("main")
                                    .map(|w| health::traced("window.hide:tray", || w.hide()));
                            } else {
                                show_window(app);
                            }
                        }
                    })
                    .build(app)
                {
                    Ok(_) => {
                        append_log("tray: 托盘图标已创建");
                        true
                    }
                    Err(e) => {
                        append_log(&format!("tray: 托盘创建失败（关闭将直接退出）: {e}"));
                        false
                    }
                },
                Err(e) => {
                    append_log(&format!("tray: 托盘菜单创建失败（关闭将直接退出）: {e}"));
                    false
                }
            };
            // 托盘可用性写回状态：CloseRequested 分支据此决定隐藏还是直接退出。
            app.state::<Mutex<ShellState>>().lock().unwrap().tray_ok = tray_ok;

            // 启动状态机（后台线程）：探测端口 → 必要时拉起服务 → 就绪后导航内容 webview。
            append_log("setup: 完成（窗口与 webview 就绪）");
            // 健康埋点（0.1.1，2026-09-17）：日志 + 看门狗线程。本版只观测、不干预
            // ——不改既有行为，目的是下次 WebView2 卡死时留下壳内视角的现场。
            {
                let mut health_log = log_path();
                health_log.set_file_name("shell-health.log");
                health::init(health_log, std::process::id());
                #[cfg(windows)]
                match window.hwnd() {
                    Ok(hwnd) => health::start_watchdog(hwnd.0 as isize),
                    Err(e) => append_log(&format!("health: 取 hwnd 失败，看门狗未启动: {e}")),
                }
            }
            run_startup(app.handle().clone());
            Ok(())
        })
        // 外部链接处理（bug 修复）：opener 插件提供跨平台"系统浏览器打开"，
        // app.opener() 依赖此注册（未注册会 panic）。
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // add_child 之后窗口含多 webview（is_webview_window=false），get_webview_window("main")
            // 恒为 None；窗口句柄经 get_window("main") 获取（lib.rs 各分支同款）。
            // 完整激活序列（含隐藏到托盘态恢复）统一走 show_window（修复轮 1 I2 + 2026-08-19）。
            show_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// ---- 通知桥单测（Task 5）----
// notify 的校验与会话 id 映射是纯逻辑，可在无窗口环境下验证。
#[cfg(test)]
mod notify_tests {
    use super::*;

    fn payload(title: &str, body: &str, session_id: Option<&str>) -> NotifyPayload {
        NotifyPayload {
            kind: "task-done".into(),
            title: title.into(),
            body: body.into(),
            session_id: session_id.map(|s| s.into()),
        }
    }

    #[test]
    fn validation_rejects_empty_title() {
        let p = payload("", "body", None);
        assert!(validate_notify_payload(&p).is_err());
    }

    #[test]
    fn validation_rejects_empty_body() {
        let p = payload("title", "", None);
        assert!(validate_notify_payload(&p).is_err());
    }

    #[test]
    fn validation_rejects_whitespace_only() {
        let p = payload("  ", " \t\n", None);
        assert!(validate_notify_payload(&p).is_err());
    }

    #[test]
    fn validation_accepts_valid_payload() {
        let p = payload("任务完成", "处理完毕", Some("s1"));
        assert!(validate_notify_payload(&p).is_ok());
    }

    #[test]
    fn session_id_numeric_maps_directly() {
        assert_eq!(session_id_to_u32("42"), 42);
        assert_eq!(session_id_to_u32("0"), 0);
    }

    #[test]
    fn session_id_hash_is_stable() {
        // 非数字会话 id 稳定映射（同一 id 两次映射结果一致；Linux/macOS 通知替换去重
        // 用——Windows 后端不读取 id，见 session_id_to_u32 注释）。
        let a = session_id_to_u32("session-abc-123");
        let b = session_id_to_u32("session-abc-123");
        assert_eq!(a, b);
        assert_ne!(a, session_id_to_u32("session-abc-124"));
    }

    // 2026-09-01 无图标修复回归：tauri-winrt-notification 的 Toast::icon() 内部
    // 拼 src="file:///{}"——传入路径必须是正斜杠（不含 file:/// 前缀），否则
    // 双重前缀导致图片加载失败（图标仍不显示）。
    #[cfg(windows)]
    #[test]
    fn icon_source_uses_forward_slashes_without_scheme() {
        let p = std::path::PathBuf::from(r"C:/Users/tester\.dsh\plugins\dsh-desktop\brand-icon.png");
        let src = local_path_slashes(&p);
        assert_eq!(src, "C:/Users/tester/.dsh/plugins/dsh-desktop/brand-icon.png");
        assert!(!src.starts_with("file:///"), "不得带 file:/// 前缀，库会自行拼接");
    }

    // bug 修复回归：AUMID UTF-16LE 扫描（.lnk PropertyStore 存储格式）。
    #[cfg(windows)]
    #[test]
    fn lnk_aumid_scan_detects_registered_property() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&[0x4C, 0x00, 0x00, 0x00]); // 前置任意字节（类型头）
        for u in "com.dsh-plugins.dsh-desktop-shell".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        assert!(lnk_contains_aumid(
            &bytes,
            "com.dsh-plugins.dsh-desktop-shell"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn lnk_aumid_scan_absent_for_other_content() {
        // 普通文本字节（非 UTF-16）不误报
        assert!(!lnk_contains_aumid(
            b"some other lnk content without aumid".as_slice(),
            "com.dsh-plugins.dsh-desktop-shell"
        ));
        // 其他 AUMID 的 UTF-16 不误报
        let mut bytes = Vec::new();
        for u in "com.other.app".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        assert!(!lnk_contains_aumid(
            &bytes,
            "com.dsh-plugins.dsh-desktop-shell"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn lnk_aumid_scan_empty_needle_never_matches() {
        assert!(!lnk_contains_aumid(&[0u8; 16], ""));
    }

    // bug 修复回归：Windows 前台判定（GetForegroundWindow == hwnd）。
    // 内容 webview 是子窗口，tao is_focused 在点击页面后恒为 false，
    // 前台判定必须基于 GetForegroundWindow 而非 is_focused（见 window_in_foreground）。
    #[cfg(windows)]
    #[test]
    fn foreground_check_matches_real_foreground_window() {
        let fg = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        assert!(is_foreground_window(fg));
        // 伪造句柄不可能等于真实前台窗口（无窗口环境前台为 null 同样不匹配）
        assert!(!is_foreground_window(windows::Win32::Foundation::HWND(
            0x1234 as _
        )));
    }

    // C1 回归（2026-08-20）：缓存失效判定——目录 mtime 集合变化才重扫（纯函数）。
    #[cfg(windows)]
    #[test]
    fn aumid_cache_stale_compares_dir_mtimes() {
        use std::path::PathBuf;
        let dirs_a = vec![(
            PathBuf::from("C:/x"),
            Some(std::time::SystemTime::UNIX_EPOCH),
        )];
        let dirs_b = vec![(
            PathBuf::from("C:/x"),
            Some(
                std::time::SystemTime::UNIX_EPOCH
                    + std::time::Duration::from_secs(1),
            ),
        )];
        let dirs_c = vec![];
        let cache = AumidCache {
            registered: true,
            dir_mtimes: dirs_a.clone(),
        };
        // 相同目录 mtime 集合 → 不失效（复用缓存）
        assert!(!aumid_cache_stale(Some(&cache), &dirs_a));
        // mtime 变化 → 失效（快捷方式增删）
        assert!(aumid_cache_stale(Some(&cache), &dirs_b));
        // 目录集合变化（目录被删/新增）→ 失效
        assert!(aumid_cache_stale(Some(&cache), &dirs_c));
        // 无缓存 → 失效（首次）
        assert!(aumid_cache_stale(None, &dirs_a));
    }

    // 8/18 修复回归：抑制判定区分"任务前台完成"（长期前台 → 抑制）与
    // "后台完成、窗口恢复后延迟处理"（宽限期内 → 放行），修复"前台完成任务、
    // 切到后台后补弹通知"与"后台完成任务、恢复窗口后通知被误抑制"两类问题。
    #[test]
    fn suppression_judges_foreground_and_restore_grace() {
        let now = std::time::SystemTime::now();
        let grace = std::time::Duration::from_secs(3);
        let ago = |secs: u64| {
            now.checked_sub(std::time::Duration::from_secs(secs))
                .unwrap()
        };
        // 后台：不抑制（任务在后台完成，应展示）
        assert!(!should_suppress_notification(false, None, now, grace));
        assert!(!should_suppress_notification(false, Some(now), now, grace));
        // 前台 + 无恢复记录：保守按长期前台处理（与旧行为一致，抑制）
        assert!(should_suppress_notification(true, None, now, grace));
        // 前台 + 刚恢复（宽限期内）：放行（后台完成任务的通知延迟到恢复后处理）
        assert!(!should_suppress_notification(
            true,
            Some(ago(1)),
            now,
            grace
        ));
        // 恰好边界（== grace）：放行（<= 语义）
        assert!(!should_suppress_notification(
            true,
            Some(now.checked_sub(grace).unwrap()),
            now,
            grace
        ));
        // 前台 + 长期（超出宽限期）：抑制（任务在前台完成，用户已看到结果）
        assert!(should_suppress_notification(
            true,
            Some(ago(60)),
            now,
            grace
        ));
        assert!(should_suppress_notification(
            true,
            Some(ago(3600)),
            now,
            grace
        ));
    }
}

// ---- 外部链接判定单测（bug 修复回归）----
// is_allowed_local 是纯逻辑：本地（tauri 协议 + 服务同源）放行，外部拒绝。
#[cfg(test)]
mod link_tests {
    use super::*;

    fn server_url() -> Option<tauri::Url> {
        Some("http://127.0.0.1:3080".parse().unwrap())
    }

    #[test]
    fn allows_tauri_protocol_pages() {
        // macOS/Linux 形态
        assert!(is_allowed_local(
            &"tauri://localhost/skeleton.html".parse().unwrap(),
            &None
        ));
        // Windows 形态（tauri 自定义协议走 http(s)://tauri.localhost）
        assert!(is_allowed_local(
            &"http://tauri.localhost/skeleton.html".parse().unwrap(),
            &None
        ));
        assert!(is_allowed_local(
            &"https://tauri.localhost/x".parse().unwrap(),
            &None
        ));
    }

    #[test]
    fn allows_server_origin_only() {
        let s = server_url();
        assert!(is_allowed_local(
            &"http://127.0.0.1:3080/".parse().unwrap(),
            &s
        ));
        assert!(is_allowed_local(
            &"http://127.0.0.1:3080/some/path?q=1".parse().unwrap(),
            &s
        ));
        // 同 host 不同端口：外部
        assert!(!is_allowed_local(
            &"http://127.0.0.1:3081/".parse().unwrap(),
            &s
        ));
        // 不同 host（含 localhost 别名）：外部
        assert!(!is_allowed_local(
            &"http://localhost:3080/".parse().unwrap(),
            &s
        ));
        assert!(!is_allowed_local(
            &"http://127.0.0.2:3080/".parse().unwrap(),
            &s
        ));
        // https 同 host：协议不同即外部
        assert!(!is_allowed_local(
            &"https://127.0.0.1:3080/".parse().unwrap(),
            &s
        ));
    }

    #[test]
    fn rejects_external_urls() {
        let s = server_url();
        assert!(!is_allowed_local(
            &"https://example.com/".parse().unwrap(),
            &s
        ));
        assert!(!is_allowed_local(
            &"https://example.com/docs".parse().unwrap(),
            &s
        ));
    }

    #[test]
    fn rejects_non_http_schemes() {
        // 无服务配置时 file:/mailto: 等一律外部（含 tauri.localhost 之外的域）
        assert!(!is_allowed_local(
            &"file:///C:/x.html".parse().unwrap(),
            &None
        ));
        assert!(!is_allowed_local(
            &"mailto:a@b.c".parse().unwrap(),
            &server_url()
        ));
        assert!(!is_allowed_local(
            &"https://evil-tauri.localhost/".parse().unwrap(),
            &None
        ));
    }
}

// ---- 启动握手单测（Task 8）----
// ready_state_for_url 是纯逻辑（URL 校验 + ready 状态构造），可在无窗口环境验证。
#[cfg(test)]
mod startup_tests {
    use super::*;

    #[test]
    fn ready_state_has_normalized_url() {
        let v = ready_state_for_url("http://127.0.0.1:3080").unwrap();
        assert_eq!(v["phase"], "ready");
        // url crate 规范化：补全路径 "/"
        assert_eq!(v["url"], "http://127.0.0.1:3080/");
    }

    #[test]
    fn ready_state_keeps_url_path() {
        let v = ready_state_for_url("http://localhost:3080/sub").unwrap();
        assert_eq!(v["url"], "http://localhost:3080/sub");
    }

    #[test]
    fn ready_state_rejects_invalid_url() {
        let err = ready_state_for_url("不是 URL").unwrap_err();
        assert!(err.contains("无效的服务 URL"));
        assert!(ready_state_for_url("").is_err());
        assert!(ready_state_for_url("http://").is_err());
    }
}

// ---- 布局单测（Task 9）----
// layout_bounds 平台门控：非 macOS = 幽灵标题栏（0×0）+ 内容全窗；
// macOS = 40px 标题栏条 + 剩余内容。两分支按编译平台各测其一。
// 说明：tauri::Rect 的 position/size 字段是 dpi 枚举（Position/Size），
// 无直接 .x/.y/.width/.height 字段；故经 helper 解包 Logical 变体后断言
// （brief 原代码按 struct 字段访问，无法通过编译，见 task-1-report）。
#[cfg(test)]
mod layout_tests {
    use super::*;

    // 解包 Logical 位置，返回 (x, y)
    fn logical_xy(rect: &tauri::Rect) -> (f64, f64) {
        match rect.position {
            tauri::Position::Logical(p) => (p.x, p.y),
            _ => panic!("expected logical position"),
        }
    }

    // 解包 Logical 尺寸，返回 (width, height)
    fn logical_wh(rect: &tauri::Rect) -> (f64, f64) {
        match rect.size {
            tauri::Size::Logical(s) => (s.width, s.height),
            _ => panic!("expected logical size"),
        }
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn non_macos_layout_hides_titlebar_and_fills_content() {
        let (tb, ct) = layout_bounds(1280.0, 800.0);
        // 幽灵标题栏：0×0，不渲染、不接收输入
        assert_eq!(logical_xy(&tb), (0.0, 0.0));
        assert_eq!(logical_wh(&tb), (0.0, 0.0));
        // 内容铺满全窗
        assert_eq!(logical_xy(&ct), (0.0, 0.0));
        assert_eq!(logical_wh(&ct), (1280.0, 800.0));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_layout_keeps_titlebar_strip() {
        let (tb, ct) = layout_bounds(1280.0, 800.0);
        assert_eq!(logical_xy(&tb), (0.0, 0.0));
        assert_eq!(logical_wh(&tb), (1280.0, TITLEBAR_HEIGHT));
        assert_eq!(logical_xy(&ct), (0.0, TITLEBAR_HEIGHT));
        assert_eq!(logical_wh(&ct), (1280.0, 800.0 - TITLEBAR_HEIGHT));
    }
}

// ---- 注入脚本健全性单测（Task 9）----
// TITLEBAR_SCRIPT 是嵌入二进制的大段 JS，编译期无法校验语义；
// 此处断言必需标记存在，防止误删关键逻辑。
#[cfg(test)]
mod titlebar_script_tests {
    use super::*;

    #[test]
    fn script_contains_required_parts() {
        let s = TITLEBAR_SCRIPT;
        assert!(s.contains("dsh-titlebar"), "容器 id");
        assert!(s.contains("data-tauri-drag-region"), "拖拽区");
        assert!(s.contains("titlebar_action"), "窗口按钮命令");
        assert!(s.contains("minimize"), "最小化");
        assert!(s.contains("toggle_maximize"), "最大化/还原");
        assert!(s.contains("close"), "关闭");
        assert!(s.contains("is_maximized"), "最大化状态查询");
        assert!(s.contains("padding-right"), "顶部条避让注入");
        assert!(
            s.contains("data-scheme"),
            "主题属性（跟随文档 color-scheme）"
        );
        assert!(s.contains("MutationObserver"), "主题切换监听");
        assert!(s.contains("colorScheme"), "读取文档实际 color-scheme");
        assert!(s.contains("data-dsh-overlay"), "immersive 隐藏按钮规则");
        // 2026-08-31（P1-2/P2-5/P2-7/P2-8）：新增能力断言，防误删关键逻辑
        assert!(s.contains("ResizeObserver"), "顶部条避让运行时测量（P2-5）");
        assert!(s.contains("getBoundingClientRect"), "顶部条避让几何计算（P2-5）");
        assert!(s.contains("focus-visible"), "键盘焦点可见（P2-7）");
        assert!(s.contains("tabindex"), "窗口按钮 Tab 序列提前（P2-7）");
        assert!(s.contains("transition"), "hover 过渡（P2-8）");
        assert!(s.contains("prefers-reduced-motion"), "reduced-motion 关闭过渡");
    }
}

// ---- 主题同步脚本健全性单测（2026-08-31，P1-2）----
// THEME_SYNC_SCRIPT 是嵌入二进制的大段 JS，编译期无法校验语义；
// 断言必需标记存在，防止误删关键逻辑。
#[cfg(test)]
mod theme_sync_script_tests {
    use super::*;

    #[test]
    fn theme_sync_script_contains_required_parts() {
        let s = THEME_SYNC_SCRIPT;
        assert!(s.contains("shell_theme_sync"), "主题同步 invoke 命令");
        assert!(s.contains("colorScheme"), "读取文档实际 color-scheme");
        assert!(s.contains("MutationObserver"), "主题切换监听");
        assert!(s.contains("requestAnimationFrame"), "rAF 节流");
        assert!(s.contains("DOMContentLoaded"), "文档就绪再启动");
        assert!(s.contains("light"), "浅色分支");
        assert!(s.contains("dark"), "深色分支");
    }
}

// ---- 桥注入脚本健全性单测（沉浸状态联动）----
#[cfg(test)]
mod bridge_script_tests {
    use super::*;

    #[test]
    fn bridge_script_contains_required_parts() {
        let s = BRIDGE_SCRIPT;
        assert!(s.contains("__dshDesktop"), "桥对象");
        assert!(s.contains("version"), "版本号");
        assert!(s.contains("notify"), "通知方法");
        assert!(s.contains("setOverlay"), "沉浸状态方法");
        assert!(s.contains("data-dsh-overlay"), "沉浸状态属性");
        assert!(s.contains("removeAttribute"), "退出沉浸时移除属性");
        assert!(s.contains("mark"), "mark 上报方法（A5）");
        assert!(s.contains("webui_load"), "页面加载完成自动上报（A5）");
        assert!(
            s.contains("shell_open_external"),
            "外部链接拦截 invoke（2026-08-25 修复）"
        );
        assert!(
            s.contains("closest('a[href]')"),
            "外部链接拦截器锚点查找"
        );
        assert!(
            s.contains("u.origin === location.origin"),
            "外部链接拦截器同源放行"
        );
    }
}

// ---- 关闭决策单测（最终修复波 I-1）----
// should_hide_on_close 是纯逻辑（closeToTray 缺省 true + 托盘可用性），
// 可在无窗口环境验证三态契约：隐藏 / 托盘失败降级退出 / 关闭到托盘关闭退出。
#[cfg(test)]
mod close_behavior_tests {
    use super::*;

    fn config(close_to_tray: bool) -> LauncherConfig {
        LauncherConfig {
            version: 1,
            server: launcher::ServerConfig {
                command: vec!["dsh".into()],
                cwd: "/".into(),
                env: Default::default(),
                port: 3080,
                url: "http://127.0.0.1:3080".into(),
            },
            options: launcher::Options {
                auto_start: true,
                close_to_tray,
            },
        }
    }

    #[test]
    fn hides_when_close_to_tray_enabled_and_tray_ok() {
        // closeToTray=true + 托盘可用 → 隐藏（服务继续，托盘可恢复）
        assert!(should_hide_on_close(Some(&config(true)), true));
    }

    #[test]
    fn exits_when_tray_unavailable() {
        // 托盘创建失败降级：closeToTray=true 也不隐藏（无托盘可恢复，
        // 应用看似死了服务还在跑）→ 停服放行关闭
        assert!(!should_hide_on_close(Some(&config(true)), false));
    }

    #[test]
    fn exits_when_close_to_tray_disabled() {
        // closeToTray=false → 无论托盘是否可用都直接退出
        assert!(!should_hide_on_close(Some(&config(false)), true));
        assert!(!should_hide_on_close(Some(&config(false)), false));
    }

    #[test]
    fn defaults_to_hide_when_config_missing() {
        // config 缺失（launcher.json 解析失败降级 None）：缺省 closeToTray=true
        // 契约——托盘可用时仍隐藏
        assert!(should_hide_on_close(None, true));
        assert!(!should_hide_on_close(None, false));
    }
}

// ---- 窗口状态落盘判定单测（Task 2）----
// should_persist_window_state 是纯逻辑（maximized 变化或节流到期），
// 可在无窗口环境验证四态契约：最大化变化立即写 / 节流到期写 / 未变且未到期跳过 / 首次写。
#[cfg(test)]
mod persist_tests {
    use super::*;

    #[test]
    fn persist_when_maximized_changed() {
        let prev = Some(window_state::WindowState {
            maximized: false,
            x: 0,
            y: 0,
            width: 800,
            height: 600,
        });
        let now = std::time::Instant::now();
        // 距上次落盘仅 1ms（未到节流间隔）但 maximized 变化 → 立即写
        assert!(should_persist_window_state(
            prev.as_ref(),
            true,
            Some(now - std::time::Duration::from_millis(1)),
            now,
            std::time::Duration::from_millis(500),
        ));
    }

    #[test]
    fn persist_when_throttle_elapsed() {
        let prev = Some(window_state::WindowState {
            maximized: false,
            x: 0,
            y: 0,
            width: 800,
            height: 600,
        });
        let now = std::time::Instant::now();
        assert!(should_persist_window_state(
            prev.as_ref(),
            false,
            Some(now - std::time::Duration::from_millis(500)),
            now,
            std::time::Duration::from_millis(500),
        ));
    }

    #[test]
    fn skip_when_unchanged_and_recent() {
        let prev = Some(window_state::WindowState {
            maximized: false,
            x: 0,
            y: 0,
            width: 800,
            height: 600,
        });
        let now = std::time::Instant::now();
        assert!(!should_persist_window_state(
            prev.as_ref(),
            false,
            Some(now - std::time::Duration::from_millis(100)),
            now,
            std::time::Duration::from_millis(500),
        ));
    }

    #[test]
    fn persist_when_no_history() {
        let now = std::time::Instant::now();
        // 首次（无快照/无落盘记录）→ 写
        assert!(should_persist_window_state(None, false, None, now, std::time::Duration::from_millis(500)));
    }
}

// ---- 封面壁纸单测（Task 4）----
// jpeg_data_url 与 splash_wallpaper_path_in 是纯函数，可在无窗口环境验证。
#[cfg(test)]
mod splash_tests {
    use super::*;

    #[test]
    fn jpeg_data_url_prefix_and_base64() {
        assert_eq!(jpeg_data_url(b""), "data:image/jpeg;base64,");
        // "hi" 的 base64 = aGk=
        assert_eq!(jpeg_data_url(b"hi"), "data:image/jpeg;base64,aGk=");
    }

    #[test]
    fn splash_wallpaper_path_joins_plugin_dir() {
        let p = std::path::Path::new("C:/x/plugins/dsh-desktop");
        assert_eq!(splash_wallpaper_path_in(p), std::path::PathBuf::from("C:/x/plugins/dsh-desktop/splash-wallpaper.jpg"));
    }
}

// ---- 恢复目标校验单测（2026-08-28 拖动竞态修复）----
// restore_goal_matches 是纯逻辑：实际窗口状态与恢复目标的一致性判定，
// 决定恢复循环是否继续重试。核心契约：maximize 目标必须同时满足
// is_maximized 与"outer 尺寸接近某工作区"——move loop 残留的
// "状态已最大化但矩形仍是封面小窗"不得误判成功。
#[cfg(test)]
mod restore_goal_tests {
    use super::*;

    fn st(maximized: bool, x: i32, y: i32, w: u32, h: u32) -> window_state::WindowState {
        window_state::WindowState {
            maximized,
            x,
            y,
            width: w,
            height: h,
        }
    }

    fn work(w: u32, h: u32) -> tauri::PhysicalRect<i32, u32> {
        tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(0, 0),
            size: tauri::PhysicalSize::new(w, h),
        }
    }

    #[test]
    fn maximize_matches_when_maximized_and_sized_like_work_area() {
        let goal = RestoreGoal::Maximize {
            work_areas: vec![work(1920, 1040)],
        };
        // Windows 无边框窗口最大化 outer 略超工作区（实测 -8 偏移 +16 尺寸）：
        // 容差内匹配
        assert!(restore_goal_matches(
            &st(true, -8, -8, 1936, 1056),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
    }

    #[test]
    fn maximize_rejects_cover_sized_rect() {
        // move loop 残留："状态已最大化但矩形还是封面小窗"——不得误判成功
        let goal = RestoreGoal::Maximize {
            work_areas: vec![work(1920, 1040)],
        };
        assert!(!restore_goal_matches(
            &st(true, 0, 0, 640, 400),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        // 未最大化同样不匹配
        assert!(!restore_goal_matches(
            &st(false, 0, 0, 640, 400),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
    }

    #[test]
    fn place_matches_with_tolerance() {
        let goal = RestoreGoal::Place {
            x: 100,
            y: 50,
            width: 1280,
            height: 800,
        };
        assert!(restore_goal_matches(
            &st(false, 100, 50, 1280, 800),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        // DPI 舍入容差内仍匹配
        assert!(restore_goal_matches(
            &st(false, 101, 49, 1279, 801),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        // 被拖动到别处（bug 场景）→ 不匹配，继续重试
        assert!(!restore_goal_matches(
            &st(false, 300, 200, 1280, 800),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        // 误最大化 → 不匹配
        assert!(!restore_goal_matches(
            &st(true, 100, 50, 1280, 800),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
    }

    #[test]
    fn default_matches_size_but_not_maximized() {
        let goal = RestoreGoal::Default {
            width: 1280,
            height: 800,
        };
        assert!(restore_goal_matches(
            &st(false, 0, 0, 1280, 800),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        assert!(!restore_goal_matches(
            &st(true, 0, 0, 1280, 800),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
        assert!(!restore_goal_matches(
            &st(false, 0, 0, 640, 400),
            &goal,
            RESTORE_TOL_PX,
            RESTORE_MAXIMIZE_TOL_PX
        ));
    }
}

// ---- 窗口配置 dragDropEnabled 回归单测（官方工作区/会话拖拽排序修复）----
// 官方 Web UI 的工作区/会话拖拽排序用原生 HTML5 DnD（draggable/dragstart）。
// Tauri 2 的拖放 handler 缺省开启：WebView2 下 wry 把 webview 注册为 OLE drop
// target 以接收 tauri://drag-drop 文件拖放事件，会吞掉页面内的
// dragstart/dragover/drop——官方排序在客户端"拖拽不了"（浏览器正常）。
// 壳自身无任何文件拖放功能（无 on_drag_drop_event/WebviewEvent::DragDrop 使用）。
// 两条路径都必须关闭：
//  ① tauri.conf.json 的 dragDropEnabled 只作用于「从配置创建」的 main webview
//     （WebviewAttributes::from(config) 才读该字段）；
//  ② 内容 webview 是 WebviewBuilder::new 手建、不走配置，drag_drop_handler_enabled
//     缺省 true——必须显式 .disable_drag_drop_handler()（tauri-runtime 源码：
//     WebviewAttributes::new 缺省 true；官方 API 文档：Disabling is required to
//     use HTML5 drag and drop APIs on the frontend on Windows）。
// 平台配置文件对数组整体替换（README 维护约束），三份配置的 windows[0] 都必须
// 显式 false，任一缺失/被改回 true 即失败。
#[cfg(test)]
mod config_drag_drop_tests {
    #[test]
    fn all_platform_configs_disable_tauri_drag_drop() {
        let base = concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json");
        for path in [
            base,
            concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.windows.conf.json"),
            concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.macos.conf.json"),
        ] {
            let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"));
            let json: serde_json::Value =
                serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"));
            let enabled = json
                .get("app")
                .and_then(|a| a.get("windows"))
                .and_then(|w| w.get(0))
                .and_then(|w| w.get("dragDropEnabled"))
                .and_then(|v| v.as_bool())
                .unwrap_or_else(|| panic!("{path}: app.windows[0].dragDropEnabled 缺失"));
            assert!(!enabled, "{path}: dragDropEnabled 必须为 false（官方拖拽排序依赖原生 HTML5 DnD）");
        }
    }

    #[test]
    fn content_webview_builder_disables_drag_drop_handler() {
        // 内容 webview 由 WebviewBuilder::new 手建、不读窗口配置（dragDropEnabled
        // 仅对从配置创建的 webview 生效）；缺失此调用时 Windows 下 OLE drop target
        // 仍注册，官方 HTML5 DnD 拖拽排序继续失效。源码级断言兜底防误删。
        // 断言 builder 链上的具体调用形态（紧随 BRIDGE_SCRIPT 注入之前），避免
        // 与本测试自身的报错文案自匹配。
        let src = include_str!("lib.rs");
        assert!(
            src.contains(".disable_drag_drop_handler()\n            .initialization_script(BRIDGE_SCRIPT)"),
            "内容 webview 必须显式 .disable_drag_drop_handler()（配置 dragDropEnabled 对手建 webview 无效）"
        );
    }
}
