use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

/// 主窗口默认尺寸（无记忆记录时的就绪尺寸；沿用原 grow_window 的 1280×800 语义，
/// 由 lib.rs 以 Logical 尺寸 set_size）。
pub const DEFAULT_WINDOW_SIZE: (f64, f64) = (1280.0, 800.0);
/// 窗口最小尺寸下限（对应 tauri.conf.json 的 minWidth/minHeight，物理像素）。
pub const MIN_WINDOW_WIDTH: u32 = 480;
pub const MIN_WINDOW_HEIGHT: u32 = 320;

/// 窗口状态快照（持久化到 window-state.json，物理像素 rect）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindowState {
    pub maximized: bool,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// 就绪恢复动作（resolve_placement 的输出；窗口 API 由 lib.rs 执行）。
pub enum PlacementAction {
    /// 恢复最大化。
    Maximize,
    /// 恢复普通态尺寸与位置（已 clamp 到最小下限）。
    Place { x: i32, y: i32, width: u32, height: u32 },
    /// 无记录 / 记忆位置不可见：默认尺寸 + 居中（调用方执行 center()）。
    Default,
}

/// 窗口矩形是否与任一显示器工作区相交（换屏/改分辨率后防窗口跑到屏幕外）。
/// 注：tauri 2.11 的 PhysicalRect 为双泛型（P/S 像素类型），固定为物理像素
/// i32/u32（与 Monitor::work_area() 返回类型一致）。
pub fn rect_visible_on_any(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[tauri::PhysicalRect<i32, u32>],
) -> bool {
    let (x0, y0) = (x as i64, y as i64);
    let (x1, y1) = (x0 + width as i64, y0 + height as i64);
    monitors.iter().any(|m| {
        let mx0 = m.position.x as i64;
        let my0 = m.position.y as i64;
        let mx1 = mx0 + m.size.width as i64;
        let my1 = my0 + m.size.height as i64;
        x0 < mx1 && x1 > mx0 && y0 < my1 && y1 > my0
    })
}

/// 恢复决策：maximized → Maximize；普通态尺寸 clamp 下限后仍可见 → Place；
/// 不可见（无监视器 / 完全越界）→ Default。
pub fn resolve_placement(
    state: &WindowState,
    monitors: &[tauri::PhysicalRect<i32, u32>],
) -> PlacementAction {
    if state.maximized {
        return PlacementAction::Maximize;
    }
    let width = state.width.max(MIN_WINDOW_WIDTH);
    let height = state.height.max(MIN_WINDOW_HEIGHT);
    if rect_visible_on_any(state.x, state.y, width, height, monitors) {
        PlacementAction::Place {
            x: state.x,
            y: state.y,
            width,
            height,
        }
    } else {
        PlacementAction::Default
    }
}

/// 读取状态文件；缺失/损坏 → None（调用方按"无记录"处理，行为同现状）。
pub fn load(path: &Path) -> Option<WindowState> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

/// 原子写（.json.tmp + rename）：崩溃/被杀不留下半截 JSON；掉电极端场景可能整文件
/// 丢失，读取端（load）按无记录兜底，不会损坏其它数据。
pub fn save(path: &Path, state: &WindowState) -> Result<(), String> {
    let parent = path.parent().ok_or("状态文件无父目录")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let json = serde_json::to_string(state).map_err(|e| e.to_string())?;
    f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;

    fn monitor(x: i32, y: i32, w: u32, h: u32) -> tauri::PhysicalRect<i32, u32> {
        tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(x, y),
            size: tauri::PhysicalSize::new(w, h),
        }
    }

    #[test]
    fn rect_visible_inside_monitor() {
        let m = monitor(0, 0, 1920, 1080);
        assert!(rect_visible_on_any(100, 50, 1280, 800, &[m]));
    }

    #[test]
    fn rect_visible_partially_overlapping() {
        let m = monitor(0, 0, 1920, 1080);
        assert!(rect_visible_on_any(-100, 0, 1280, 800, &[m]));
    }

    #[test]
    fn rect_invisible_outside_all_monitors() {
        let m = monitor(0, 0, 1920, 1080);
        assert!(!rect_visible_on_any(5000, 5000, 1280, 800, &[m]));
        // 完全贴右边界（x0 == mx1）不相交
        assert!(!rect_visible_on_any(1920, 0, 1280, 800, &[m]));
    }

    #[test]
    fn rect_invisible_no_monitors() {
        assert!(!rect_visible_on_any(0, 0, 100, 100, &[]));
    }

    #[test]
    fn resolve_maximize_when_state_maximized() {
        let state = WindowState { maximized: true, x: 0, y: 0, width: 800, height: 600 };
        assert!(matches!(resolve_placement(&state, &[]), PlacementAction::Maximize));
    }

    #[test]
    fn resolve_place_when_visible() {
        let state = WindowState { maximized: false, x: 100, y: 50, width: 1280, height: 800 };
        match resolve_placement(&state, &[monitor(0, 0, 1920, 1080)]) {
            PlacementAction::Place { x, y, width, height } => {
                assert_eq!((x, y, width, height), (100, 50, 1280, 800));
            }
            _ => panic!("expected Place"),
        }
    }

    #[test]
    fn resolve_clamps_below_minimum() {
        // 记忆尺寸低于窗口最小限制（480×320）→ clamp 到下限
        let state = WindowState { maximized: false, x: 0, y: 0, width: 100, height: 100 };
        match resolve_placement(&state, &[monitor(0, 0, 1920, 1080)]) {
            PlacementAction::Place { width, height, .. } => {
                assert_eq!(width, 480);
                assert_eq!(height, 320);
            }
            _ => panic!("expected Place"),
        }
    }

    #[test]
    fn resolve_default_when_invisible() {
        let state = WindowState { maximized: false, x: 9999, y: 9999, width: 1280, height: 800 };
        assert!(matches!(
            resolve_placement(&state, &[monitor(0, 0, 1920, 1080)]),
            PlacementAction::Default
        ));
    }

    #[test]
    fn load_save_roundtrip() {
        let f = NamedTempFile::new().unwrap();
        let state = WindowState { maximized: true, x: 1, y: 2, width: 3, height: 4 };
        save(f.path(), &state).unwrap();
        assert_eq!(load(f.path()), Some(state));
    }

    #[test]
    fn load_missing_returns_none() {
        assert_eq!(load(std::path::Path::new("Z:/definitely/not/here.json")), None);
    }

    #[test]
    fn load_corrupt_returns_none() {
        let f = NamedTempFile::new().unwrap();
        std::fs::write(f.path(), "not json").unwrap();
        assert_eq!(load(f.path()), None);
    }
}
