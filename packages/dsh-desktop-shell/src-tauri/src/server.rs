use crate::launcher::ServerConfig;
use std::io::BufRead;
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub fn port_open(port: u16, timeout: Duration) -> bool {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    TcpStream::connect_timeout(&addr, timeout).is_ok()
}

/// A3 端口轮询退避：快窗口（fast_until）内每 150ms 探测（服务冷启动早期），
/// 之后回落到 slow 间隔。总超时语义不变。
fn next_poll_interval(elapsed: Duration, fast_until: Duration, slow: Duration) -> Duration {
    if elapsed < fast_until {
        Duration::from_millis(150)
    } else {
        slow
    }
}

pub fn wait_for_port(port: u16, timeout: Duration, interval: Duration) -> bool {
    let start = Instant::now();
    let fast_until = Duration::from_secs(2);
    while start.elapsed() < timeout {
        if port_open(port, Duration::from_millis(200)) {
            return true;
        }
        let elapsed = start.elapsed();
        let step = next_poll_interval(elapsed, fast_until, interval);
        std::thread::sleep(step.min(timeout.saturating_sub(elapsed)));
    }
    false
}

pub struct SpawnCommand {
    pub program: String,
    pub args: Vec<String>,
}

pub fn build_spawn_command(command: &[String]) -> SpawnCommand {
    let (program, args): (String, Vec<String>) = if cfg!(windows)
        && command[0].to_lowercase().ends_with(".cmd")
        || cfg!(windows) && command[0].to_lowercase().ends_with(".bat")
    {
        ("cmd".into(), {
            let mut v = vec!["/C".to_string()];
            v.extend(command.iter().cloned());
            v
        })
    } else {
        (command[0].clone(), command[1..].to_vec())
    };
    SpawnCommand { program, args }
}

/// 壳拉起的服务进程：child 句柄 + stdout 解析出的认证 URL。
///
/// dsh 0.1.2 起 dsh web 强制浏览器 token 认证（无 token 且无有效 cookie 的
/// 访问返回 401），启动时在 stdout 打印 `dsh web: <url>?token=...`。壳不再
/// 丢弃 stdout：后台读线程持续读取并解析该 URL，供导航使用（端口就绪后
/// launch_url 可能尚未出现，调用方需短等待；旧版 dsh 不打印 → 恒为 None）。
pub struct SpawnedServer {
    pub child: Child,
    pub launch_url: Arc<Mutex<Option<String>>>,
}

/// 从 dsh web 的 stdout 行提取认证 URL。行格式（dsh-web-app startup）：
/// `dsh web: http://127.0.0.1:<port>/?token=<t>`，可能带 ` (LAN: <url>)` 后缀；
/// `dsh web: opening the default browser; ...` 等无 URL 行返回 None。
pub fn parse_launch_url(line: &str) -> Option<String> {
    let rest = line.trim().strip_prefix("dsh web: ")?;
    let url = rest.split_whitespace().next()?;
    if url.starts_with("http://") || url.starts_with("https://") {
        Some(url.to_string())
    } else {
        None
    }
}

pub fn spawn_server(cfg: &ServerConfig) -> Result<SpawnedServer, String> {
    let sc = build_spawn_command(&cfg.command);
    let mut cmd = Command::new(&sc.program);
    cmd.args(&sc.args)
        .current_dir(&cfg.cwd)
        .envs(&cfg.env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // 独立进程组，便于整树终止
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("拉起服务失败: {e}"))?;
    // stdout 读线程：持续读取防止管道缓冲阻塞服务；解析到首个认证 URL 即
    // 写入共享状态（后续行忽略）。服务退出 → read_line 返回 0 → 线程结束。
    let launch_url = Arc::new(Mutex::new(None));
    if let Some(stdout) = child.stdout.take() {
        let launch_url = launch_url.clone();
        std::thread::spawn(move || {
            let reader = std::io::BufReader::new(stdout);
            for line in reader.lines() {
                let Ok(line) = line else { break };
                if let Some(url) = parse_launch_url(&line) {
                    let mut guard = launch_url.lock().unwrap();
                    if guard.is_none() {
                        *guard = Some(url);
                    }
                }
            }
        });
    }
    Ok(SpawnedServer { child, launch_url })
}

/// 命令中显式指定的端口（`--port <p>` 或 `--port=<p>`）；缺失/非法 → None。
/// 非法值（非数字/0）由 dsh startup 自行报错（"--port must be a number"），
/// 壳按"无显式端口"处理（注入动态端口，让服务能正常拉起）。
pub fn explicit_port(command: &[String]) -> Option<u16> {
    let mut iter = command.iter();
    while let Some(arg) = iter.next() {
        if arg == "--port" {
            let value = iter.next()?;
            let p = value.parse::<u16>().ok()?;
            return (p > 0).then_some(p);
        }
        if let Some(rest) = arg.strip_prefix("--port=") {
            let p = rest.parse::<u16>().ok()?;
            return (p > 0).then_some(p);
        }
    }
    None
}

/// 将 `--port <p>` 注入命令参数（动态端口拉起）：命令已显式指定**有效**端口
/// （>0）时原样返回（尊重用户指定，不注入）；`--port 0` / `--port=0`（OS 分配）
/// 与非法值会被**替换**为具体端口（壳必须探测真实监听端口，OS 随机端口无法
/// 等待——2026-08-31 实测：launcher.json 的 command 带 `--port 0` 时壳等
/// pick_free_port 的端口 60s 超时）；无 --port 时插入。存在 `--` 分隔符时
/// 插入其前（分隔符后的 token 属 app 位置参数，web flag family 解析不到）——
/// 与 launcher-writer buildCommand 的 --no-open 注入规则一致。
pub fn inject_port_arg(command: &[String], port: u16) -> Vec<String> {
    // `--port <v>` 空格形式
    if let Some(at) = command.iter().position(|a| a == "--port") {
        let valid = command
            .get(at + 1)
            .and_then(|v| v.parse::<u16>().ok())
            .map_or(false, |p| p > 0);
        if valid {
            return command.to_vec();
        }
        let mut args = command.to_vec();
        // 有值（0/非法，且非 `--` 分隔符）→ 原地替换；缺值/值为 `--` → 插入
        match args.get(at + 1) {
            Some(value) if value != "--" => {
                args[at + 1] = port.to_string();
            }
            _ => {
                args.insert(at + 1, port.to_string());
            }
        }
        return args;
    }
    // `--port=<v>` 等号形式
    if let Some(at) = command.iter().position(|a| a.starts_with("--port=")) {
        let valid = command[at]
            .strip_prefix("--port=")
            .and_then(|v| v.parse::<u16>().ok())
            .map_or(false, |p| p > 0);
        if valid {
            return command.to_vec();
        }
        let mut args = command.to_vec();
        args[at] = format!("--port={port}");
        return args;
    }
    let mut args = command.to_vec();
    let at = args.iter().position(|a| a == "--").unwrap_or(args.len());
    args.insert(at, "--port".into());
    args.insert(at + 1, port.to_string());
    args
}

/// 选择壳拉起服务的监听端口（2026-08-29 动态端口）：优先官方默认 3080（与
/// Web 版一致、地址稳定）；3080 被占（端口占用导致无法启动）时由 OS 分配一个
/// 空闲端口（bind 127.0.0.1:0 后立即释放，交给服务去 bind）。极小竞态窗口内
/// 端口被抢时，服务 bind 失败会走"启动后立即退出"错误路径兜底。
pub fn pick_free_port() -> u16 {
    if !port_open(3080, Duration::from_millis(200)) {
        return 3080;
    }
    match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(listener) => listener.local_addr().map(|a| a.port()).unwrap_or(3080),
        Err(_) => 3080,
    }
}

pub fn kill_process_tree(child: &mut Child) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command as Cmd;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let pid = child.id();
        let status = Cmd::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("taskkill 失败".into());
        }
        Ok(())
    }
    #[cfg(unix)]
    {
        let pid = child.id();
        // 进程组取负 pid；kill 失败但进程可能已退出，容忍 ESRCH
        let r = unsafe { libc::kill(-(pid as i32), libc::SIGTERM) };
        if r != 0 {
            let err = std::io::Error::last_os_error();
            if err.raw_os_error() != Some(libc::ESRCH) {
                return Err(format!("kill 失败: {err}"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::time::Duration;

    #[test]
    fn parse_launch_url_extracts_authenticated_url() {
        // 标准格式：`dsh web: http://127.0.0.1:<port>/?token=<t>`
        let line =
            "dsh web: http://127.0.0.1:64092/?token=HFnHuQ_SRyIhDtSrlWCWWhyF349-b6kY4EIFQt7WD8E";
        assert_eq!(
            parse_launch_url(line),
            Some(
                "http://127.0.0.1:64092/?token=HFnHuQ_SRyIhDtSrlWCWWhyF349-b6kY4EIFQt7WD8E"
                    .to_string()
            )
        );
    }

    #[test]
    fn parse_launch_url_takes_first_url_when_lan_suffix() {
        // LAN 后缀：` (LAN: http://...)` 在空格之后，只取第一个 URL
        let line =
            "dsh web: http://127.0.0.1:3080/?token=a (LAN: http://192.168.1.5:3080/?token=a)";
        assert_eq!(
            parse_launch_url(line),
            Some("http://127.0.0.1:3080/?token=a".to_string())
        );
    }

    #[test]
    fn parse_launch_url_ignores_browser_open_line() {
        // `dsh web: opening the default browser...` 行无 URL → None
        assert_eq!(
            parse_launch_url("dsh web: opening the default browser; pass --no-open to disable"),
            None
        );
    }

    #[test]
    fn parse_launch_url_none_for_unrelated_lines() {
        assert_eq!(parse_launch_url(""), None);
        assert_eq!(parse_launch_url("some other log line"), None);
        assert_eq!(parse_launch_url("dsh web: "), None);
        assert_eq!(parse_launch_url("dsh web: 不是 URL"), None);
    }

    #[test]
    fn parse_launch_url_trims_whitespace_and_crlf() {
        // 管道行可能带 \r（Windows）或前导空白
        assert_eq!(
            parse_launch_url("  dsh web: http://127.0.0.1:3080/?token=b\r\n"),
            Some("http://127.0.0.1:3080/?token=b".to_string())
        );
    }

    #[test]
    fn port_open_true_when_listening() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(port_open(port, Duration::from_millis(200)));
    }

    #[test]
    fn port_open_false_when_closed() {
        // 绑定后立刻释放，拿到一个空闲端口
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        assert!(!port_open(port, Duration::from_millis(200)));
    }

    #[test]
    fn wait_for_port_polls_until_open() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(wait_for_port(port, Duration::from_secs(2), Duration::from_millis(50)));
    }

    #[test]
    fn wait_for_port_times_out() {
        let port = {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        assert!(!wait_for_port(port, Duration::from_millis(300), Duration::from_millis(50)));
    }

    #[test]
    fn next_poll_interval_uses_fast_step_early() {
        // A3：前 2s 快窗口内每 150ms 探测
        assert_eq!(
            next_poll_interval(Duration::ZERO, Duration::from_secs(2), Duration::from_millis(300)),
            Duration::from_millis(150)
        );
        assert_eq!(
            next_poll_interval(Duration::from_millis(1999), Duration::from_secs(2), Duration::from_millis(300)),
            Duration::from_millis(150)
        );
    }

    #[test]
    fn next_poll_interval_slows_after_fast_window() {
        // 快窗口结束后回落到 slow 间隔（调用方传入）
        assert_eq!(
            next_poll_interval(Duration::from_secs(2), Duration::from_secs(2), Duration::from_millis(300)),
            Duration::from_millis(300)
        );
        assert_eq!(
            next_poll_interval(Duration::from_secs(5), Duration::from_secs(2), Duration::from_millis(300)),
            Duration::from_millis(300)
        );
    }

    #[test]
    fn spawn_server_uses_cmd_wrapper_for_cmd_shim() {
        // Windows 下 .cmd 需 cmd /C 包装；这里直接验证产物结构
        #[cfg(windows)]
        {
            let cmd = build_spawn_command(&vec!["foo.cmd".into(), "--profile".into(), "web".into()]);
            assert_eq!(cmd.program, "cmd");
            assert_eq!(cmd.args, vec!["/C", "foo.cmd", "--profile", "web"]);
        }
        #[cfg(not(windows))]
        {
            let cmd = build_spawn_command(&vec!["foo.cmd".into(), "--profile".into(), "web".into()]);
            assert_eq!(cmd.program, "foo.cmd");
        }
    }

    #[test]
    fn explicit_port_none_when_absent() {
        let cmd = vec!["node".into(), "dsh".into(), "--profile".into(), "web".into()];
        assert_eq!(explicit_port(&cmd), None);
    }

    #[test]
    fn explicit_port_parses_space_separated() {
        let cmd = vec!["node".into(), "dsh".into(), "--port".into(), "8080".into()];
        assert_eq!(explicit_port(&cmd), Some(8080));
    }

    #[test]
    fn explicit_port_parses_equals_form() {
        let cmd = vec!["node".into(), "dsh".into(), "--port=8080".into()];
        assert_eq!(explicit_port(&cmd), Some(8080));
    }

    #[test]
    fn explicit_port_none_for_invalid_values() {
        // 非数字 / 0 / 越界 / 缺值一律视为无显式端口（服务端自会报错）
        assert_eq!(
            explicit_port(&vec!["dsh".into(), "--port".into(), "abc".into()]),
            None
        );
        assert_eq!(explicit_port(&vec!["dsh".into(), "--port".into(), "0".into()]), None);
        assert_eq!(
            explicit_port(&vec!["dsh".into(), "--port".into(), "99999".into()]),
            None
        );
        assert_eq!(explicit_port(&vec!["dsh".into(), "--port".into()]), None);
        assert_eq!(explicit_port(&vec!["dsh".into(), "--port=".into()]), None);
    }

    #[test]
    fn inject_port_appends_when_absent() {
        let cmd = vec!["node".into(), "dsh".into(), "--profile".into(), "web".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["node", "dsh", "--profile", "web", "--port", "43987"]
        );
    }

    #[test]
    fn inject_port_inserts_before_double_dash() {
        // `--` 之后的 token 属 app 位置参数，--port 必须插在其前
        let cmd = vec!["dsh".into(), "web".into(), "--".into(), "pos1".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["dsh", "web", "--port", "43987", "--", "pos1"]
        );
    }

    #[test]
    fn inject_port_keeps_explicit_port() {
        // 用户已显式 --port：不注入（尊重指定）
        let cmd = vec!["dsh".into(), "web".into(), "--port".into(), "8080".into()];
        assert_eq!(inject_port_arg(&cmd, 43987), cmd);
        let cmd_eq = vec!["dsh".into(), "web".into(), "--port=8080".into()];
        assert_eq!(inject_port_arg(&cmd_eq, 43987), cmd_eq);
    }

    #[test]
    fn inject_port_replaces_zero_port() {
        // `--port 0`（OS 分配）壳无法探测 → 替换为具体端口（2026-08-31 实测超时 bug）
        let cmd = vec!["node".into(), "dsh".into(), "--port".into(), "0".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["node", "dsh", "--port", "43987"]
        );
    }

    #[test]
    fn inject_port_replaces_zero_port_equals() {
        let cmd = vec!["dsh".into(), "web".into(), "--port=0".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["dsh", "web", "--port=43987"]
        );
    }

    #[test]
    fn inject_port_replaces_invalid_value() {
        // 非法值（非数字）：替换为具体端口
        let cmd = vec!["dsh".into(), "web".into(), "--port".into(), "abc".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["dsh", "web", "--port", "43987"]
        );
    }

    #[test]
    fn inject_port_fills_missing_value_before_double_dash() {
        // `--port -- foo`：缺值且 `--` 后是位置参数 → 值插在 `--` 前
        let cmd = vec!["dsh".into(), "web".into(), "--port".into(), "--".into(), "pos1".into()];
        assert_eq!(
            inject_port_arg(&cmd, 43987),
            vec!["dsh", "web", "--port", "43987", "--", "pos1"]
        );
    }

    #[test]
    fn pick_free_port_prefers_3080_when_free() {
        // 测试环境 3080 空闲才断言（被占时走动态分支，由下一用例覆盖）
        if !port_open(3080, Duration::from_millis(100)) {
            assert_eq!(pick_free_port(), 3080);
        }
    }

    #[test]
    fn pick_free_port_avoids_occupied_3080() {
        // 3080 空闲则由本测试占用；已被环境占用（如宿主 Web 版运行中）则直接利用。
        // 不能无条件 bind 3080——开发/CI 环境 3080 可能已被宿主服务占用（AddrInUse）。
        if !port_open(3080, Duration::from_millis(100)) {
            let _holder = TcpListener::bind("127.0.0.1:3080").unwrap();
        }
        let p = pick_free_port();
        assert_ne!(p, 3080);
        // 返回的端口应是空闲的（可被 bind）
        assert!(TcpListener::bind(("127.0.0.1", p)).is_ok());
    }
}
