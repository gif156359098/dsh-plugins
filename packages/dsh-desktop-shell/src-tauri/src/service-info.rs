// 服务运行信息快照（service.json，2026-08-29 动态端口配套）：
// 壳每次导航成功（复用已在运行的服务，或壳拉起动态端口实例）后落盘到插件
// 数据目录；宿主 dsh-desktop 插件读取后经 /api/dsh-desktop/service 暴露，
// 设置卡片显示"当前服务地址"。进程被 taskkill 时文件残留，由宿主侧端口
// 探活兜底（running=false）。

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::Path;

/// 服务运行信息快照。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ServiceInfo {
    /// 实际监听端口（复用 = launcher.json 端口；壳拉起 = 动态选定端口）。
    pub port: u16,
    /// 实际访问地址（http://127.0.0.1:<port>）。
    pub url: String,
    /// 服务来源："existing" = 复用已在运行的实例（地址来自 launcher.json）；
    /// "shell" = 壳本次拉起的动态端口实例。
    pub source: String,
    /// 壳拉起实例的进程 id；复用场景无（None）。
    pub pid: Option<u32>,
    /// 落盘时刻（Unix 秒）。
    pub started_at: u64,
}

/// 原子写（.json.tmp + rename）：崩溃/被杀不留下半截 JSON（同 window-state 模式）。
/// 读取端在宿主 dsh-desktop 插件（service-status.ts），壳只写/删。
pub fn save(path: &Path, info: &ServiceInfo) -> Result<(), String> {
    let parent = path.parent().ok_or("服务信息文件无父目录")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let json = serde_json::to_string(info).map_err(|e| e.to_string())?;
    f.write_all(json.as_bytes()).map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// 删除（停服后调用，尽力而为；失败由调用方记日志）。文件不存在视为成功。
pub fn remove(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;

    fn sample() -> ServiceInfo {
        ServiceInfo {
            port: 43987,
            url: "http://127.0.0.1:43987".into(),
            source: "shell".into(),
            pid: Some(12345),
            started_at: 1700000000,
        }
    }

    #[test]
    fn save_writes_valid_json() {
        let f = NamedTempFile::new().unwrap();
        save(f.path(), &sample()).unwrap();
        // 壳侧不读（宿主 TS 侧读取）；验证落盘内容为合法 JSON 且字段齐全
        let text = std::fs::read_to_string(f.path()).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(parsed["port"], 43987);
        assert_eq!(parsed["url"], "http://127.0.0.1:43987");
        assert_eq!(parsed["source"], "shell");
        assert_eq!(parsed["pid"], 12345);
        assert_eq!(parsed["started_at"], 1700000000);
    }

    #[test]
    fn remove_deletes_and_is_idempotent() {
        let f = NamedTempFile::new().unwrap();
        save(f.path(), &sample()).unwrap();
        remove(f.path()).unwrap();
        assert!(!f.path().exists());
        // 再删一次（文件已不存在）同样成功
        remove(f.path()).unwrap();
    }
}
