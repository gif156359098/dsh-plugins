//! 壳健康埋点（0.1.1，2026-09-17）
//!
//! 背景：2026-09-17 现场实测到 WebView2 browser 进程 UI 线程自我维持忙循环
//! （单线程 100% Running 持续 35 分钟，累计 CPU 2097s），表现为页面整体冻结
//! （相隔 7 秒两张窗口截图逐点比对 0% 变化）、输入瘫痪，且宿主主线程会被同步
//! WebView2 调用冻死（IsHungAppWindow=true 而宿主 CPU 冻结在 9.23s 不增长）。
//! 该现象与 WebView2Feedback#5672 描述的「自我维持 0x401/kMsgHaveWork 消息循环」
//! 高度一致，但当时拿不到壳内视角的证据：wry 0.55.1 不暴露 browser 进程 PID、
//! 环境变量指定的调试端口被 wry 自身 AdditionalBrowserArguments 覆盖、本机无
//! WinDbg/ETW 分析链，只能靠外部脚本采样间接推断。
//!
//! 本模块只做观测，不干预、不改变任何既有行为（真正的修复待证据齐备后再定）：
//! 1. 调用埋点 traced()：登记主线程正在执行的跨进程 WebView2 调用（名称 + 起始
//!    时刻）。主线程若卡死在某次调用里，看门狗能直接说出「卡在哪一次、已多久」；
//! 2. 健康采样：独立线程每 SAMPLE_INTERVAL 采样主线程响应性 + 全部 WebView2
//!    进程（PID/CPU/内存/线程/句柄），环形缓冲保留最近 HISTORY_LEN 条；
//! 3. 窗口事件 note_window_event()：Resized/Moved 等只进环形缓冲，不写盘；
//! 4. 异常 dump：命中触发条件时把环形缓冲整体落盘（含卡死前的历史，这正是
//!    2026-09-17 最缺的那部分证据），日常零日志输出。
//!
//! 日志文件：DSH 插件日志目录下的 shell-health.log（与 shell.log 同目录），
//! 超过 LOG_ROTATE_BYTES 轮转为 .1。

use std::collections::{HashMap, VecDeque};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// 采样间隔。
const SAMPLE_INTERVAL: Duration = Duration::from_secs(3);
/// 主线程消息泵探测超时（SendMessageTimeout 的 uTimeout）。
const PING_TIMEOUT_MS: u32 = 1000;
/// 环形缓冲保留的采样条数（3s x 20，约 60s 历史）。
const HISTORY_LEN: usize = 20;
/// 环形缓冲保留的窗口事件条数。
const EVENT_LEN: usize = 60;
/// 同类窗口事件去抖窗口（避免 resize 洪水冲掉环形缓冲）。
const EVENT_DEBOUNCE: Duration = Duration::from_millis(200);
/// 慢调用日志阈值（低于此值不写盘）。
const SLOW_CALL: Duration = Duration::from_millis(300);
/// 判定「主线程无响应」所需连续采样次数。
const HUNG_STREAK: u32 = 2;
/// 判定「某进程 CPU 持续高」所需连续采样次数。
const CPU_STREAK: u32 = 4;
/// CPU 高判定阈值（占单核百分比）。
const CPU_HIGH_PCT: f32 = 80.0;
/// 单次调用持续多久算「卡住」（即便消息泵尚能应答）。
const STUCK_CALL: Duration = Duration::from_secs(10);
/// 连续正常多少次后重新武装 dump（避免同一现场反复落盘）。
const REARM_STREAK: u32 = 3;
/// 日志轮转阈值。
const LOG_ROTATE_BYTES: u64 = 2 * 1024 * 1024;

static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static SHELL_PID: OnceLock<u32> = OnceLock::new();
/// 主线程当前正在执行的跨进程调用（名称 + 起始时刻）。
static CURRENT_CALL: Mutex<Option<(&'static str, Instant)>> = Mutex::new(None);
/// 窗口事件环形缓冲（wall clock, 描述）。
static EVENTS: Mutex<VecDeque<(String, String)>> = Mutex::new(VecDeque::new());
/// 同类事件去抖状态。
static LAST_EVENT: Mutex<Option<(&'static str, Instant)>> = Mutex::new(None);
/// 采样回放环形缓冲（时刻, 已格式化行）。
static HISTORY: Mutex<VecDeque<(String, String)>> = Mutex::new(VecDeque::new());
/// 最近一次采样摘要（供 dump 头部使用）。
static LAST_SUMMARY: Mutex<Option<String>> = Mutex::new(None);

fn wall_clock() -> String {
    chrono::Local::now().format("%H:%M:%S%.3f").to_string()
}

fn log_line(line: &str) {
    let Some(path) = LOG_PATH.get() else {
        return;
    };
    rotate_if_needed(path);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(
            f,
            "[{}] {line}",
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f")
        );
    }
}

fn rotate_if_needed(path: &PathBuf) {
    let too_big = std::fs::metadata(path)
        .map(|m| m.len() > LOG_ROTATE_BYTES)
        .unwrap_or(false);
    if too_big {
        let mut rotated = path.clone();
        rotated.set_extension("log.1");
        let _ = std::fs::rename(path, rotated);
    }
}

/// 初始化（由 setup 调用）：日志路径 + 壳进程 PID。
pub fn init(log_path: PathBuf, shell_pid: u32) {
    let _ = LOG_PATH.set(log_path);
    let _ = SHELL_PID.set(shell_pid);
}

fn shell_pid() -> u32 {
    SHELL_PID.get().copied().unwrap_or(0)
}

/// 包装一次跨进程 WebView2 调用：进入时登记，退出时清除；返回值原样透传
/// （保留调用点原有的 let _ = ... 忽略语义）；耗时超 SLOW_CALL 记一行日志。
pub fn traced<T>(name: &'static str, f: impl FnOnce() -> T) -> T {
    let started = Instant::now();
    if let Ok(mut slot) = CURRENT_CALL.lock() {
        *slot = Some((name, started));
    }
    let result = f();
    let elapsed = started.elapsed();
    if let Ok(mut slot) = CURRENT_CALL.lock() {
        if matches!(*slot, Some((n, _)) if n == name) {
            *slot = None;
        }
    }
    if elapsed >= SLOW_CALL {
        log_line(&format!("slow-call {name} = {}ms", elapsed.as_millis()));
    }
    result
}

/// 记录一个窗口事件（仅进环形缓冲，不写盘）。同类事件在 EVENT_DEBOUNCE 内重复
/// 出现时只保留第一条（拖拽期间 resize/move 会高频触发）。
pub fn note_window_event(kind: &'static str, detail: String) {
    let now = Instant::now();
    if let Ok(mut last) = LAST_EVENT.lock() {
        if let Some((k, t)) = *last {
            if k == kind && now.duration_since(t) < EVENT_DEBOUNCE {
                *last = Some((kind, now));
                return;
            }
        }
        *last = Some((kind, now));
    }
    if let Ok(mut q) = EVENTS.lock() {
        if q.len() >= EVENT_LEN {
            q.pop_front();
        }
        q.push_back((wall_clock(), format!("{kind} {detail}")));
    }
}

// ---------------------------------------------------------------- 采样线程

/// 单个 WebView2 进程的采样。
#[allow(dead_code)]
struct ProcSample {
    pid: u32,
    cpu_pct: f32,
    ws_mb: u64,
    threads: u32,
    handles: u32,
    /// 是否最先启动（browser 进程的经验判据：WebView2 各进程中 browser 最早创建）。
    earliest: bool,
}

/// 启动健康看门狗线程。hwnd_raw 是主窗口 HWND 的裸指针值（HWND 非 Send，
/// 故以 isize 跨线程传递）。
#[cfg_attr(not(windows), allow(dead_code))]
pub fn start_watchdog(hwnd_raw: isize) {
    let _ = std::thread::Builder::new()
        .name("dsh-health".into())
        .spawn(move || watchdog_loop(hwnd_raw));
}

fn watchdog_loop(hwnd_raw: isize) {
    log_line(&format!(
        "watchdog 启动 shell={} pid={} webview2={}",
        env!("CARGO_PKG_VERSION"),
        shell_pid(),
        detect_runtime_version()
    ));
    let mut prev_cpu: HashMap<u32, (u64, Instant)> = HashMap::new();
    let mut hung_streak: u32 = 0;
    let mut cpu_streak: u32 = 0;
    let mut ok_streak: u32 = 0;
    let mut armed = true;
    loop {
        std::thread::sleep(SAMPLE_INTERVAL);
        let (ping_ms, hung) = ping_main_thread(hwnd_raw);
        let call = current_call();
        let procs = sample_webview_processes(&mut prev_cpu);

        let call_txt = match call {
            Some((name, secs)) => format!("{name}({secs:.1}s)"),
            None => "-".to_string(),
        };
        let main_txt = match ping_ms {
            Some(ms) => format!("ok({ms}ms)"),
            None => format!("TIMEOUT(>{PING_TIMEOUT_MS}ms)"),
        };
        let mut line = format!("main={main_txt} hung={hung} call={call_txt}");
        for p in &procs {
            line.push_str(&format!(
                " | {}{} {}%/{}MB/th{}/hd{}",
                p.pid,
                if p.earliest { "(earliest)" } else { "" },
                p.cpu_pct.round() as i64,
                p.ws_mb,
                p.threads,
                p.handles
            ));
        }
        if let Ok(mut q) = HISTORY.lock() {
            if q.len() >= HISTORY_LEN {
                q.pop_front();
            }
            q.push_back((wall_clock(), line.clone()));
        }
        if let Ok(mut s) = LAST_SUMMARY.lock() {
            *s = Some(line);
        }

        // ---- 触发判定 ----
        if ping_ms.is_none() || hung {
            hung_streak += 1;
        } else {
            hung_streak = 0;
        }
        let mut trigger: Option<String> = None;
        if hung_streak >= HUNG_STREAK {
            trigger = Some(format!("主线程连续 {hung_streak} 次采样无响应"));
        }
        if trigger.is_none() {
            if let Some((name, secs)) = call {
                if secs >= STUCK_CALL.as_secs_f32() {
                    trigger = Some(format!("调用 {name} 持续 {secs:.0}s 未返回"));
                }
            }
        }
        let hot = procs.iter().find(|p| p.cpu_pct >= CPU_HIGH_PCT).map(|p| p.pid);
        if hot.is_some() {
            cpu_streak += 1;
        } else {
            cpu_streak = 0;
        }
        if trigger.is_none() && cpu_streak >= CPU_STREAK {
            trigger = Some(format!(
                "进程 {} 连续 {cpu_streak} 次采样 CPU 不低于 {CPU_HIGH_PCT}%",
                hot.unwrap_or(0)
            ));
        }

        match trigger {
            Some(reason) => {
                if armed {
                    dump(&reason, &main_txt, &call_txt);
                    armed = false;
                }
                ok_streak = 0;
            }
            None => {
                ok_streak += 1;
                if ok_streak >= REARM_STREAK {
                    armed = true;
                }
            }
        }
    }
}

fn current_call() -> Option<(&'static str, f32)> {
    let slot = CURRENT_CALL.lock().ok()?;
    slot.map(|(name, started)| (name, started.elapsed().as_secs_f32()))
}

fn dump(reason: &str, main_txt: &str, call_txt: &str) {
    log_line("==================== 异常现场 dump ====================");
    log_line(&format!("触发: {reason}"));
    log_line(&format!("主线程: ping={main_txt} 当前调用={call_txt}"));
    log_line(&format!(
        "环境: shell={} pid={} webview2={}",
        env!("CARGO_PKG_VERSION"),
        shell_pid(),
        detect_runtime_version()
    ));
    if let Ok(mut s) = LAST_SUMMARY.lock() {
        if let Some(line) = s.as_ref() {
            log_line(&format!("当前采样: {line}"));
        }
        *s = None;
    }
    log_line("---- 窗口事件（最近若干条）----");
    if let Ok(q) = EVENTS.lock() {
        for (t, e) in q.iter() {
            log_line(&format!("  {t} {e}"));
        }
    }
    log_line("---- 采样回放（最近若干条）----");
    if let Ok(q) = HISTORY.lock() {
        for (t, line) in q.iter() {
            log_line(&format!("  {t} {line}"));
        }
    }
    log_line("==================== dump end ====================");
}

// ---------------------------------------------------------------- Windows 采样

#[cfg(windows)]
fn ping_main_thread(hwnd_raw: isize) -> (Option<u128>, bool) {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        IsHungAppWindow, SendMessageTimeoutW, SMTO_ABORTIFHUNG, SMTO_NORMAL, WM_NULL,
    };
    if hwnd_raw == 0 {
        return (None, false);
    }
    let hwnd = windows::Win32::Foundation::HWND(hwnd_raw as *mut core::ffi::c_void);
    let started = Instant::now();
    let mut result: usize = 0;
    // SAFETY: 只发 WM_NULL（无副作用消息，窗口过程直接返回）；SMTO_ABORTIFHUNG
    // 保证对端已挂起时立即返回而非等满超时；hwnd 取自 tauri 主窗口。
    let lr = unsafe {
        SendMessageTimeoutW(
            hwnd,
            WM_NULL,
            WPARAM(0),
            LPARAM(0),
            SMTO_ABORTIFHUNG | SMTO_NORMAL,
            PING_TIMEOUT_MS,
            Some(&mut result),
        )
    };
    let ms = started.elapsed().as_millis();
    // SAFETY: 只读查询窗口挂起状态。
    let hung = unsafe { IsHungAppWindow(hwnd).as_bool() };
    if lr.0 == 0 {
        (None, hung)
    } else {
        (Some(ms), hung)
    }
}

#[cfg(not(windows))]
fn ping_main_thread(_hwnd_raw: isize) -> (Option<u128>, bool) {
    (Some(0), false)
}

#[cfg(windows)]
fn sample_webview_processes(prev: &mut HashMap<u32, (u64, Instant)>) -> Vec<ProcSample> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        GetProcessHandleCount, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let now = Instant::now();
    // (pid, threads, creation, cpu_ticks, ws_mb, handles)
    let mut scanned: Vec<(u32, u32, u64, u64, u64, u32)> = Vec::new();
    for (pid, threads) in enumerate_child_processes(shell_pid()) {
        // SAFETY: 只请求查询权限，句柄在本次迭代末尾关闭。
        let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
        else {
            continue;
        };
        let mut creation: u64 = 0;
        let mut cpu_ticks: u64 = 0;
        {
            let mut c = windows::Win32::Foundation::FILETIME::default();
            let mut e = windows::Win32::Foundation::FILETIME::default();
            let mut k = windows::Win32::Foundation::FILETIME::default();
            let mut u = windows::Win32::Foundation::FILETIME::default();
            // SAFETY: 四个出参均为本栈上的 FILETIME，handle 有效。
            if unsafe { GetProcessTimes(handle, &mut c, &mut e, &mut k, &mut u) }.is_ok() {
                creation = filetime_to_u64(&c);
                cpu_ticks = filetime_to_u64(&k).saturating_add(filetime_to_u64(&u));
            }
        }
        let mut handles_out: u32 = 0;
        // SAFETY: 出参为栈上 u32。
        let handles = if unsafe { GetProcessHandleCount(handle, &mut handles_out) }.is_ok() {
            handles_out
        } else {
            0
        };
        let ws_mb = process_working_set_mb(handle).unwrap_or(0);
        // SAFETY: handle 由 OpenProcess 成功返回，此处关闭一次。
        let _ = unsafe { CloseHandle(handle) };
        scanned.push((pid, threads, creation, cpu_ticks, ws_mb, handles));
    }
    // WebView2 各进程中 browser 进程最先创建，据此标注（仅作提示，CPU 列才是判据）。
    let earliest = scanned.iter().min_by_key(|s| s.2).map(|s| s.0);
    let mut out = Vec::with_capacity(scanned.len());
    for (pid, threads, _creation, cpu_ticks, ws_mb, handles) in scanned {
        let cpu_pct = match prev.get(&pid) {
            Some((last_ticks, last_at)) => {
                let dt = now.duration_since(*last_at).as_secs_f64();
                let dticks = cpu_ticks.saturating_sub(*last_ticks) as f64;
                if dt > 0.0 {
                    // FILETIME 单位 100ns：占单核百分比 = (dticks / 1e7) / dt * 100。
                    ((dticks / 1e7) / dt * 100.0) as f32
                } else {
                    0.0
                }
            }
            None => 0.0,
        };
        prev.insert(pid, (cpu_ticks, now));
        out.push(ProcSample {
            pid,
            cpu_pct,
            ws_mb,
            threads,
            handles,
            earliest: Some(pid) == earliest,
        });
    }
    out
}

#[cfg(not(windows))]
fn sample_webview_processes(_prev: &mut HashMap<u32, (u64, Instant)>) -> Vec<ProcSample> {
    Vec::new()
}

/// 从 WebView2 进程映像路径提取运行时版本（路径形如 ...\EdgeWebView\Application\<ver>\...）。
#[cfg(windows)]
fn detect_runtime_version() -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    let Some((pid, _)) = enumerate_child_processes(shell_pid()).into_iter().next() else {
        return "unknown".to_string();
    };
    // SAFETY: 只请求查询权限，句柄在函数末尾关闭。
    let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }) else {
        return "unknown".to_string();
    };
    let path = process_image_path(handle);
    // SAFETY: handle 由 OpenProcess 成功返回，此处关闭一次。
    let _ = unsafe { CloseHandle(handle) };
    path.split('\\')
        .collect::<Vec<_>>()
        .windows(2)
        .find(|w| w[0].eq_ignore_ascii_case("Application"))
        .map(|w| w[1].to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

#[cfg(not(windows))]
fn detect_runtime_version() -> String {
    "n/a".to_string()
}

#[cfg(windows)]
fn filetime_to_u64(ft: &windows::Win32::Foundation::FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | ft.dwLowDateTime as u64
}

/// 枚举壳进程树下全部 msedgewebview2.exe，返回 (pid, 线程数)。
///
/// 不能只取壳的直接子进程：只有 browser 进程是壳 spawn 的，gpu-process /
/// utility / renderer 由 browser 进程再 spawn。2026-09-17 实测按 parent==shell
/// 过滤时只找到 1 个进程，而该壳实际有 6 个（browser/gpu/2x utility/2x renderer）。
/// 故先取全量进程快照，再从壳做后代遍历（seen 集合兼作环保护）。
#[cfg(windows)]
fn enumerate_child_processes(root: u32) -> Vec<(u32, u32)> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    // (pid, ppid, 是否 msedgewebview2.exe, 线程数)
    let mut all: Vec<(u32, u32, bool, u32)> = Vec::new();
    // SAFETY: 快照句柄在函数末尾关闭；PROCESSENTRY32W 按 API 要求先填 dwSize。
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return Vec::new();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let name = String::from_utf16_lossy(
                    &entry
                        .szExeFile
                        .iter()
                        .copied()
                        .take_while(|c| *c != 0)
                        .collect::<Vec<u16>>(),
                );
                all.push((
                    entry.th32ProcessID,
                    entry.th32ParentProcessID,
                    name.eq_ignore_ascii_case("msedgewebview2.exe"),
                    entry.cntThreads,
                ));
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    let mut out = Vec::new();
    let mut seen: std::collections::HashSet<u32> = std::collections::HashSet::new();
    seen.insert(root);
    let mut frontier = vec![root];
    while let Some(cur) = frontier.pop() {
        for (pid, ppid, is_webview2, threads) in &all {
            if *ppid == cur && seen.insert(*pid) {
                if *is_webview2 {
                    out.push((*pid, *threads));
                }
                frontier.push(*pid);
            }
        }
    }
    out
}

#[cfg(windows)]
fn process_image_path(handle: windows::Win32::Foundation::HANDLE) -> String {
    use windows::core::PWSTR;
    use windows::Win32::System::Threading::{
        QueryFullProcessImageNameW, PROCESS_NAME_FORMAT,
    };
    let mut buf = vec![0u16; 512];
    let mut len = buf.len() as u32;
    // SAFETY: buf 容量随 len 传入，API 最多写入 len 个 u16。
    let ok = unsafe {
        QueryFullProcessImageNameW(handle, PROCESS_NAME_FORMAT(0), PWSTR(buf.as_mut_ptr()), &mut len)
    }
    .is_ok();
    if ok {
        String::from_utf16_lossy(&buf[..len as usize])
    } else {
        String::new()
    }
}

#[cfg(windows)]
fn process_working_set_mb(handle: windows::Win32::Foundation::HANDLE) -> Option<u64> {
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    // SAFETY: 出参为栈上结构，cb 已按 API 要求填写。
    let ok = unsafe {
        GetProcessMemoryInfo(
            handle,
            &mut counters,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
    }
    .is_ok();
    if ok {
        Some(counters.WorkingSetSize as u64 / (1024 * 1024))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traced_passes_through_and_clears_slot() {
        let v = traced("t", || 42);
        assert_eq!(v, 42);
        assert!(CURRENT_CALL.lock().unwrap().is_none());
    }

    #[test]
    fn window_event_debounces_same_kind() {
        EVENTS.lock().unwrap().clear();
        *LAST_EVENT.lock().unwrap() = None;
        note_window_event("Resized", "1".into());
        note_window_event("Resized", "2".into());
        assert_eq!(EVENTS.lock().unwrap().len(), 1);
        note_window_event("Moved", "3".into());
        assert_eq!(EVENTS.lock().unwrap().len(), 2);
    }

    #[test]
    fn history_ring_keeps_capacity() {
        HISTORY.lock().unwrap().clear();
        for i in 0..(HISTORY_LEN + 5) {
            let mut q = HISTORY.lock().unwrap();
            if q.len() >= HISTORY_LEN {
                q.pop_front();
            }
            q.push_back((String::new(), i.to_string()));
        }
        let q = HISTORY.lock().unwrap();
        assert_eq!(q.len(), HISTORY_LEN);
        assert_eq!(q.front().unwrap().1, "5");
    }

    #[cfg(windows)]
    #[test]
    fn filetime_joins_halves() {
        let ft = windows::Win32::Foundation::FILETIME {
            dwLowDateTime: 0x0000_0001,
            dwHighDateTime: 0x0000_0002,
        };
        assert_eq!(filetime_to_u64(&ft), 0x0000_0002_0000_0001);
    }
}
