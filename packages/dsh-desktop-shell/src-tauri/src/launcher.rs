use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

// Clone/Serialize：run_startup 需 clone 配置快照（启动线程持锁期外使用），
// 并序列化写入 shell.log（Task 4 简报使用，原 derive 遗漏）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherConfig {
    pub version: u32,
    pub server: ServerConfig,
    #[serde(default)]
    pub options: Options,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub command: Vec<String>,
    pub cwd: String,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub port: u16,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    #[serde(default = "default_true")]
    pub auto_start: bool,
    // 关闭到托盘（2026-08-19）：true = 关闭请求隐藏窗口（服务继续）；
    // false = 停止壳拉起的服务后直接退出。缺省 true（与插件默认一致）。
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
}

// 注意：不能用 #[derive(Default)]——其默认值为 auto_start=false，
// 与契约（auto_start 默认 true）相悖。见 task-2-report.md。
impl Default for Options {
    fn default() -> Self {
        Options {
            auto_start: true,
            close_to_tray: true,
        }
    }
}

fn default_true() -> bool { true }

#[derive(Debug)]
pub enum LauncherError {
    Io(io::Error),
    Parse(String),
    Invalid(String),
}

impl std::fmt::Display for LauncherError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LauncherError::Io(e) => write!(f, "读取失败: {e}"),
            LauncherError::Parse(e) => write!(f, "JSON 解析失败: {e}"),
            LauncherError::Invalid(e) => write!(f, "配置无效: {e}"),
        }
    }
}

pub fn load_launcher(path: &Path) -> Result<LauncherConfig, LauncherError> {
    let text = fs::read_to_string(path).map_err(LauncherError::Io)?;
    let cfg: LauncherConfig =
        serde_json::from_str(&text).map_err(|e| LauncherError::Parse(e.to_string()))?;
    if cfg.server.command.is_empty() {
        return Err(LauncherError::Invalid("server.command 不能为空".into()));
    }
    if cfg.server.port == 0 {
        return Err(LauncherError::Invalid("server.port 不能为 0".into()));
    }
    Ok(cfg)
}

pub fn default_launcher_path() -> PathBuf {
    let home = std::env::var("DSH_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            std::env::var("USERPROFILE")
                .or_else(|_| std::env::var("HOME"))
                .map(|h| PathBuf::from(h).join(".dsh"))
                .unwrap_or_else(|_| PathBuf::from(".dsh"))
        });
    home.join("plugins/dsh-desktop/launcher.json")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::Write;

    fn write_temp(json: &str) -> tempfile::NamedTempFile {
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(json.as_bytes()).unwrap();
        f
    }

    #[test]
    fn parses_full_document() {
        let f = write_temp(r#"{
            "version": 1,
            "server": {
              "command": ["C:\\dsh\\dsh", "--profile", "web"],
              "cwd": "C:\\projects",
              "env": { "DSH_HOME": "C:/Users/tester\\.dsh" },
              "port": 3080,
              "url": "http://127.0.0.1:3080"
            },
            "options": { "autoStart": false, "closeToTray": false }
        }"#);
        let cfg = load_launcher(f.path()).unwrap();
        assert_eq!(cfg.version, 1);
        assert_eq!(cfg.server.command, vec!["C:\\dsh\\dsh", "--profile", "web"]);
        assert_eq!(cfg.server.port, 3080);
        let mut env = HashMap::new();
        env.insert("DSH_HOME".into(), "C:/Users/tester\\.dsh".into());
        assert_eq!(cfg.server.env, env);
        assert!(!cfg.options.auto_start);
        assert!(!cfg.options.close_to_tray);
    }

    #[test]
    fn defaults_when_options_absent() {
        let f = write_temp(r#"{
            "version": 1,
            "server": {
              "command": ["dsh", "--profile", "web"],
              "cwd": "/home/me",
              "env": {},
              "port": 3080,
              "url": "http://127.0.0.1:3080"
            }
        }"#);
        let cfg = load_launcher(f.path()).unwrap();
        assert!(cfg.options.auto_start);
        assert!(cfg.options.close_to_tray);
    }

    #[test]
    fn close_to_tray_defaults_true_when_options_partial() {
        // options 存在但 closeToTray 缺失：serde 字段级缺省 default_true
        let f = write_temp(r#"{
            "version": 1,
            "server": { "command": ["dsh"], "cwd": "/", "env": {}, "port": 3080, "url": "http://x" },
            "options": { "autoStart": false }
        }"#);
        let cfg = load_launcher(f.path()).unwrap();
        assert!(!cfg.options.auto_start);
        assert!(cfg.options.close_to_tray);
    }

    #[test]
    fn rejects_empty_command() {
        let f = write_temp(r#"{
            "version": 1,
            "server": { "command": [], "cwd": "/", "env": {}, "port": 1, "url": "http://x" }
        }"#);
        assert!(matches!(load_launcher(f.path()), Err(LauncherError::Invalid(_))));
    }

    #[test]
    fn rejects_bad_json() {
        let f = write_temp(r#"{ not json"#);
        assert!(matches!(load_launcher(f.path()), Err(LauncherError::Parse(_))));
    }

    #[test]
    fn missing_file_is_io_error() {
        let r = load_launcher(Path::new("Z:/definitely/not/here.json"));
        assert!(matches!(r, Err(LauncherError::Io(_))));
    }
}
