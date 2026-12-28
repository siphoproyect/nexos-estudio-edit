// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! The Claude app on this computer: whether it is here, a chat opened in it
//! with a request already written, and the connector that lets it drive this
//! editor (`conectores/claude`), handed over for the person to install.
//!
//! Nothing here goes to a network or reads the Claude app's own files. It is
//! asked the ways it offers anybody: its `claude://` links, which fill the
//! message in and leave sending it to the person, and a `.mcpb` given to it,
//! which it shows and asks about before installing.

use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::time::{Duration, Instant};

use crate::dirs::AppDirs;

/// Where somebody without the Claude app gets it.
pub const DOWNLOAD: &str = "https://claude.com/download";

/// The name the connector gives when it opens this program's MCP server; see
/// `conectores/claude/server/motor.js`.
pub const CONNECTOR: &str = "nexos-estudio-edit-claude";

/// A file of the connector: its name in the package, and its bytes.
macro_rules! piece {
    ($name:literal) => {
        (
            $name,
            include_bytes!(concat!("../../../../conectores/claude/", $name)) as &[u8],
        )
    };
}

/// The connector: what `conectores/claude/instalador/armar.sh` packs.
const FILES: [(&str, &[u8]); 9] = [
    piece!("manifest.json"),
    piece!("icon.png"),
    piece!("server/archivos.js"),
    piece!("server/buscar-programa.js"),
    piece!("server/conector.js"),
    piece!("server/fichas.js"),
    piece!("server/index.js"),
    piece!("server/motor.js"),
    piece!("server/textos.json"),
];

/// The connector's file, by the name the person sees in Claude's question.
const PACKAGE: &str = "Nexos-Estudio-Edit-para-Claude.mcpb";

fn folder(dirs: &AppDirs) -> PathBuf {
    dirs.data.join("claude")
}

// ── whether Claude can drive this editor ─────────────────────────────────

/// How the connector the Claude app has stands to the one in this build.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Connected {
    /// It has opened this editor, and is this build's or a newer one.
    Yes,
    /// It has, and this build brings a newer one.
    Outdated,
    /// It never has.
    No,
}

/// Whether the connector has opened this editor from Claude. Told by a mark
/// of this program's own: what the Claude app has installed is its business.
pub fn connected(dirs: &AppDirs) -> Connected {
    match std::fs::read_to_string(folder(dirs).join("connected")) {
        Err(_) => Connected::No,
        Ok(seen) if parts(&seen) < parts(&version()) => Connected::Outdated,
        Ok(_) => Connected::Yes,
    }
}

/// Leaves that mark, with the connector's `version`; the MCP server calls it
/// when [`CONNECTOR`] opens it.
pub fn note_connected(dirs: &AppDirs, version: &str) {
    let folder = folder(dirs);
    let mark = folder.join("connected");
    if std::fs::read_to_string(&mark).is_ok_and(|seen| seen == version) {
        return;
    }
    if let Err(error) =
        std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&mark, version))
    {
        log::debug!("claude: could not note that the connector works: {error}");
    }
}

/// The version of the connector in this build, as its manifest says.
fn version() -> String {
    serde_json::from_slice::<serde_json::Value>(FILES[0].1)
        .ok()
        .and_then(|manifest| Some(manifest.get("version")?.as_str()?.to_owned()))
        .unwrap_or_default()
}

/// A version's numbers, to be compared in order.
fn parts(version: &str) -> Vec<u32> {
    version
        .trim()
        .split('.')
        .map(|part| part.parse().unwrap_or(0))
        .collect()
}

// ── a window opened for it ───────────────────────────────────────────────

/// Keeps this process's standard input and output to itself from now on,
/// out of the hands of what it starts.
///
/// Windows hands a child every handle that can be handed down, whatever the
/// child is given for its own. Whoever started this process reads from it
/// until nobody holds the other end: a window opened from here, which goes
/// on without it, would keep the connector waiting for as long as it is up.
/// Elsewhere they are not handed down in the first place.
pub fn keep_pipes() {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};

        for own in [
            std::io::stdin().as_raw_handle(),
            std::io::stdout().as_raw_handle(),
            std::io::stderr().as_raw_handle(),
        ] {
            // SAFETY: a handle this process has, or none, which is refused.
            unsafe { SetHandleInformation(own, HANDLE_FLAG_INHERIT, 0) };
        }
    }
}

// ── a chat with the request written in ───────────────────────────────────

/// The link that opens a new chat in the Claude app with `text` written in
/// and not sent.
pub fn chat_link(text: &str) -> String {
    let mut link = String::from("claude://claude.ai/new?q=");
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            link.push(char::from(byte));
        } else {
            link.push_str(&format!("%{byte:02X}"));
        }
    }
    link
}

// ── the connector, handed over ───────────────────────────────────────────

/// Gives the connector to the Claude app `app` found, which shows it and
/// asks before installing it. On Windows it opens the app first and waits
/// for it, up to half a minute: not for the window's thread.
pub fn offer_connector(dirs: &AppDirs, app: &Path) -> Result<(), String> {
    let folder = folder(dirs);
    let file = folder.join(PACKAGE);
    // Claude reads it again when the person says yes, so it stays there.
    std::fs::create_dir_all(&folder)
        .and_then(|()| std::fs::write(&file, zip(&FILES)))
        .map_err(|error| format!("{}: {error}", file.display()))?;
    hand(app, &crate::dirs::seen_from_outside(&file))
}

/// `files` as a zip, stored and not compressed: what that would save is not
/// worth a dependency. The same files make the same bytes.
fn zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    // The first of January 2026, as a zip writes a date.
    const DATE: u16 = (2026 - 1980) << 9 | 1 << 5 | 1;
    let mut out = Vec::new();
    let mut directory = Vec::new();
    for (name, data) in files {
        let at = out.len() as u32;
        // What a file's own header and its line in the directory share.
        let mut facts = Vec::new();
        for field in [20, 1 << 11, 0, 0, DATE] {
            facts.extend_from_slice(&u16::to_le_bytes(field));
        }
        for field in [crc32(data), data.len() as u32, data.len() as u32] {
            facts.extend_from_slice(&field.to_le_bytes());
        }
        facts.extend_from_slice(&(name.len() as u16).to_le_bytes());
        facts.extend_from_slice(&[0; 2]);

        out.extend_from_slice(b"PK\x03\x04");
        out.extend_from_slice(&facts);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);

        directory.extend_from_slice(b"PK\x01\x02\x14\x00");
        directory.extend_from_slice(&facts);
        directory.extend_from_slice(&[0; 10]);
        directory.extend_from_slice(&at.to_le_bytes());
        directory.extend_from_slice(name.as_bytes());
    }
    let at = out.len() as u32;
    let count = (files.len() as u16).to_le_bytes();
    out.extend_from_slice(&directory);
    out.extend_from_slice(b"PK\x05\x06\x00\x00\x00\x00");
    out.extend_from_slice(&count);
    out.extend_from_slice(&count);
    out.extend_from_slice(&(directory.len() as u32).to_le_bytes());
    out.extend_from_slice(&at.to_le_bytes());
    out.extend_from_slice(&[0; 2]);
    out
}

fn crc32(data: &[u8]) -> u32 {
    !data.iter().fold(!0u32, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), |crc, _| {
            (crc >> 1) ^ (0xEDB8_8320 & 0u32.wrapping_sub(crc & 1))
        })
    })
}

/// Whether there is a file at `path`. Not `exists`, which follows links: the
/// commands Windows keeps for packaged apps are links it does not follow.
#[cfg(windows)]
fn is_there(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|found| !found.is_dir())
}

/// The Claude app's program, or None when it is not on this computer.
#[cfg(windows)]
pub fn app() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
    [
        Some(local.join(r"Microsoft\WindowsApps\claude-desktop.exe")),
        // Windows lets a person turn that command off.
        package_folder().map(|folder| folder.join(r"app\Claude.exe")),
        // The app as it was installed before it was a package.
        Some(local.join(r"AnthropicClaude\claude.exe")),
    ]
    .into_iter()
    .flatten()
    .find(|program| is_there(program))
}

/// Where Windows keeps the Claude app's package.
#[cfg(windows)]
fn package_folder() -> Option<PathBuf> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::Storage::Packaging::Appx::{
        GetPackagePathByFullName, GetPackagesByPackageFamily,
    };

    // What follows the underscore stands for Anthropic's signature: another
    // program called Claude does not have it.
    let family = wide("Claude_pzs8sxrjxfjjc");
    let mut names = [std::ptr::null_mut(); 8];
    let mut count = names.len() as u32;
    let mut text = [0u16; 2048];
    let mut length = text.len() as u32;
    // SAFETY: every buffer is as long as it is said to be, and outlives the
    // names, which point into `text`.
    let found = unsafe {
        GetPackagesByPackageFamily(
            family.as_ptr(),
            &mut count,
            names.as_mut_ptr(),
            &mut length,
            text.as_mut_ptr(),
        )
    };
    if found != ERROR_SUCCESS || count == 0 {
        return None;
    }
    let mut path = [0u16; 1024];
    let mut length = path.len() as u32;
    // SAFETY: the first name was filled in above, and `path` has room for
    // the `length` characters it is said to.
    let status = unsafe { GetPackagePathByFullName(names[0], &mut length, path.as_mut_ptr()) };
    if status != ERROR_SUCCESS {
        return None;
    }
    // The length that comes back counts the terminator.
    let path = path.get(..(length as usize).saturating_sub(1))?;
    Some(PathBuf::from(String::from_utf16(path).ok()?))
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// The Claude app's window, minimised or not, waited for as long as the app
/// may take to start.
#[cfg(windows)]
fn window() -> Option<windows_sys::Win32::Foundation::HWND> {
    let asked = Instant::now();
    loop {
        let found = window_now();
        if found.is_some() || asked.elapsed() >= Duration::from_secs(30) {
            return found;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// The Claude app's window, if it has one up. By its program and not by its
/// title, which is free to say which chat is open.
#[cfg(windows)]
fn window_now() -> Option<windows_sys::Win32::Foundation::HWND> {
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::EnumWindows;

    unsafe extern "system" fn look(window: HWND, found: LPARAM) -> windows_sys::core::BOOL {
        if !is_claude(window) {
            return 1;
        }
        // SAFETY: the `found` below, which nothing else touches while
        // EnumWindows runs.
        unsafe { *(found as *mut Option<HWND>) = Some(window) };
        0
    }
    let mut found: Option<HWND> = None;
    // SAFETY: `look` is called before this returns and never after, with
    // the address of `found`.
    unsafe { EnumWindows(Some(look), &raw mut found as LPARAM) };
    found
}

/// Whether `window` is one a person sees of the Claude app.
#[cfg(windows)]
fn is_claude(window: windows_sys::Win32::Foundation::HWND) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GW_OWNER, GetClassNameW, GetWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    let mut class = [0u16; 32];
    let mut program = [0u16; 1024];
    let mut length = program.len() as u32;
    // SAFETY: calls about a window by its handle, each buffer as long as it
    // is said to be, and a process handle opened, read once and closed.
    unsafe {
        if IsWindowVisible(window) == 0
            || !GetWindow(window, GW_OWNER).is_null()
            || GetWindowTextLengthW(window) == 0
        {
            return false;
        }
        // The class every window of an Electron app has.
        let named = GetClassNameW(window, class.as_mut_ptr(), class.len() as i32);
        if String::from_utf16_lossy(&class[..named.max(0) as usize]) != "Chrome_WidgetWin_1" {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(window, &mut pid);
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return false;
        }
        let read = QueryFullProcessImageNameW(process, 0, program.as_mut_ptr(), &mut length);
        CloseHandle(process);
        if read == 0 {
            return false;
        }
    }
    let program = String::from_utf16_lossy(&program[..length as usize]);
    Path::new(&program)
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case("claude.exe"))
}

#[cfg(windows)]
fn hand(app: &Path, file: &Path) -> Result<(), String> {
    use std::process::Stdio;

    let start = |command: &mut std::process::Command| {
        // Left with none of ours: it lives on after this program.
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("{}: {error}", app.display()))
    };
    // A file named to the app as it starts is lost: it attends to one only
    // once it is up, and a moment after its window shows.
    if window_now().is_none() {
        start(&mut std::process::Command::new(app))?;
        window();
        std::thread::sleep(Duration::from_secs(4));
    }
    start(std::process::Command::new(app).arg(file))
}

/// Puts the Claude app's window to the right of `editor`, the editor's, as a
/// browser does with a panel: in front of it, it would hide the edits it is
/// asked for. Waits for the app to come up, so not for the window's thread.
///
/// Nothing is moved when the person has the two apart already, on one screen
/// or two, or when the screen has no room for both.
#[cfg(windows)]
pub fn beside(editor: isize) {
    if let Some(claude) = window() {
        // The app shows its window, or takes it out of the taskbar, a moment
        // after it is given the link.
        std::thread::sleep(Duration::from_millis(900));
        side_by_side(editor as windows_sys::Win32::Foundation::HWND, claude);
    }
}

/// Brings `editor`, the editor's window, up where it is seen, beside the
/// Claude app's if that is up. The keyboard stays with whatever has it: the
/// person may be typing to Claude.
#[cfg(windows)]
pub fn into_view(editor: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        HWND_NOTOPMOST, HWND_TOPMOST, IsIconic, IsWindow, SW_SHOWNOACTIVATE, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SetWindowPos, ShowWindow,
    };

    let editor = editor as windows_sys::Win32::Foundation::HWND;
    // SAFETY: calls on a window by its handle: one that has closed is left
    // alone, or the call says so.
    unsafe {
        if IsWindow(editor) == 0 {
            return;
        }
        if IsIconic(editor) != 0 {
            ShowWindow(editor, SW_SHOWNOACTIVATE);
        }
        // Over the rest, and then one of them again. Asked only to come to
        // the top, a window that does not have the keyboard stays where it is.
        for layer in [HWND_TOPMOST, HWND_NOTOPMOST] {
            let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
            SetWindowPos(editor, layer, 0, 0, 0, 0, flags);
        }
    }
    // Minimised, it is not what the person is looking at.
    // SAFETY: as above.
    if let Some(claude) = window_now()
        && unsafe { IsIconic(claude) } == 0
    {
        side_by_side(editor, claude);
    }
}

/// Puts the two next to each other; see [`beside`].
#[cfg(windows)]
fn side_by_side(
    editor: windows_sys::Win32::Foundation::HWND,
    claude: windows_sys::Win32::Foundation::HWND,
) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
    };
    use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IsIconic, IsWindow, IsWindowVisible, IsZoomed, SW_RESTORE, ShowWindow,
    };

    /// The least the editor can be, and the least Claude reads well at, in
    /// pixels of a screen at 100 %.
    const EDITOR: i32 = 900;
    const CLAUDE: i32 = 440;

    // SAFETY: calls on two windows by their handles, which may have closed
    // by now: each then does nothing, or says so. `screen` says its size, as
    // it must.
    unsafe {
        if IsWindow(editor) == 0 || IsWindowVisible(claude) == 0 {
            return;
        }
        if IsIconic(claude) != 0 {
            ShowWindow(claude, SW_RESTORE);
        }
        let on = MonitorFromWindow(editor, MONITOR_DEFAULTTONEAREST);
        let mut screen: MONITORINFO = std::mem::zeroed();
        screen.cbSize = size_of::<MONITORINFO>() as u32;
        if on != MonitorFromWindow(claude, MONITOR_DEFAULTTONEAREST)
            || GetMonitorInfoW(on, &mut screen) == 0
        {
            return;
        }
        // Without the taskbar.
        let room = screen.rcWork;
        let (ours, theirs) = (seen(editor), seen(claude));
        let across = ours.right.min(theirs.right) - ours.left.max(theirs.left);
        let down = ours.bottom.min(theirs.bottom) - ours.top.max(theirs.top);
        let little = (room.right - room.left) / 20;
        if across <= little || down <= little {
            return;
        }
        let scaled = |pixels: i32| pixels * GetDpiForWindow(editor).max(96) as i32 / 96;
        let width = scaled(CLAUDE).max((room.right - room.left) * 3 / 10);
        if room.right - room.left - width < scaled(EDITOR) {
            return;
        }
        for window in [editor, claude] {
            if IsZoomed(window) != 0 {
                ShowWindow(window, SW_RESTORE);
            }
        }
        let right = |width: i32| RECT {
            left: room.right - width,
            ..room
        };
        place(claude, right(width));
        // It has a least width of its own, and may not have gone that thin.
        let width = (seen(claude).right - seen(claude).left).max(width);
        if room.right - room.left - width >= scaled(EDITOR) {
            place(claude, right(width));
            place(
                editor,
                RECT {
                    right: room.right - width,
                    ..room
                },
            );
        }
    }
}

/// Where `window` is seen to be. What Windows counts as the window can
/// reach a few pixels past it: the edge it is resized by.
///
/// # Safety
///
/// None but the calls': a window that has closed is nowhere.
#[cfg(windows)]
unsafe fn seen(
    window: windows_sys::Win32::Foundation::HWND,
) -> windows_sys::Win32::Foundation::RECT {
    use windows_sys::Win32::Foundation::{RECT, S_OK};
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowRect;

    // SAFETY: `rect` is a RECT, and said to be as large as one.
    unsafe {
        let mut rect: RECT = std::mem::zeroed();
        let asked = DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS as u32,
            (&raw mut rect).cast(),
            size_of::<RECT>() as u32,
        );
        if asked != S_OK {
            GetWindowRect(window, &mut rect);
        }
        rect
    }
}

/// Puts `window` where it is seen to fill `at`.
///
/// # Safety
///
/// As [`seen`].
#[cfg(windows)]
unsafe fn place(
    window: windows_sys::Win32::Foundation::HWND,
    at: windows_sys::Win32::Foundation::RECT,
) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos,
    };

    // SAFETY: `whole` is a RECT to be filled in.
    unsafe {
        let mut whole: RECT = std::mem::zeroed();
        GetWindowRect(window, &mut whole);
        let drawn = seen(window);
        let left = at.left - (drawn.left - whole.left);
        let top = at.top - (drawn.top - whole.top);
        let right = at.right + (whole.right - drawn.right);
        let bottom = at.bottom + (whole.bottom - drawn.bottom);
        SetWindowPos(
            window,
            std::ptr::null_mut(),
            left,
            top,
            right - left,
            bottom - top,
            SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
}

/// The Claude app, or None when it is not on this computer.
#[cfg(target_os = "macos")]
pub fn app() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    [
        Some(PathBuf::from("/Applications")),
        home.map(|home| home.join("Applications")),
    ]
    .into_iter()
    .flatten()
    .map(|folder| folder.join("Claude.app"))
    .find(|app| app.is_dir())
}

#[cfg(target_os = "macos")]
fn hand(app: &Path, file: &Path) -> Result<(), String> {
    run(std::process::Command::new("/usr/bin/open")
        .arg("-a")
        .arg(app)
        .arg(file))
}

/// The program that answers `claude://` links, or None when nothing does.
#[cfg(not(any(windows, target_os = "macos")))]
pub fn app() -> Option<PathBuf> {
    let answered = std::process::Command::new("xdg-mime")
        .args(["query", "default", "x-scheme-handler/claude"])
        .output()
        .ok()?;
    let name = String::from_utf8(answered.stdout).ok()?;
    let name = name.trim();
    (!name.is_empty()).then(|| PathBuf::from(name))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn hand(_app: &Path, file: &Path) -> Result<(), String> {
    run(std::process::Command::new("xdg-open").arg(file))
}

#[cfg(not(windows))]
fn run(command: &mut std::process::Command) -> Result<(), String> {
    match command.status() {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => Err(status.to_string()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_carries_the_words_whole() {
        assert_eq!(
            chat_link("Edita «Mi vídeo» en C:\\a b\n& listo?"),
            "claude://claude.ai/new?q=Edita%20%C2%ABMi%20v%C3%ADdeo%C2%BB%20en%20C%3A%5Ca%20b\
             %0A%26%20listo%3F"
        );
    }

    /// The package is what the connector's own script packs: a file added to
    /// the connector and not here would leave Claude with a broken one.
    #[test]
    fn the_connector_is_packed_whole() {
        let connector = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../conectores/claude");
        let mut there: Vec<String> = std::fs::read_dir(connector.join("server"))
            .expect("the connector")
            .map(|file| {
                format!(
                    "server/{}",
                    file.expect("a file").file_name().to_string_lossy()
                )
            })
            .chain(["manifest.json".to_owned(), "icon.png".to_owned()])
            .collect();
        there.sort();
        let mut packed: Vec<&str> = FILES.iter().map(|(name, _)| *name).collect();
        packed.sort_unstable();
        assert_eq!(packed, there);
    }

    #[test]
    fn a_zip_is_one_any_reader_opens() {
        assert_eq!(
            crc32(b"123456789"),
            0xCBF4_3926,
            "the check every CRC-32 is told by"
        );
        let packed = zip(&[("a.txt", b"hola"), ("b/c.txt", b"")]);
        // The end record: two files, and a directory where it says it is.
        let end = &packed[packed.len() - 22..];
        assert_eq!(&end[..4], b"PK\x05\x06");
        assert_eq!(&end[8..12], [2, 0, 2, 0]);
        let at = |bytes: &[u8]| u32::from_le_bytes(bytes.try_into().expect("four")) as usize;
        let (size, start) = (at(&end[12..16]), at(&end[16..20]));
        assert_eq!(start + size + 22, packed.len());
        assert_eq!(&packed[start..start + 4], b"PK\x01\x02");
        // The first file's header says where its bytes are.
        assert_eq!(&packed[..4], b"PK\x03\x04");
        assert_eq!(&packed[30..35], b"a.txt");
        assert_eq!(&packed[35..39], b"hola");
    }

    #[test]
    fn the_connector_is_known_once_it_has_worked() {
        let root = tempfile::tempdir().expect("a folder");
        let dirs = AppDirs::under(root.path());
        assert_eq!(connected(&dirs), Connected::No);
        // The first connector gave no version of its own.
        note_connected(&dirs, "1");
        assert_eq!(connected(&dirs), Connected::Outdated);
        note_connected(&dirs, &version());
        assert_eq!(connected(&dirs), Connected::Yes);
        note_connected(&dirs, "999.0");
        assert_eq!(connected(&dirs), Connected::Yes, "a newer build's");
        assert!(parts("1.10.0") > parts("1.9.3"));
    }
}
