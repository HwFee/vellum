//! 将本应用注册为 Markdown 文件的 ProgID 处理器（用户级，免管理员）。
//!
//! Windows「打开方式 → 始终使用此应用」只有指向一个**已注册的 ProgID** 时才能
//! 固化为默认处理器；裸 `Applications\<exe>` 只支持「仅此一次」。本模块在启动时
//! 确保 `Markdown Document` ProgID 指向当前可执行文件，使开发版与安装版都能被
//! 永久关联。全部写入 `HKCU\Software\Classes`，无需管理员权限。
//!
//! 机器级 `HKLM\SOFTWARE\Classes\.md` 的默认值本就指向 `Markdown Document`（由
//! Tauri 安装器声明），但 ProgID 键缺失导致悬空；这里在用户级补回 ProgID，悬空
//! 引用即解析到本应用。

#[cfg(windows)]
use std::env;
#[cfg(windows)]
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyW, RegGetValueW, RegSetValueExW,
    HKEY_CURRENT_USER, REG_NONE, REG_SZ, RRF_RT_REG_SZ,
};

#[cfg(windows)]
const PROG_ID: &str = "Markdown Document";
#[cfg(windows)]
const PROG_ID_DESC: &str = "Markdown document";
#[cfg(windows)]
const EXTENSIONS: &[&str] = &[".md", ".markdown"];

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Existing callers use HKCU paths; Win32 APIs take the hive separately.
#[cfg(windows)]
fn subkey(key: &str) -> Option<Vec<u16>> {
    key.strip_prefix("HKCU\\").map(wide)
}

#[cfg(windows)]
fn reg_write(key: &str, name: Option<&str>, kind: u32, data: &[u16]) {
    let Some(key) = subkey(key) else { return };
    let name = name.map(wide);
    let mut handle = std::ptr::null_mut();
    // Inputs are NUL-terminated UTF-16; the handle is closed on the only successful path.
    unsafe {
        if RegCreateKeyW(HKEY_CURRENT_USER, key.as_ptr(), &mut handle) != 0 {
            return;
        }
        let _ = RegSetValueExW(handle, name.as_ref().map_or(std::ptr::null(), |n| n.as_ptr()),
            0, kind, data.as_ptr().cast(), std::mem::size_of_val(data) as u32);
        RegCloseKey(handle);
    }
}

/// 设置默认 REG_SZ；直接调用 Win32，避免启动关键路径创建 reg.exe 子进程。
#[cfg(windows)]
fn reg_set_default(key: &str, data: &str) {
    reg_write(key, None, REG_SZ, &wide(data));
}

/// 在注册表项下写入一个 REG_NONE 零长值（OpenWithProgids 条目约定为该类型）。
#[cfg(windows)]
fn reg_set_none(key: &str, name: &str) {
    reg_write(key, Some(name), REG_NONE, &[]);
}

/// 读取注册表项的默认值。项或值不存在时返回 `None`。
#[cfg(windows)]
fn reg_query_default(key: &str) -> Option<String> {
    let key = subkey(key)?;
    let mut bytes = 0u32;
    unsafe {
        if RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null(), RRF_RT_REG_SZ,
            std::ptr::null_mut(), std::ptr::null_mut(), &mut bytes) != 0 || bytes > 131072 {
            return None;
        }
        let mut value = vec![0u16; (bytes as usize).div_ceil(2)];
        if RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null(), RRF_RT_REG_SZ,
            std::ptr::null_mut(), value.as_mut_ptr().cast(), &mut bytes) != 0 {
            return None;
        }
        value.truncate(bytes as usize / 2);
        while value.last() == Some(&0) { value.pop(); }
        String::from_utf16(&value).ok()
    }
}

/// 注册 `Markdown Document` ProgID 指向当前可执行文件，并把该 ProgID 登记到
/// `.md` / `.markdown` 的 OpenWithProgids。幂等：已指向当前 exe 时跳过。
#[cfg(windows)]
pub fn register_markdown_association() {
    let exe = match env::current_exe() {
        Ok(p) => p,
        Err(_) => return,
    };
    let exe_str = exe.to_string_lossy().to_string();
    let command = format!("\"{}\" \"%1\"", exe_str);

    let progid_key = format!("HKCU\\Software\\Classes\\{}", PROG_ID);
    let command_key = format!("{}\\shell\\open\\command", progid_key);

    // 已指向当前 exe 则跳过，避免每次启动都写注册表。
    if reg_query_default(&command_key).as_deref() == Some(command.as_str()) {
        return;
    }

    // ProgID 友好名
    reg_set_default(&progid_key, PROG_ID_DESC);
    // 图标：取 exe 内置图标
    reg_set_default(
        &format!("{}\\DefaultIcon", progid_key),
        &format!("\"{}\",0", exe_str),
    );
    // 打开命令
    reg_set_default(&command_key, &command);

    // 登记到各扩展名的 OpenWithProgids，使其出现在「打开方式」列表
    for ext in EXTENSIONS {
        reg_set_none(
            &format!("HKCU\\Software\\Classes\\{}\\OpenWithProgids", ext),
            PROG_ID,
        );
    }
}

/// 非 Windows：文件关联由打包产物声明（deb 的 .desktop 走 `bundle.fileAssociations`
/// 的 `mimeType`），运行时没有注册表可写——空操作。
#[cfg(not(windows))]
pub fn register_markdown_association() {}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn registry_strings_preserve_unicode_and_terminate_once() {
        let text = "\"C:\\阅读𠀀\\Vellum.exe\" \"%1\"";
        let encoded = wide(text);
        assert_eq!(encoded.last(), Some(&0));
        assert_eq!(String::from_utf16(&encoded[..encoded.len() - 1]).unwrap(), text);
        assert_eq!(subkey("HKCU\\Software\\素笺"), Some(wide("Software\\素笺")));
        assert!(subkey("HKLM\\Software\\素笺").is_none());
    }

    #[test]
    fn missing_registry_value_is_a_nonfatal_miss() {
        let key = format!("HKCU\\Software\\VellumTestMissing-{}", std::process::id());
        assert_eq!(reg_query_default(&key), None);
    }
}
