// aumid-brand.rs
// Windows toast 品牌 AUMID 注册（2026-09-01）：
// unpackaged 应用（npm 直装形态无安装器、无快捷方式注册）在
// HKCU\Software\Classes\AppUserModelId\<aumid> 写入 DisplayName/IconUri 后，
// toast 即可显示品牌名与品牌图标——否则 notify-rust 回退 PowerShell AUMID，
// 通知中心显示 "Windows PowerShell"+ 系统图标（"通知 UI 丑"的根因）。
// 注册表方案是 unpackaged 应用 toast 品牌的官方支持路径；Win10 1903+ 的
// RegisterAumidWithCom 是 toast 按钮激活（CustomActivator）的可选增强，
// 本桥点击回调走 winrt Activated 事件（notify-rust wait_for_response），
// 无需 CustomActivator。注册与探测均为进程内启动期一次，失败仅记日志、
// 下次启动重试（回退 .lnk 扫描与 PowerShell AUMID，行为同旧版）。
//
// 2026-09-01 实测修正（Win10 22H2 19045.6466，通知平台对 AUMID 的资产缓存
// HandlerAssets 为空 + 写注册表 IconUri 后 handler 不刷新）：注册表 IconUri
// 不会让 toast 左上角显示图标（DisplayName 生效、IconUri 不生效），因此
// toast 本体改用显式 <image placement="appLogoOverride">（见 lib.rs
// show_brand_toast），图标源用 512×512 PNG——多帧 .ico 会被系统选中小帧
// 放大导致模糊（实测对比）。注册表 IconUri 保留（通知中心/设置页资产）。

use std::path::Path;

/// toast 品牌图标文件名（释放到插件数据目录，注册表 IconUri 指向它；.ico 多帧）。
pub const BRAND_ICON_FILE: &str = "brand-icon.ico";

/// toast 显式 appLogoOverride 图标文件名（512×512 PNG，XML image src 指向它）。
pub const BRAND_ICON_PNG_FILE: &str = "brand-icon.png";

/// 嵌入的品牌图标（编译期嵌入，随壳二进制分发——npm 直装形态也可靠）。
pub const BRAND_ICON_BYTES: &[u8] = include_bytes!("../icons/icon.ico");

/// 嵌入的品牌图标 PNG（512×512，appLogoOverride 用）。
pub const BRAND_ICON_PNG_BYTES: &[u8] = include_bytes!("../icons/icon.png");

/// AUMID 注册表键路径（HKCU 下相对路径；纯函数可单测）。
pub fn registry_key_path(aumid: &str) -> String {
    format!(r"Software\Classes\AppUserModelId\{aumid}")
}

/// 释放品牌图标到插件数据目录（幂等：已存在且长度一致则跳过）。
pub fn ensure_brand_icon(dir: &Path) -> Result<(), String> {
    ensure_brand_icon_file(dir, BRAND_ICON_FILE, BRAND_ICON_BYTES)
}

/// 释放品牌图标 PNG 到插件数据目录（幂等，同 ensure_brand_icon 语义）。
pub fn ensure_brand_icon_png(dir: &Path) -> Result<(), String> {
    ensure_brand_icon_file(dir, BRAND_ICON_PNG_FILE, BRAND_ICON_PNG_BYTES)
}

/// 释放图标资源到插件数据目录（幂等：已存在且长度一致则跳过）。
fn ensure_brand_icon_file(dir: &Path, file: &str, bytes: &[u8]) -> Result<(), String> {
    let path = dir.join(file);
    let exists_ok = std::fs::metadata(&path)
        .map(|m| m.len() == bytes.len() as u64)
        .unwrap_or(false);
    if exists_ok {
        return Ok(());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(())
}

/// 进程内注册结果标记（OnceLock：启动期注册一次，失败下次启动重试）。
static REGISTERED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

/// 记录启动期注册结果（lib.rs setup 调用）。
pub fn record_registration(ok: bool) {
    let _ = REGISTERED.set(ok);
}

/// 品牌 AUMID 是否已由本进程注册（notify 的 app_id 判定用）。
pub fn registered_ok() -> bool {
    REGISTERED.get().copied().unwrap_or(false)
}

/// 注册品牌 AUMID（HKCU 注册表：DisplayName + IconUri；键不存在自动创建）。
/// 非 Windows 平台 no-op 返回 Ok（调用方无需平台分支）。
#[cfg(windows)]
pub fn ensure_registered(aumid: &str, display_name: &str, icon_path: &Path) -> Result<(), String> {
    let key = registry_key_path(aumid);
    set_reg_value(&key, "DisplayName", display_name)?;
    set_reg_value(&key, "IconUri", &icon_path.to_string_lossy())?;
    Ok(())
}

#[cfg(not(windows))]
pub fn ensure_registered(
    _aumid: &str,
    _display_name: &str,
    _icon_path: &Path,
) -> Result<(), String> {
    Ok(())
}

/// 写一个 REG_SZ 值（HKCU；键不存在时 RegSetKeyValueW 自动创建）。
#[cfg(windows)]
fn set_reg_value(key_path: &str, name: &str, value: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};

    let key_wide: Vec<u16> = key_path.encode_utf16().chain(std::iter::once(0)).collect();
    let name_wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let value_wide: Vec<u16> = value.encode_utf16().collect();
    // SAFETY: key/name 均为以 NUL 结尾的 UTF-16 缓冲区；value_wide 无 NUL 结尾，
    // 长度以字节显式传入（RegSetKeyValueW 按 cbdata 拷贝，REG_SZ 语义自动补 NUL）。
    unsafe {
        let err = RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(key_wide.as_ptr()),
            PCWSTR(name_wide.as_ptr()),
            REG_SZ.0,
            Some(value_wide.as_ptr() as *const core::ffi::c_void),
            (value_wide.len() * 2) as u32,
        );
        if err.is_ok() {
            Ok(())
        } else {
            Err(format!("RegSetKeyValueW({name}) 失败: {err:?}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_key_path_builds_hkcu_relative() {
        assert_eq!(
            registry_key_path("com.dsh-plugins.dsh-desktop-shell"),
            r"Software\Classes\AppUserModelId\com.dsh-plugins.dsh-desktop-shell"
        );
    }

    #[test]
    fn brand_icon_embedded_non_empty() {
        assert!(!BRAND_ICON_BYTES.is_empty());
        assert!(!BRAND_ICON_PNG_BYTES.is_empty());
        // PNG 魔数（区分 .ico 多帧资源，避免混淆）
        assert_eq!(&BRAND_ICON_PNG_BYTES[..4], &[0x89, b'P', b'N', b'G']);
    }

    #[test]
    fn ensure_brand_icon_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(BRAND_ICON_FILE);
        let png_path = dir.path().join(BRAND_ICON_PNG_FILE);
        ensure_brand_icon(dir.path()).unwrap();
        ensure_brand_icon_png(dir.path()).unwrap();
        assert!(path.exists());
        assert!(png_path.exists());
        // 幂等：再次调用不报错、内容一致
        ensure_brand_icon(dir.path()).unwrap();
        ensure_brand_icon_png(dir.path()).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), BRAND_ICON_BYTES);
        assert_eq!(std::fs::read(&png_path).unwrap(), BRAND_ICON_PNG_BYTES);
    }

    /// 真实注册表闭环验证（手动运行：`cargo test -- --ignored`）：写 HKCU
    /// 测试 AUMID（DisplayName/IconUri）→ 读回断言 → 删除清理。
    /// 默认跳过：避免 CI/其他机器测试污染注册表；本地验证注册逻辑用。
    #[cfg(windows)]
    #[test]
    #[ignore = "写真实 HKCU 注册表；本地验证时手动运行"]
    fn real_registry_write_read_and_cleanup() {
        let aumid = "com.dsh-plugins.test-aumid-brand";
        let key_path = registry_key_path(aumid);
        let dir = tempfile::tempdir().unwrap();
        ensure_brand_icon(dir.path()).unwrap();
        let icon_path = dir.path().join(BRAND_ICON_FILE);
        ensure_registered(aumid, "DSH Test", &icon_path).unwrap();

        use windows::core::PCWSTR;
        use windows::Win32::System::Registry::{
            RegOpenKeyExW, RegQueryValueExW, HKEY_CURRENT_USER, KEY_READ, REG_SZ, HKEY,
        };
        let key_wide: Vec<u16> = key_path.encode_utf16().chain(std::iter::once(0)).collect();
        let mut hkey = HKEY(std::ptr::null_mut());
        unsafe {
            let err = RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(key_wide.as_ptr()),
                None,
                KEY_READ,
                &mut hkey,
            );
            assert!(err.is_ok(), "打开注册表键失败: {err:?}");
            for (name, expected) in [
                ("DisplayName", "DSH Test"),
                ("IconUri", &icon_path.to_string_lossy()),
            ] {
                let name_wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
                let mut buf = [0u8; 1024];
                let mut len = buf.len() as u32;
                let mut ty = REG_SZ;
                let err = RegQueryValueExW(
                    hkey,
                    PCWSTR(name_wide.as_ptr()),
                    None,
                    Some(&mut ty),
                    Some(buf.as_mut_ptr()),
                    Some(&mut len),
                );
                assert!(err.is_ok(), "读取 {name} 失败: {err:?}");
                let value: String = buf[..len as usize]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .take_while(|&u| u != 0)
                    .map(|u| char::from_u32(u32::from(u)).unwrap_or('\u{FFFD}'))
                    .collect();
                assert_eq!(value, expected, "{name} 值不符");
            }
        }
        // 清理：删除测试键（保持环境干净）
        use windows::Win32::System::Registry::RegDeleteTreeW;
        unsafe {
            let err = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(key_wide.as_ptr()));
            assert!(err.is_ok(), "清理测试键失败: {err:?}");
        }
    }
}
