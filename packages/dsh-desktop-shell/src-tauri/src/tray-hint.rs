// 托盘首次隐藏提示标志（tray-hint.json）：
// 安装后第一次"关闭到托盘"时弹系统通知（"仍在后台运行、点击托盘恢复"），
// 之后跨进程不再提示。标志持久化到插件数据目录（与 window-state.json 同目录），
// 卸载清理（cleanupDesktopData）一并删除——重装后重新提示，符合"安装后第一次"语义。
// 此前实现为 ShellState 进程内布尔，每次启动进程后第一次关闭都会重复提示。

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

/// 首次隐藏提示状态（当前仅一个布尔标志；结构体形式便于将来扩展）。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrayHint {
    /// 是否已展示过首次隐藏提示（置位后跨进程不再提示）。
    pub shown: bool,
}

/// 读取提示标志；缺失/损坏 → None（调用方按"未提示过"处理，首次关闭时提示）。
pub fn load(path: &Path) -> Option<TrayHint> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

/// 原子写（.json.tmp + rename）：崩溃/被杀不留下半截 JSON（同 window-state 模式）。
pub fn save(path: &Path, hint: &TrayHint) -> Result<(), String> {
    let parent = path.parent().ok_or("提示标志文件无父目录")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let json = serde_json::to_string(hint).map_err(|e| e.to_string())?;
    f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;

    #[test]
    fn load_missing_returns_none() {
        let f = NamedTempFile::new().unwrap();
        assert_eq!(load(f.path()), None);
    }

    #[test]
    fn load_corrupt_returns_none() {
        let f = NamedTempFile::new().unwrap();
        std::fs::write(f.path(), "not json").unwrap();
        assert_eq!(load(f.path()), None);
    }

    #[test]
    fn save_load_roundtrip() {
        let f = NamedTempFile::new().unwrap();
        save(f.path(), &TrayHint { shown: true }).unwrap();
        assert_eq!(load(f.path()), Some(TrayHint { shown: true }));
    }
}
