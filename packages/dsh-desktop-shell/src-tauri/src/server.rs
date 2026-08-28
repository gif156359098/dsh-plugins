use crate::launcher::ServerConfig;
use std::net::{SocketAddr, TcpStream};
use std::process::{Child, Command, Stdio};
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

pub fn spawn_server(cfg: &ServerConfig) -> Result<Child, String> {
    let sc = build_spawn_command(&cfg.command);
    let mut cmd = Command::new(&sc.program);
    cmd.args(&sc.args)
        .current_dir(&cfg.cwd)
        .envs(&cfg.env)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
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
    cmd.spawn().map_err(|e| format!("拉起服务失败: {e}"))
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

/// 将 `--port <p>` 注入命令参数（动态端口拉起）：命令已显式指定 --port 时
/// 原样返回（尊重用户指定，不注入）；存在 `--` 分隔符时插入其前（分隔符后的
/// token 属 app 位置参数，web flag family 解析不到）——与 launcher-writer
/// buildCommand 的 --no-open 注入规则一致。
pub fn inject_port_arg(command: &[String], port: u16) -> Vec<String> {
    if command.iter().any(|a| a == "--port" || a.starts_with("--port=")) {
        return command.to_vec();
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
