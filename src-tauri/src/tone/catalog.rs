//! List files without executing them. Native plug-ins are code: the webview
//! chooses opaque ids, never an arbitrary DLL path. An automatic reload requires
//! a matching per-user Windows DPAPI record and unchanged module contents.
#[cfg(windows)]
use super::is_module;
use super::ports;
use crate::store::replace;
use serde::{Deserialize, Serialize};
#[cfg(windows)]
use std::{env, io::Read, os::windows::fs::MetadataExt, ptr};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::LocalFree, Security::Cryptography::*,
    Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT,
};

#[derive(Serialize, Deserialize, Default, Clone, PartialEq, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    #[default]
    Builtin,
    #[cfg(windows)]
    Vst {
        path: PathBuf,
        digest: String,
    },
    Midi {
        name: String,
    },
}
#[derive(Serialize)]
pub struct Item {
    pub id: String,
    pub label: String,
    pub detail: String,
}
#[derive(Serialize)]
pub struct Catalog {
    pub vst: Vec<Item>,
    pub midi: Vec<Item>,
}
fn key(text: &str) -> String {
    blake3::hash(text.to_lowercase().as_bytes()).to_hex()[..24].to_owned()
}
#[cfg(windows)]
fn id(p: &Path) -> String {
    format!("vst-{}", key(&p.to_string_lossy()))
}
#[cfg(windows)]
fn name(p: &Path) -> String {
    p.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}
#[cfg(windows)]
pub fn module(path: &Path) -> Option<PathBuf> {
    if !path.extension()?.eq_ignore_ascii_case("vst3") {
        return None;
    }
    if path.is_file() {
        return Some(path.to_owned());
    }
    let inner = path.join("Contents/x86_64-win");
    let direct = inner.join(path.file_name()?);
    if direct.is_file() {
        return Some(direct);
    }
    let mut files = fs::read_dir(inner)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("vst3"))
        });
    let first = files.next()?;
    files.next().is_none().then_some(first)
}
#[cfg(windows)]
fn scan(root: &Path, depth: u8, paths: &mut Vec<PathBuf>) {
    let Ok(items) = fs::read_dir(root) else {
        return;
    };
    for entry in items.flatten().take(4000) {
        if paths.len() >= 2000 {
            return;
        }
        if !entry
            .metadata()
            .is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0)
        {
            continue;
        }
        let p = entry.path();
        if is_module(&p) {
            paths.push(p)
        } else if depth > 0 && p.is_dir() {
            scan(&p, depth - 1, paths)
        }
    }
}
#[cfg(windows)]
fn modules() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(dir) = env::var_os("CommonProgramFiles") {
        scan(&PathBuf::from(dir).join("VST3"), 7, &mut paths);
    }
    if let Some(dir) = env::var_os("LOCALAPPDATA") {
        scan(
            &PathBuf::from(dir).join("Programs/Common/VST3"),
            7,
            &mut paths,
        );
    }
    paths.sort_by_key(|p| {
        (
            !name(p).to_lowercase().contains("pianoteq"),
            name(p).to_lowercase(),
        )
    });
    paths
}
pub fn list(current: &Choice) -> Catalog {
    #[cfg(windows)]
    let vst = {
        let mut paths = modules();
        if let Choice::Vst { path, .. } = current
            && !paths.contains(path)
        {
            paths.insert(0, path.clone())
        }
        paths
            .iter()
            .map(|p| Item {
                id: id(p),
                label: name(p),
                detail: p.display().to_string(),
            })
            .collect()
    };
    #[cfg(not(windows))]
    let vst = {
        let _ = current;
        Vec::new()
    };
    let midi = ports::names()
        .into_iter()
        .map(|name| Item {
            id: format!("port-{}", key(&name)),
            label: name,
            detail: String::new(),
        })
        .collect();
    Catalog { vst, midi }
}
#[cfg(windows)]
fn digest(p: &Path) -> Result<String, String> {
    let binary =
        module(p).ok_or("Не найден модуль VST3 x64. Выберите установленный инструмент.")?;
    let mut f = fs::File::open(binary).map_err(|_| "Не удаётся открыть файл плагина.")?;
    let mut hash = blake3::Hasher::new();
    let mut tmp = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut tmp).map_err(|_| "Не удалось прочитать VST3.")?;
        if n == 0 {
            break;
        }
        hash.update(&tmp[..n]);
    }
    Ok(hash.finalize().to_hex().to_string())
}
impl Choice {
    #[cfg(not(windows))]
    pub fn file(_: PathBuf) -> Result<Self, String> {
        Err("VST3 requires Windows".into())
    }
    #[cfg(windows)]
    pub fn file(path: PathBuf) -> Result<Self, String> {
        let path = if let Some(part) = path.ancestors().skip(1).find(|a| is_module(a)) {
            part.to_path_buf()
        } else {
            path
        };
        if !path.is_absolute() || path.to_string_lossy().starts_with(r"\\") {
            return Err("Выберите локальный файл VST3 x64.".into());
        }
        let digest = digest(&path)?;
        Ok(Self::Vst { path, digest })
    }
    pub fn find(request: &str) -> Result<Self, String> {
        if request == "builtin" {
            return Ok(Self::Builtin);
        }
        #[cfg(windows)]
        if request.starts_with("vst-")
            && let Some(p) = modules().into_iter().find(|p| id(p) == request)
        {
            return Self::file(p);
        }
        if request.starts_with("port-")
            && let Some(name) = ports::names()
                .into_iter()
                .find(|n| format!("port-{}", key(n)) == request)
        {
            return Ok(Self::Midi { name });
        }
        Err("Инструмент недоступен. Обновите список или укажите файл VST3.".into())
    }
    pub fn id(&self) -> String {
        match self {
            Self::Builtin => "builtin".into(),
            #[cfg(windows)]
            Self::Vst { path, .. } => id(path),
            Self::Midi { name } => format!("port-{}", key(name)),
        }
    }
    pub fn label(&self) -> String {
        match self {
            Self::Builtin => "Встроенное пианино".to_owned(),
            #[cfg(windows)]
            Self::Vst { path, .. } => name(path),
            Self::Midi { name } => name.clone(),
        }
    }
    pub fn remember(&self, dir: &Path) -> io::Result<()> {
        fs::create_dir_all(dir)?;
        let bytes = serde_json::to_vec(self)?;
        #[cfg(windows)]
        let bytes = secure(bytes, true)?;
        let tmp = dir.join(format!("instrument.{}.tmp", std::process::id()));
        fs::write(&tmp, bytes)?;
        replace(&tmp, &dir.join("instrument.bin"))
    }
    pub fn read(dir: &Path) -> Result<Self, String> {
        let f = dir.join("instrument.bin");
        if !f.is_file() {
            return Ok(Self::Builtin);
        }
        let unavailable = "Не удалось восстановить инструмент. Выберите его заново в настройках.";
        if f.metadata().map_err(|_| unavailable)?.len() > 128 * 1024 {
            return Err(unavailable.into());
        }
        let data = fs::read(f).map_err(|_| unavailable)?;
        #[cfg(windows)]
        let data = secure(data, false).map_err(|_| unavailable)?;
        let choice: Choice = serde_json::from_slice(&data).map_err(|_| unavailable)?;
        #[cfg(windows)]
        if let Self::Vst { path, digest: old } = &choice
            && *old != digest(path)?
        {
            return Err(
                "Файл VST3 изменился. Для загрузки обновлённого инструмента выберите его заново."
                    .into(),
            );
        }
        Ok(choice)
    }
}
#[cfg(windows)]
fn secure(mut data: Vec<u8>, save: bool) -> io::Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_mut_ptr(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    let mut binding = *b"Clefbound/SelectedInstrument/1";
    let salt = CRYPT_INTEGER_BLOB {
        cbData: binding.len() as u32,
        pbData: binding.as_mut_ptr(),
    };
    // SAFETY: all input buffers live through the synchronous DPAPI operation.
    // The returned allocation is copied before LocalFree. No profile UI.
    unsafe {
        let ok = if save {
            CryptProtectData(
                &input,
                ptr::null(),
                &salt,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                &salt,
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 || out.pbData.is_null() {
            return Err(io::Error::last_os_error());
        }
        let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(bytes)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn restored_path_needs_the_same_user_and_module() {
        let dir = env::temp_dir().join(format!(
            "Clefbound-тембр-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("Тест.vst3");
        fs::write(&path, b"first").unwrap();
        let choice = Choice::file(path.clone()).unwrap();
        assert_eq!(Choice::read(&dir).unwrap(), Choice::Builtin);
        choice.remember(&dir).unwrap();
        assert_eq!(Choice::read(&dir).unwrap(), choice);
        fs::write(&path, b"updated").unwrap();
        assert!(Choice::read(&dir).is_err());
        fs::write(
            dir.join("instrument.bin"),
            serde_json::to_vec(&choice).unwrap(),
        )
        .unwrap();
        assert!(Choice::read(&dir).is_err());
        assert!(Choice::file(dir.join("sample.dll")).is_err());
        assert!(Choice::find("C:/invalid/path.vst3").is_err());
        fs::remove_file(dir.join("instrument.bin")).unwrap();
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
