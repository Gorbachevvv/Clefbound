use super::Desktop;
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State, ipc::Channel};
use tauri_plugin_updater::{Update, UpdaterExt};

// The webview never supplies a URL, executable, signature or public key.
#[derive(Default)]
pub(super) struct Pending(Mutex<Option<Update>>);

#[tauri::command]
pub(super) fn open_releases() -> Result<(), ()> {
    tauri_plugin_opener::open_url(
        "https://github.com/Gorbachevvv/Clefbound/releases/latest",
        None::<&str>,
    )
    .map_err(|_| ())
}

#[cfg(windows)]
const SUFFIX: &str = "x64-setup.exe";
#[cfg(target_os = "linux")]
const SUFFIX: &str = "amd64.deb";
#[cfg(target_os = "macos")]
const SUFFIX: &str = "universal.app.tar.gz";

fn installer(version: &str, url: &str) -> bool {
    let parts: Vec<_> = version.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|n| n.parse::<u32>().is_ok())
        && url
            == format!(
                "https://github.com/Gorbachevvv/Clefbound/releases/download/v{version}/Clefbound_{version}_{SUFFIX}"
            )
}

#[tauri::command]
pub(super) async fn check_update(
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<String>, ()> {
    let handle = app.clone();
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(12))
        .on_before_exit(move || {
            handle.state::<Desktop>().close();
            handle.cleanup_before_exit();
        })
        .build()
        .map_err(|_| ())?;
    let found = updater.check().await.map_err(|_| ())?;
    if let Some(update) = &found
        && !installer(&update.version, update.download_url.as_str())
    {
        return Err(());
    }
    let version = found.as_ref().map(|u| u.version.clone());
    *pending.0.lock().map_err(|_| ())? = found;
    Ok(version)
}

#[tauri::command]
pub(super) async fn install_update(
    app: AppHandle,
    version: String,
    progress: Channel<u8>,
    pending: State<'_, Pending>,
    desk: State<'_, Desktop>,
) -> Result<(), ()> {
    if desk.portable || cfg!(any(debug_assertions, feature = "test-input")) {
        return Err(());
    }
    let mut update = pending.0.lock().map_err(|_| ())?.take().ok_or(())?;
    if update.version != version {
        return Err(());
    }
    update.timeout = Some(Duration::from_secs(600));
    let mut received = 0u64;
    let mut last = 0;
    update
        .download_and_install(
            |bytes, total| {
                received += bytes as u64;
                if let Some(size) = total.filter(|size| *size > 0) {
                    let percent = (100 * received / size).min(99) as u8;
                    if percent > last {
                        last = percent;
                        let _ = progress.send(percent);
                    }
                }
            },
            || {},
        )
        .await
        .map_err(|_| ())?;
    // The Windows installer closes and relaunches the process itself.
    #[cfg(not(windows))]
    {
        desk.close();
        app.restart()
    }
    #[cfg(windows)]
    {
        let _ = app;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{SUFFIX, installer};
    #[test]
    fn only_our_stable_versioned_setup_is_installable() {
        let url = &format!(
            "https://github.com/Gorbachevvv/Clefbound/releases/download/v1.6.1/Clefbound_1.6.1_{SUFFIX}"
        );
        assert!(installer("1.6.1", url));
        assert!(!installer("1.6.0", url));
        assert!(!installer(
            "1.6.1",
            &url.replace("github.com", "other.example")
        ));
        assert!(!installer("1.6.1", &url.replace(SUFFIX, "portable.zip")));
        assert!(!installer("1.6.1-rc", &url.replace("1.6.1", "1.6.1-rc")));
    }
}
