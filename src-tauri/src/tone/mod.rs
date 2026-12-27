//! Instrument control plane. File discovery, loader timeouts, preset changes
//! and child supervision stay outside both the lesson lock and the audio thread.
pub mod bridge;
pub mod catalog;
pub mod ports;
#[cfg(windows)]
pub mod vst;

use crate::audio::{AudioStatus, Mono, Output};
use bridge::Link;
use catalog::Choice;
use serde::Serialize;
#[cfg(windows)]
use std::{
    fs,
    io::Write,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
};
use std::{
    path::{Path, PathBuf},
    process::Child,
    sync::{
        Arc, Mutex,
        atomic::{
            AtomicU64,
            Ordering::{Acquire, Relaxed, Release},
        },
    },
    thread,
    time::{Duration, Instant},
};
#[cfg(windows)]
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
#[cfg(windows)]
pub fn is_module(p: &Path) -> bool {
    catalog::module(p).is_some()
}

#[derive(Default, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub id: String,
    pub label: String,
    pub detail: String,
    pub loading: Option<String>,
    pub problem: Option<String>,
    pub editor: bool,
    pub editor_busy: bool,
    pub opened: bool,
    pub saved: bool,
    pub native_pedal: bool,
    pub latency_frames: u32,
    pub peak: f64,
    pub last_peak: f64,
    pub last_audio: u64,
    pub blocks: u64,
    pub late: u64,
    pub max_process_us: u32,
    pub attacks: [u64; 3],
    pub releases: [u64; 3],
    pub pedals: u64,
    pub held: u32,
}
struct Running {
    link: Arc<Link>,
    child: Option<Child>,
    sender: Option<thread::JoinHandle<()>>,
}
impl Running {
    fn fault(&mut self) -> Option<String> {
        let m = self.link.mem();
        if m.failed.load(Acquire) == 1 {
            return Some(m.description());
        }
        if m.failed.load(Acquire) == 2 {
            return Some("Инструмент не успевает обработать звук.".into());
        }
        if self
            .child
            .as_mut()
            .is_some_and(|c| !matches!(c.try_wait(), Ok(None)))
            || self.sender.as_ref().is_some_and(|t| t.is_finished())
        {
            return Some("Процесс инструмента закрылся.".into());
        }
        None
    }
    fn create(which: &Choice, dir: &Path, mono: Mono, info: &AudioStatus) -> Result<Self, String> {
        #[cfg(windows)]
        let vst = matches!(which, Choice::Vst { .. });
        #[cfg(not(windows))]
        let vst = {
            let _ = dir;
            false
        };
        if info.rate == 0 {
            return Err("Звуковой выход пока недоступен.".into());
        }
        let link = Arc::new(Link::create(vst).map_err(|e| e.to_string())?);
        let mut running = Self {
            link: link.clone(),
            child: None,
            sender: None,
        };
        match which {
            #[cfg(windows)]
            Choice::Vst { path, digest } => {
                let dir = dir.join("Instruments");
                fs::create_dir_all(&dir).map_err(|_| "Не удаётся создать папку тембров.")?;
                let state = dir.join(format!("{}-{}.state", which.id(), &digest[..16]));
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let child = Command::new(exe)
                    .arg(vst::ARG)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|_| "Не удалось открыть процесс VST3.")?;
                let child = running.child.insert(child);
                let init = vst::Init {
                    handles: link.child(child).map_err(|e| e.to_string())?,
                    path: path.clone(),
                    state,
                    rate: info.rate,
                    frames: (info.frames as usize).max(2048),
                };
                let mut pipe = child.stdin.take().ok_or("Недоступен канал инструмента.")?;
                writeln!(
                    pipe,
                    "{}",
                    serde_json::to_string(&init).map_err(|e| e.to_string())?
                )
                .map_err(|_| "Не удалось запустить VST3.")?;
            }
            Choice::Midi { name } => {
                running.sender = Some(ports::start(name, link, mono, info.rate)?)
            }
            Choice::Builtin => unreachable!(),
        }
        Ok(running)
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        self.link.close();
        if let Some(mut child) = self.child.take() {
            let start = Instant::now();
            while matches!(child.try_wait(), Ok(None))
                && start.elapsed() < Duration::from_millis(2200)
            {
                thread::sleep(Duration::from_millis(15))
            }
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
            }
            let _ = child.wait();
        }
        if let Some(t) = self.sender.take() {
            let start = Instant::now();
            while !t.is_finished() && start.elapsed() < Duration::from_millis(350) {
                thread::sleep(Duration::from_millis(5))
            }
            if t.is_finished() {
                let _ = t.join();
            }
        }
    }
}
#[derive(Default)]
struct Current {
    active: Option<Running>,
    which: Choice,
    loading: Option<String>,
    warning: Option<String>,
}
pub struct Rack {
    dir: PathBuf,
    mono: Mono,
    out: Output,
    revision: AtomicU64,
    current: Mutex<Current>,
}
impl Rack {
    pub fn new(dir: PathBuf, mono: Mono, out: Output) -> Self {
        Self {
            dir,
            mono,
            out,
            revision: AtomicU64::default(),
            current: Mutex::default(),
        }
    }
    pub fn current(&self) -> Choice {
        self.current.lock().unwrap().which.clone()
    }
    pub fn status(&self) -> Status {
        let now = self.current.lock().unwrap();
        let mut status = Status {
            id: now.which.id(),
            label: now.which.label(),
            loading: now.loading.clone(),
            problem: now.warning.clone(),
            ..Status::default()
        };
        if let Some(active) = now.active.as_ref() {
            let m = active.link.mem();
            status.detail = m.description();
            status.editor_busy = m.editor.load(Acquire) != bridge::IDLE;
            status.editor = m.has_editor.load(Acquire) != 0;
            status.opened = m.opened.load(Acquire) != 0;
            status.saved = m.saved.load(Acquire) != 0;
            status.native_pedal = m.pedal.load(Relaxed) != 0;
            status.latency_frames = m.latency.load(Relaxed);
            status.peak = m.peak.load(Relaxed) as f64 / 1e6;
            status.last_peak = m.last_peak.load(Relaxed) as f64 / 1e6;
            status.last_audio = m.last_audio.load(Acquire);
            status.blocks = m.processed.load(Acquire);
            status.late = m.dropouts.load(Relaxed);
            status.max_process_us = m.render_us.load(Relaxed);
            status.attacks = std::array::from_fn(|i| m.attacks[i].load(Relaxed));
            status.releases = std::array::from_fn(|i| m.releases[i].load(Relaxed));
            status.pedals = m.pedals.load(Relaxed);
            status.held = m.held.load(Relaxed);
            if m.editor_error.load(Acquire) != 0 {
                status.problem =
                    Some("Не удалось открыть окно VST3. Сам инструмент остаётся подключён.".into())
            } else if !status.editor_busy && status.problem.is_none() {
                status.problem = match m.state_error.load(Acquire) {
                    1 => Some("Не удалось восстановить тембр. Выберите звук в окне VST3.".into()),
                    2 => Some("Тембр не применён ко всем партиям. Образец и сопровождение отключены. Откройте плагин и повторите выбор.".into()),
                    3 => Some("Тембр применён, но не сохранён. Проверьте доступ к папке данных.".into()),
                    _ => None,
                };
            }
        }
        status
    }
    pub fn editor(&self, action: u32) -> Result<(), String> {
        let link = {
            let now = self.current.lock().unwrap();
            if now.loading.is_some() {
                return Err("Дождитесь подключения инструмента.".into());
            }
            let Some(active) = &now.active else {
                if action == bridge::PREVIEW {
                    return Ok(());
                }
                return Err("Сначала подключите VST3.".into());
            };
            active.link.clone()
        };
        let m = link.mem();
        if action == bridge::PREVIEW && m.opened.load(Acquire) == 0 {
            return Ok(());
        }
        if m.has_editor.load(Acquire) == 0 {
            return Err("У этого инструмента нет окна редактора.".into());
        }
        // The helper may already be applying a native title-bar close.
        // Never overwrite another request, and never hold the rack lock
        // while waiting on code owned by a plug-in.
        if let Err(pending) = m
            .editor
            .compare_exchange(bridge::IDLE, action, Release, Acquire)
            && !(pending == bridge::APPLY && action == bridge::APPLY)
        {
            return Err("Дождитесь завершения операции в окне VST3.".into());
        }
        let start = Instant::now();
        while m.editor.load(Acquire) != bridge::IDLE {
            if link.done() {
                return Err("Инструмент отключён.".into());
            }
            if start.elapsed() > Duration::from_secs(15) {
                return Err(
                    "Окно VST3 не отвечает. Проверьте, нет ли открытого диалога в самом плагине."
                        .into(),
                );
            }
            thread::sleep(Duration::from_millis(8));
        }
        if link.done() {
            return Err("Инструмент отключён.".into());
        }
        if action == bridge::OPEN && m.opened.load(Acquire) == 0 {
            return Err("Не удалось открыть окно VST3.".into());
        }
        if action == bridge::PREVIEW && m.state_error.load(Acquire) == 2 {
            return Err("Плагин не смог передать выбранный тембр для проверки.".into());
        }
        Ok(())
    }
    pub fn restore(
        &self,
        info: &AudioStatus,
        prepare: impl FnOnce(&Choice) -> Result<(), String>,
    ) -> Result<(), String> {
        if self.revision.load(Acquire) != 0 {
            return Ok(());
        }
        self.switch(|| Choice::read(&self.dir), info, true, prepare)
    }
    pub fn cancel(&self) {
        let mut now = self.current.lock().unwrap();
        if now.loading.take().is_some() {
            self.revision.fetch_add(1, Release);
            self.out.switching(false);
        }
    }
    pub fn switch(
        &self,
        resolve: impl FnOnce() -> Result<Choice, String>,
        info: &AudioStatus,
        restore: bool,
        prepare: impl FnOnce(&Choice) -> Result<(), String>,
    ) -> Result<(), String> {
        let step = {
            let mut now = self.current.lock().unwrap();
            if restore && self.revision.load(Acquire) != 0 {
                return Ok(());
            }
            let current = self.revision.fetch_add(1, Relaxed) + 1;
            now.warning = None;
            now.loading = Some("инструмент".into());
            self.out.switching(true);
            current
        };
        // Reserve the selection before discovery and hashing. An older
        // slow file must not win a race against Cancel or a new selection.
        let open = || -> Result<(Choice, Option<Running>), String> {
            let which = resolve()?;
            {
                let mut now = self.current.lock().unwrap();
                if self.revision.load(Acquire) != step {
                    return Err("Подключение отменено.".into());
                }
                now.loading = Some(which.label());
            }
            if which == Choice::Builtin {
                return Ok((which, None));
            }
            let mut process = Running::create(&which, &self.dir, self.mono, info)?;
            let start = Instant::now();
            while process.link.mem().ready.load(Acquire) == 0 {
                if self.revision.load(Acquire) != step {
                    return Err("Подключение отменено.".into());
                }
                if let Some(e) = process.fault() {
                    return Err(e);
                }
                if start.elapsed() > Duration::from_secs(30) {
                    return Err(
                        "Плагин долго не отвечает. Проверьте его активацию и загрузку звуков."
                            .into(),
                    );
                }
                thread::sleep(Duration::from_millis(12));
            }
            if let Some(e) = process.fault() {
                return Err(e);
            }
            Ok((which, Some(process)))
        };
        let loaded = open();
        let mut now = self.current.lock().unwrap();
        if self.revision.load(Acquire) != step {
            return Ok(());
        }
        now.loading = None;
        let (which, new) = match loaded {
            Ok((Choice::Builtin, None)) if restore => {
                self.out.switching(false);
                return Ok(());
            }
            Ok(v) => v,
            Err(e) => {
                self.out.switching(false);
                now.warning = Some(e.clone());
                return Err(e);
            }
        };
        if let Err(e) = prepare(&which) {
            self.out.switching(false);
            now.warning = Some(e.clone());
            drop(now);
            return Err(e);
        }
        self.out.attach(new.as_ref().map(|r| r.link.clone()));
        self.out.switching(false);
        let prior = std::mem::replace(&mut now.active, new);
        now.warning = None;
        if which.remember(&self.dir).is_err() {
            now.warning =
                Some("Выбор действует до закрытия. Проверьте доступ к папке данных.".into())
        }
        now.which = which;
        drop(now);
        drop(prior);
        Ok(())
    }
    pub fn watch(&self) -> Option<String> {
        let mut now = self.current.lock().unwrap();
        let problem = now.active.as_mut()?.fault()?;
        let msg = format!("{problem} Включено встроенное пианино.");
        let prior = now.active.take();
        self.out.attach(None);
        now.which = Choice::Builtin;
        let _ = now.which.remember(&self.dir);
        now.warning = Some(msg.clone());
        drop(now);
        drop(prior);
        Some(msg)
    }
    // A replacement mixer has its own audio clock. Reuse an existing child
    // if its sample rate stays the same, resetting the queue on attachment.
    pub fn reconnect(
        &self,
        old_rate: u32,
        info: &AudioStatus,
        prepare: impl FnOnce(&Choice) -> Result<(), String>,
    ) -> Result<(), String> {
        let next = {
            let mut now = self.current.lock().unwrap();
            if old_rate == info.rate
                && let Some(active) = now.active.as_ref()
            {
                self.out.attach(Some(active.link.clone()));
                return Ok(());
            }
            let which = std::mem::take(&mut now.which);
            let prior = now.active.take();
            drop(now);
            drop(prior);
            which
        };
        if next != Choice::Builtin {
            self.switch(|| Ok(next), info, false, prepare)?
        }
        Ok(())
    }
    pub fn close(&self) {
        self.revision.fetch_add(1, Release);
        self.out.stop();
        let prior = self.current.lock().unwrap().active.take();
        drop(prior);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancellation_during_discovery_cannot_replace_the_active_instrument() {
        let rack = Rack::new(PathBuf::new(), Mono::default(), Output::default());
        let previous = Choice::Midi {
            name: "test".into(),
        };
        rack.current.lock().unwrap().which = previous.clone();
        rack.switch(
            || {
                assert!(rack.status().loading.is_some());
                rack.cancel();
                Ok(Choice::Builtin)
            },
            &AudioStatus::default(),
            false,
            |_| panic!("cancelled switch must not commit"),
        )
        .unwrap();
        assert_eq!(rack.current(), previous);
        assert!(rack.status().loading.is_none());
        assert!(
            rack.switch(
                || Err("invalid file".into()),
                &AudioStatus::default(),
                false,
                |_| panic!("failed switch must not commit"),
            )
            .is_err()
        );
        assert_eq!(rack.current(), previous);
    }

    #[test]
    fn editor_waits_for_the_helper_without_blocking_status_or_overwriting_commands() {
        let rack = Rack::new(PathBuf::new(), Mono::default(), Output::default());
        let link = Arc::new(Link::create(true).unwrap());
        let m = link.mem();
        m.has_editor.store(1, Release);
        rack.current.lock().unwrap().active = Some(Running {
            link: link.clone(),
            child: None,
            sender: None,
        });
        thread::scope(|s| {
            let request = s.spawn(|| rack.editor(bridge::OPEN));
            let start = Instant::now();
            while m.editor.load(Acquire) != bridge::OPEN && start.elapsed() < Duration::from_secs(2)
            {
                thread::sleep(Duration::from_millis(2));
            }
            assert!(rack.status().editor_busy);
            assert!(!request.is_finished());
            assert!(rack.editor(bridge::APPLY).is_err());
            assert_eq!(m.editor.load(Acquire), bridge::OPEN);
            m.opened.store(1, Release);
            m.editor.store(bridge::IDLE, Release);
            request.join().unwrap().unwrap();
        });
        assert!(rack.status().opened);
        assert!(!rack.status().editor_busy);
    }
}
