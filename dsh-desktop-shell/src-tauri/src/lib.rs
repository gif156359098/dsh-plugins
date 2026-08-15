mod launcher;
pub mod server;

use launcher::{default_launcher_path, load_launcher, LauncherConfig};
use server::{kill_process_tree, port_open, spawn_server, wait_for_port};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WindowEvent};

pub struct ShellState {
    pub config: Option<LauncherConfig>,
    pub launcher_path: std::path::PathBuf,
    pub started_by_shell: bool,
    // 最近一次推送的启动状态：骨架页加载完成后经 shell_get_state 主动拉取，
    // 消除 setup 期 eval 首推竞态（修复轮 1，Task 4 review concern 2）。
    pub current_state: Option<serde_json::Value>,
    // 启动流程进行中标志：shell_retry 防重入（审查 M3）。
    pub retry_in_flight: bool,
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

// ---- 日志助手（Task 4）----
// 日志目录由 launcher.json 默认路径推导：~/.dsh/plugins/dsh-desktop/logs/shell.log
// （$DSH_HOME 存在时以其替代 ~）。

fn log_path() -> std::path::PathBuf {
    default_launcher_path()
        .parent()
        .map(|p| p.join("logs/shell.log"))
        .unwrap_or_else(|| std::path::PathBuf::from("shell.log"))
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
        let _ = writeln!(f, "[{}] {line}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
    }
}

const TITLEBAR_HEIGHT: f64 = 40.0;

const POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);
const STARTUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);

fn layout_bounds(window_width: f64, window_height: f64) -> (tauri::Rect, tauri::Rect) {
    let titlebar = tauri::Rect {
        position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, 0.0)),
        size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, TITLEBAR_HEIGHT)),
    };
    let content = tauri::Rect {
        position: tauri::Position::Logical(tauri::LogicalPosition::new(0.0, TITLEBAR_HEIGHT)),
        size: tauri::Size::Logical(tauri::LogicalSize::new(window_width, window_height - TITLEBAR_HEIGHT)),
    };
    (titlebar, content)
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
        let _ = wv.eval(&js);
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
            push_state(&app, serde_json::json!({
                "phase": "error",
                "reason": "未找到启动配置，请先在 Web 版设置中创建快捷方式",
                "logPath": log_path().display().to_string(),
            }));
            return;
        };
        let port = cfg.server.port;

        push_state(&app, serde_json::json!({ "phase": "loading", "detail": "探测端口…" }));
        append_log(&format!("launcher: {}", serde_json::to_string(&cfg).unwrap_or_default()));
        if port_open(port, std::time::Duration::from_millis(300)) {
            push_state(&app, serde_json::json!({ "phase": "loading", "detail": "端口就绪，加载页面…" }));
            navigate_content(&app, &cfg.server.url);
            return;
        }
        if !cfg.options.auto_start {
            push_state(&app, serde_json::json!({
                "phase": "error",
                "reason": format!("服务未运行（端口 {port}），且已关闭自动启动"),
                "logPath": log_path().display().to_string(),
            }));
            return;
        }
        // 防御：解析层已保证 command 非空（launcher.rs 校验），此处兜底避免
        // build_spawn_command 对空 command panic（Task 3 审查 M-2 指针）。
        if cfg.server.command.is_empty() {
            push_state(&app, serde_json::json!({
                "phase": "error",
                "reason": "配置无效：server.command 不能为空",
                "logPath": log_path().display().to_string(),
            }));
            return;
        }

        push_state(&app, serde_json::json!({ "phase": "loading", "detail": "启动服务…" }));
        match spawn_server(&cfg.server) {
            Ok(mut child) => {
                // 已由壳拉起：记录到共享状态（Task 6 关闭窗口时按配置停服）。
                state.lock().unwrap().started_by_shell = true;
                push_state(&app, serde_json::json!({ "phase": "loading", "detail": "等待端口就绪…" }));
                let ok = wait_for_port(port, STARTUP_TIMEOUT, POLL_INTERVAL);
                if ok {
                    push_state(&app, serde_json::json!({ "phase": "loading", "detail": "端口就绪，加载页面…" }));
                    navigate_content(&app, &cfg.server.url);
                } else {
                    // 超时：终止服务进程树；成功后解除"由壳拉起"标记，避免 Task 6
                    // 关闭窗口时对已终止进程再 taskkill（审查 M4）。
                    if kill_process_tree(&mut child).is_ok() {
                        state.lock().unwrap().started_by_shell = false;
                    }
                    push_state(&app, serde_json::json!({
                        "phase": "error",
                        "reason": format!("等待端口 {port} 超时（{}s），服务可能启动失败", STARTUP_TIMEOUT.as_secs()),
                        "logPath": log_path().display().to_string(),
                    }));
                }
            }
            Err(e) => {
                append_log(&e);
                push_state(&app, serde_json::json!({
                    "phase": "error",
                    "reason": e,
                    "logPath": log_path().display().to_string(),
                }));
            }
        }
    });
}

fn navigate_content(app: &AppHandle, url: &str) {
    match url.parse() {
        Ok(u) => {
            if let Some(wv) = app.get_webview("content") {
                let _ = wv.navigate(u);
            }
            // 导航后推送 ready，覆盖骨架页残留的 loading 状态（审查 M1）。
            push_state(app, serde_json::json!({ "phase": "ready" }));
        }
        Err(e) => {
            append_log(&format!("navigate: 无效 URL {url}: {e}"));
            push_state(app, serde_json::json!({
                "phase": "error",
                "reason": format!("无效的服务 URL：{url}"),
                "logPath": log_path().display().to_string(),
            }));
        }
    }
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

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            titlebar_action,
            shell_retry,
            shell_get_state
        ])
        .setup(|app| {
            // launcher.json 解析（Task 2）：--launcher 参数优先，缺省用
            // $DSH_HOME（或 ~/.dsh）下的默认路径；解析失败 eprintln! 降级
            // 并记入 shell.log（约束"加载详情与错误均记日志"，审查 I1）。
            let launcher_path = std::env::args()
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
            app.manage(Mutex::new(ShellState {
                config,
                launcher_path,
                started_by_shell: false,
                current_state: None,
                retry_in_flight: false,
            }));

            let window = app.get_window("main").expect("main window missing");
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
            app.get_webview("main")
                .expect("main webview missing")
                .set_bounds(titlebar_bounds)?;

            let content = app
                .get_window("main")
                .expect("main window missing")
                .add_child(
                    tauri::webview::WebviewBuilder::new(
                        "content",
                        tauri::WebviewUrl::App("skeleton.html".into()),
                    ),
                    content_bounds.position,
                    content_bounds.size,
                )?;
            let _ = content;

            // 桥注入：Task 5 在 content webview 创建时经 WebviewBuilder::initialization_script
            // 注入 BRIDGE_SCRIPT（避免 SPIKE ③ 记录的 setup-eval 加载竞态），本任务不注入。

            // resize 同步两个 webview bounds。
            // （注意：标题栏 webview 即 config 默认 webview（label main）；本窗口已无
            //  label "titlebar" 的 webview，get_webview("titlebar") 恒为 None。）
            let app_handle = app.handle().clone();
            let win = app.get_window("main").expect("main window missing");
            win.on_window_event(move |event| {
                if let WindowEvent::Resized(size) = event {
                    // Resized 为物理像素，先按当前缩放换算为逻辑尺寸再布局。
                    let scale = app_handle
                        .get_window("main")
                        .and_then(|w| w.scale_factor().ok())
                        .unwrap_or(1.0);
                    let logical = size.to_logical::<f64>(scale);
                    let (tb, ct) = layout_bounds(logical.width, logical.height);
                    if let (Some(titlebar_wv), Some(content_wv)) = (
                        app_handle.get_webview("main"),
                        app_handle.get_webview("content"),
                    ) {
                        let _ = titlebar_wv.set_bounds(tb);
                        let _ = content_wv.set_bounds(ct);
                    }
                }
            });

            // 启动状态机（后台线程）：探测端口 → 必要时拉起服务 → 就绪后导航内容 webview。
            run_startup(app.handle().clone());
            Ok(())
        })
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // add_child 之后窗口含多 webview（is_webview_window=false），get_webview_window("main")
            // 恒为 None；改经 get_webview("main") 取 Window 句柄激活既有窗口。见修复轮 1（I2）。
            let _ = app.get_webview("main").map(|w| {
                let window = w.window();
                let _ = window.unminimize();
                let _ = window.set_focus();
            });
        }))
        .plugin(tauri_plugin_notification::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
