use crate::session::{Preferences, Progress};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Library {
    pub prefs: Preferences,
    pub last: Option<Source>,
    pub driver: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Source {
    pub path: Option<PathBuf>,
    pub title: String,
}
#[derive(Clone)]
pub struct Storage(pub PathBuf);

fn read<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(data) => serde_json::from_slice(&data).map_err(|_| {
            format!(
                "Не удалось прочитать {}. Сохраните копию файла и проверьте его содержимое.",
                path.display()
            )
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(format!("Не удалось прочитать настройки. {e}")),
    }
}
// A reader without FILE_SHARE_DELETE (including a file indexer) may still
// hold the previous generation. Stay on the storage worker and preserve
// atomic replacement. Never delete or truncate the previous good file.
fn retry_busy(mut operation: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    let mut attempts = [8, 16, 32, 64, 128, 192].into_iter();
    loop {
        match operation() {
            Err(error) if cfg!(windows) && matches!(error.raw_os_error(), Some(5 | 32 | 33)) => {
                let Some(ms) = attempts.next() else {
                    return Err(error);
                };
                std::thread::sleep(std::time::Duration::from_millis(ms));
            }
            result => return result,
        }
    }
}
pub(crate) fn replace(temp: &Path, path: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
        };
        let encode = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
        let source = encode(temp);
        let target = encode(path);
        retry_busy(|| {
            // SAFETY: local, NUL-terminated UTF-16 paths outlive this synchronous call.
            if unsafe {
                MoveFileExW(
                    source.as_ptr(),
                    target.as_ptr(),
                    MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        })
    }
    #[cfg(not(windows))]
    {
        fs::rename(temp, path)
    }
}
fn write<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    retry_busy(|| fs::write(&temp, &bytes))
        .and_then(|_| replace(&temp, path))
        .map_err(|e| {
            format!(
                "Не удалось сохранить занятие. Проверьте доступ к файлу {}. {e}",
                path.file_name().unwrap_or_default().to_string_lossy()
            )
        })
}
impl Storage {
    pub fn library(&self) -> Result<Library, String> {
        read(&self.0.join("settings.json"))
    }
    pub fn progress(&self, key: &str) -> Result<Progress, String> {
        read(&self.0.join(format!("{key}.json")))
    }
    pub fn save(&self, lib: &Library, progress: Option<&(String, Progress)>) -> Result<(), String> {
        fs::create_dir_all(&self.0).map_err(|e| e.to_string())?;
        if let Some((key, p)) = progress {
            write(&self.0.join(format!("{key}.json")), p)?
        }
        write(&self.0.join("settings.json"), lib)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn save_survives_a_brief_windows_sharing_violation() {
        use std::{fs::OpenOptions, os::windows::fs::OpenOptionsExt, thread, time::Duration};
        let dir = std::env::temp_dir().join(format!(
            "clefbound-lock-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let target = dir.join("settings.json");
        write(&target, &1u32).unwrap();
        let reader = OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&target)
            .unwrap();
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(45));
            drop(reader);
        });
        write(&target, &2u32).unwrap();
        release.join().unwrap();
        assert_eq!(read::<u32>(&target).unwrap(), 2);
        fs::remove_file(target).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
