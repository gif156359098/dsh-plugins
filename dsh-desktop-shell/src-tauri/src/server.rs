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
}
