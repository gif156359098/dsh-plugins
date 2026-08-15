mod launcher;
pub mod server;

use launcher::{default_launcher_path, load_launcher, LauncherConfig};
use std::sync::Mutex;
use tauri::{Manager, WindowEvent};

pub struct ShellState {
    pub config: Option<LauncherConfig>,
    pub launcher_path: std::path::PathBuf,
    pub started_by_shell: bool,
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

const TITLEBAR_HEIGHT: f64 = 40.0;

// 桥对象占位：Task 5 补充 notify。
const BRIDGE_SCRIPT: &str = r#"
  window.__dshDesktop = Object.freeze({ version: 1 });
"#;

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

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![titlebar_action])
        .setup(|app| {
            // launcher.json 解析（Task 2）：--launcher 参数优先，缺省用
            // $DSH_HOME（或 ~/.dsh）下的默认路径；解析失败仅 eprintln! 降级，
            // 正式日志由 Task 4 引入。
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
                    None
                }
            };
            app.manage(Mutex::new(ShellState {
                config,
                launcher_path,
                started_by_shell: false,
            }));

            let window = app.get_window("main").expect("main window missing");
            // 布局基准：inner_size（客户端区，不含 Windows 无边框窗口的隐形 resize 边框），
            // 并换算为逻辑尺寸（DPI 缩放），layout_bounds 全程使用逻辑坐标。见 task-1-report 修复轮 1（I1）。
            let scale = window.scale_factor().unwrap_or(1.0);
            let inner = window.inner_size().unwrap_or_default().to_logical::<f64>(scale);
            let (titlebar_bounds, content_bounds) =
                layout_bounds(inner.width, inner.height);

            // 主窗口自带 content webview：初始 bounds 下移，露出标题栏区域。
            // （tauri 2.11：WebviewWindow 无 set_bounds，经 Manager::get_webview 取 Webview 句柄设置）
            app.get_webview("main")
                .expect("main webview missing")
                .set_bounds(content_bounds)?;

            // child webview：标题栏，本地页面。
            // （tauri 2.11：WebviewBuilder 无 build()，须用 Window::add_child(builder, position, size)；
            //   WebviewBuilder / Manager::get_webview / Window::add_child 均需 tauri "unstable" feature，见 SPIKE.md）
            let titlebar = app
                .get_window("main")
                .expect("main window missing")
                .add_child(
                    tauri::webview::WebviewBuilder::new(
                        "titlebar",
                        tauri::WebviewUrl::App("titlebar.html".into()),
                    ),
                    titlebar_bounds.position,
                    titlebar_bounds.size,
                )?;
            let _ = titlebar;

            // content webview 注入桥对象占位。
            // （注意：add_child 之后主窗口不再是 webview_window（is_webview_window 语义），
            //  必须用 get_webview 原始句柄；见 SPIKE.md 记录。
            //  另：setup 时 eval 对加载中的文档是竞态，Task 5 应改用 initialization_script
            //  或页面加载完成后注入，见 SPIKE.md）
            app.get_webview("main")
                .expect("main webview missing")
                .eval(BRIDGE_SCRIPT)?;

            // resize 同步两个 webview bounds。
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
                        app_handle.get_webview("titlebar"),
                        app_handle.get_webview("main"),
                    ) {
                        let _ = titlebar_wv.set_bounds(tb);
                        let _ = content_wv.set_bounds(ct);
                    }
                }
            });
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
