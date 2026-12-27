mod updates;
use crate::{
    audio::{self, AudioStatus, KeyInput, Mono, Output},
    devices::{self, Incoming, Ports},
    engine::{Engine, Phase, Snapshot},
    fingering::assign,
    import,
    model::*,
    score::{Report, Summary},
    session::*,
    store::*,
    tone::{self, Rack, catalog::Choice},
};
use crossbeam_channel::{Receiver, Sender, unbounded};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::Duration,
};
use tauri::{Manager, State, ipc::Channel};

#[derive(Serialize, Clone)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
enum Notice {
    Tick(Snapshot),
    Devices(Ports),
    Status(AudioStatus),
    Test(u8),
    Keys(Vec<u8>),
    LoadingTone(bool),
    Finish { pass: u64, report: Option<Report> },
    Drop,
    Problem(String),
}
struct Desk {
    engine: Option<Engine>,
    library: Library,
    ports: Ports,
    sound: AudioStatus,
    loading_tone: bool,
    undo: Vec<Edits>,
    pending: Option<PathBuf>,
    generation: u64,
    problem: Option<String>,
}
type Shared = Arc<Mutex<Desk>>;

// Each physical or on-screen key owns its press until that source releases it.
// The lesson sees their union, even with MIDI monitoring muted.
#[derive(Default)]
struct Presses {
    midi: u128,
    screen: u128,
}
impl Presses {
    fn held(&self) -> Vec<u8> {
        (21..=108)
            .filter(|k| (self.midi | self.screen) & (1u128 << k) != 0)
            .collect()
    }

    fn midi(&mut self, key: KeyInput, stamp: f64, desk: &mut Desk, audio: &Output) {
        match key {
            KeyInput::On(k, _) | KeyInput::Off(k) => {
                let bit = 1u128 << k;
                if matches!(key, KeyInput::Off(_)) {
                    self.midi &= !bit;
                } else {
                    self.midi |= bit;
                }
                if self.screen & bit != 0 {
                    return;
                }
            }
            KeyInput::Reset => self.midi = 0,
            KeyInput::Pedal(_) => (),
        }
        if let Some(e) = desk.engine.as_mut() {
            e.input(key, stamp)
        } else {
            audio.input(key)
        }
    }

    fn screen(&mut self, held: u128, stamp: f64, desk: &mut Desk, audio: &Output) {
        // Release old notes first when sliding between keys.
        for mut delta in [self.screen & !held, held & !self.screen] {
            while delta != 0 {
                let k = delta.trailing_zeros() as u8;
                let bit = 1u128 << k;
                delta &= !bit;
                let event = if held & bit == 0 {
                    KeyInput::Off(k)
                } else {
                    KeyInput::On(k, 84)
                };
                let shared = self.midi & bit != 0;
                if !shared || !desk.library.prefs.monitor {
                    audio.play_input(event, true);
                }
                if !shared && let Some(e) = desk.engine.as_mut() {
                    e.register(event, stamp);
                }
            }
        }
        self.screen = held;
    }
}

fn lock(s: &Shared) -> MutexGuard<'_, Desk> {
    s.lock().unwrap_or_else(|e| e.into_inner())
}
struct Save {
    library: Library,
    progress: Option<(String, Progress)>,
    done: Option<Sender<()>>,
}
enum AudioRequest {
    Open(String, Sender<AudioStatus>),
    Finish(Sender<()>),
}
#[derive(Clone)]
struct Desktop {
    portable: bool,
    shared: Shared,
    mono: Mono,
    audio: Output,
    rack: Arc<Rack>,
    storage: Storage,
    channel: Arc<Mutex<Option<Channel<Notice>>>>,
    notices: Sender<Notice>,
    port: Sender<String>,
    save: Sender<Save>,
    input: Sender<Incoming>,
    output: Sender<AudioRequest>,
}
impl Desktop {
    fn prepare_instrument(&self, which: &Choice) -> Result<(), String> {
        let mut d = lock(&self.shared);
        if let Choice::Midi { name } = which
            && (d.ports.connected.as_ref() == Some(name) || d.library.prefs.device == *name)
        {
            return Err("Этот порт уже выбран для ввода. Укажите другой программный выход.".into());
        }
        let now = self.mono.now();
        if let Some(e) = &mut d.engine
            && e.running
        {
            e.pause(now);
            self.notify(Notice::Tick(e.snapshot(now)));
            self.persist(&d, None)
        }
        // Also stop an audition on the home screen or in a paused lesson.
        self.audio.stop();
        Ok(())
    }
    fn notify(&self, n: Notice) {
        let _ = self.notices.send(n);
    }
    fn persist(&self, desk: &Desk, done: Option<Sender<()>>) {
        let now = self.mono.now();
        let data = desk
            .engine
            .as_ref()
            .map(|e| (e.song.key.clone(), e.bookmark(now)));
        let _ = self.save.send(Save {
            library: desk.library.clone(),
            progress: data,
            done,
        });
    }
    fn close(&self) {
        let (end, done) = unbounded();
        let _ = self.output.send(AudioRequest::Finish(end));
        self.rack.close();
        let _ = done.recv_timeout(Duration::from_millis(900));
        let (tx, rx) = unbounded();
        {
            let d = lock(&self.shared);
            self.persist(&d, Some(tx));
        }
        let _ = rx.recv_timeout(Duration::from_secs(3));
    }
    fn drop_path(&self, path: PathBuf) {
        lock(&self.shared).pending = Some(path);
        self.notify(Notice::Drop)
    }
    fn setup(app: &tauri::App) -> Result<Self, Box<dyn std::error::Error>> {
        let mono = Mono::default();
        let folder = app.path().resource_dir()?;
        let portable = folder.join("Clefbound.portable").is_file();
        let root = if portable {
            folder.join("userdata")
        } else {
            app.path().app_local_data_dir()?
        };
        let storage = Storage(root);
        let mut problem = None;
        let mut library = storage.library().unwrap_or_else(|e| {
            problem = Some(e);
            Library::default()
        });
        library.prefs.validate();
        let pending = std::env::args_os()
            .nth(1)
            .map(PathBuf::from)
            .filter(|p| p.is_file());
        let shared = Arc::new(Mutex::new(Desk {
            engine: None,
            library: library.clone(),
            ports: Ports::default(),
            sound: AudioStatus::default(),
            loading_tone: false,
            undo: vec![],
            pending,
            generation: 0,
            problem,
        }));
        let audio = Output::default();
        audio.configure(&library.prefs);
        let (ntx, nrx) = unbounded();
        let (ptx, prx) = unbounded();
        let (itx, irx) = unbounded();
        let (stx, srx) = unbounded::<Save>();
        let (otx, orx) = unbounded();
        let desk = Self {
            portable,
            rack: Arc::new(Rack::new(storage.0.clone(), mono, audio.clone())),
            shared,
            mono,
            audio,
            storage,
            channel: Arc::default(),
            notices: ntx,
            port: ptx,
            save: stx,
            input: itx.clone(),
            output: otx,
        };
        let ch = desk.channel.clone();
        thread::spawn(move || {
            while let Ok(n) = nrx.recv() {
                let channel = ch.lock().ok().and_then(|c| c.clone());
                if let Some(c) = channel {
                    let _ = c.send(n);
                }
            }
        });
        let audio_desk = desk.clone();
        let mut bank = folder.join("resources/piano.sf2");
        if cfg!(debug_assertions) && !bank.exists() {
            bank = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/piano.sf2")
        }
        thread::spawn(move || audio_desk.audio_loop(bank, orx, library.driver));
        let store = desk.storage.clone();
        let problems = desk.notices.clone();
        thread::spawn(move || {
            while let Ok(job) = srx.recv() {
                if let Err(e) = store.save(&job.library, job.progress.as_ref()) {
                    let _ = problems.send(Notice::Problem(e));
                }
                if let Some(tx) = job.done {
                    let _ = tx.send(());
                }
            }
        });
        #[cfg(feature = "test-input")]
        let listen = std::env::var_os("CLEFBOUND_SIMULATED_ONLY").is_none();
        #[cfg(not(feature = "test-input"))]
        let listen = true;
        if listen {
            devices::watch(mono, itx, prx, library.prefs.device)
        }
        let worker = desk.clone();
        thread::spawn(move || worker.listen(irx));
        Ok(desk)
    }
    fn audio_loop(&self, bank: PathBuf, requests: Receiver<AudioRequest>, mut name: String) {
        let mut reply: Option<Sender<AudioStatus>> = None;
        let mut old_rate = None;
        loop {
            let open = |s: &str| audio::driver::open(&bank, s, self.mono, self.audio.clone());
            let mut next = open(&name);
            if let Err(why) = &next
                && !name.is_empty()
            {
                self.notify(Notice::Problem(format!(
                    "{why} Возвращаем стандартный вывод звука."
                )));
                next = open("");
            }
            let (stream, base) = match next {
                Ok((s, a)) => (Some(s), a),
                Err(err) => (
                    None,
                    AudioStatus {
                        problem: Some(format!("Не удалось запустить звук на ПК. {err}")),
                        ..Default::default()
                    },
                ),
            };
            {
                let mut desk = lock(&self.shared);
                desk.sound = base.clone();
                if desk.library.driver != base.driver {
                    desk.library.driver = base.driver.clone();
                    self.persist(&desk, None);
                }
            }
            self.notify(Notice::Status(base.clone()));
            let status = self.audio.status(base.clone());
            let ready = if let Some(rate) = old_rate {
                self.rack
                    .reconnect(rate, &status, |which| self.prepare_instrument(which))
            } else {
                self.rack
                    .restore(&status, |which| self.prepare_instrument(which))
            };
            if let Err(e) = ready {
                self.notify(Notice::Problem(format!("{e} Включено встроенное пианино.")))
            }
            if let Some(tx) = reply.take() {
                let _ = tx.send(self.audio.status(base.clone()));
            }
            loop {
                match requests.recv_timeout(Duration::from_millis(130)) {
                    Ok(AudioRequest::Finish(tx)) => {
                        drop(stream);
                        let _ = tx.send(());
                        return;
                    }
                    Ok(AudioRequest::Open(driver, tx)) => {
                        name = driver;
                        reply = Some(tx);
                        break;
                    }
                    Err(crossbeam_channel::RecvTimeoutError::Disconnected) => return,
                    Err(_) => (),
                }
                if let Some(msg) = self.rack.watch() {
                    let _ = self.prepare_instrument(&Choice::Builtin);
                    self.notify(Notice::Problem(msg))
                }
                if stream.is_some() && self.audio.status(base.clone()).errors > 0 {
                    name = String::new();
                    self.notify(Notice::Problem(
                        "Выход звука отключился. Урок на паузе, подключаем устройство вывода."
                            .into(),
                    ));
                    break;
                }
            }
            let _ = self.prepare_instrument(&Choice::Builtin);
            self.audio.stop();
            old_rate = Some(base.rate);
            drop(stream);
            self.audio.reset_device(&lock(&self.shared).library.prefs);
        }
    }
    fn listen(&self, rx: Receiver<Incoming>) {
        let mut keys = Presses::default();
        let mut phase = Phase::Paused;
        let mut last_tick = 0.;
        let mut last_save = 0.;
        let mut last_count = 0;
        let mut timeout = 100;
        loop {
            let input = rx.recv_timeout(Duration::from_millis(timeout)).ok();
            let now = self.mono.now();
            let mut desk = lock(&self.shared);
            let loading = self.audio.is_switching();
            if loading != desk.loading_tone {
                desk.loading_tone = loading;
                self.notify(Notice::LoadingTone(loading));
            }
            let mut urgent = !matches!(input, None | Some(Incoming::Wake));
            let mut save = false;
            match input {
                Some(Incoming::Devices(p)) => {
                    if desk.ports.connected.is_some() && desk.ports.connected != p.connected {
                        if let Some(e) = desk.engine.as_mut() {
                            e.pause(now);
                            save = true
                        }
                        // The device change clears both sources, including screen
                        // voices on the home page with MIDI monitoring muted.
                        self.audio.play_input(KeyInput::Reset, true);
                        keys = Presses::default();
                    }
                    desk.ports = p.clone();
                    self.notify(Notice::Devices(p));
                }
                Some(Incoming::Midi(key, stamp)) => {
                    keys.midi(key, stamp, &mut desk, &self.audio);
                    if let KeyInput::On(p, _) = key {
                        self.notify(Notice::Test(p))
                    }
                }
                Some(Incoming::Screen(held, stamp)) => {
                    keys.screen(held, stamp, &mut desk, &self.audio);
                }
                None | Some(Incoming::Wake) => (),
            }
            timeout = 50;
            if urgent && desk.engine.is_none() {
                self.notify(Notice::Keys(keys.held()));
            }
            if let Some(e) = desk.engine.as_mut() {
                let old = e.completed;
                e.tick(now);
                let current = e.phase(now);
                let count = e.snapshot_count(now);
                if e.running {
                    timeout = if current == Phase::Waiting { 100 } else { 2 };
                    if now - last_save >= 4500. {
                        save = true;
                        last_save = now
                    }
                }
                if old != e.completed {
                    if !e.progress.practice.continuous() {
                        self.notify(Notice::Finish {
                            pass: e.pass,
                            report: e.report.take(),
                        });
                        if !e.running || e.progress.practice.mode == Mode::Timed {
                            save = true
                        }
                    }
                    urgent = true
                }
                if urgent
                    || phase != current
                    || count != last_count
                    || (e.running && current != Phase::Waiting && now - last_tick >= 32.)
                {
                    self.notify(Notice::Tick(e.snapshot(now)));
                    phase = current;
                    last_tick = now;
                    last_count = count;
                }
            }
            if save {
                self.persist(&desk, None)
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Boot {
    portable: bool,
    windows: bool,
    development: bool,
    library: Library,
    loading_tone: bool,
    ports: Ports,
    audio: AudioStatus,
    pending: bool,
    problem: Option<String>,
}
#[tauri::command]
fn subscribe(d: State<'_, Desktop>, events: Channel<Notice>) -> Boot {
    let _ = d.input.send(Incoming::Screen(0, d.mono.now()));
    *d.channel.lock().expect("канал") = Some(events);
    let s = lock(&d.shared);
    Boot {
        portable: d.portable,
        windows: cfg!(windows),
        development: cfg!(any(debug_assertions, feature = "test-input")),
        library: s.library.clone(),
        loading_tone: s.loading_tone,
        ports: s.ports.clone(),
        audio: d.audio.status(s.sound.clone()),
        pending: s.pending.is_some(),
        problem: s.problem.clone(),
    }
}
#[tauri::command]
fn screen_keys(keys: Vec<u8>, d: State<'_, Desktop>) -> Result<(), String> {
    let mut held = 0u128;
    for pitch in keys {
        if !(21..=108).contains(&pitch) {
            return Err("Клавиша за пределами клавиатуры.".into());
        }
        held |= 1u128 << pitch;
    }
    d.input
        .send(Incoming::Screen(held, d.mono.now()))
        .map_err(|_| "Ввод недоступен.".into())
}
#[tauri::command]
fn time_now(d: State<'_, Desktop>) -> f64 {
    d.mono.now()
}
#[tauri::command]
fn audio_status(d: State<'_, Desktop>) -> AudioStatus {
    d.audio.status(lock(&d.shared).sound.clone())
}
#[tauri::command]
fn list_drivers() -> Vec<String> {
    audio::driver::names()
}
#[tauri::command]
async fn set_driver(name: String, d: State<'_, Desktop>) -> Result<AudioStatus, String> {
    let d = d.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !name.is_empty() && !audio::driver::names().contains(&name) {
            return Err("Драйвер ASIO не найден.".to_owned());
        }
        let tone = d.rack.status();
        if tone.loading.is_some() || tone.editor_busy || tone.opened {
            return Err("Дождитесь загрузки инструмента и закройте окно VST3.".into());
        }
        let (tx, rx) = unbounded();
        d.output
            .send(AudioRequest::Open(name.clone(), tx))
            .map_err(|_| "Выход звука отключён.")?;
        let status = rx
            .recv_timeout(Duration::from_secs(42))
            .map_err(|_| "Устройство не ответило.")?;
        if let Some(e) = status.problem.clone() {
            return Err(e);
        }
        if status.driver != name {
            return Err(
                "Не удалось открыть выбранное устройство. Используется стандартный звук.".into(),
            );
        }
        Ok(status)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
struct Page {
    source: Source,
    song: Arc<Song>,
    practice: Practice,
    snapshot: Snapshot,
    history: Vec<Summary>,
}
#[cfg(not(windows))]
fn pick_file(
    parent: &tauri::WebviewWindow,
    vst: bool,
    title: &str,
) -> Result<Option<PathBuf>, String> {
    use tauri_plugin_dialog::DialogExt;
    if vst {
        return Err("VST3 requires Windows".into());
    }
    // load_song runs this native dialog on a blocking worker, off the UI thread.
    parent
        .dialog()
        .file()
        .set_parent(parent)
        .set_title(title)
        .add_filter("MIDI", &["mid", "midi"])
        .blocking_pick_file()
        .map(|file| file.into_path().map_err(|e| e.to_string()))
        .transpose()
}
#[cfg(windows)]
fn pick_file(
    parent: &tauri::WebviewWindow,
    vst: bool,
    title: &str,
) -> Result<Option<PathBuf>, String> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows_sys::Win32::UI::Controls::Dialogs::*;
    let owner = parent.hwnd().map_err(|_| "Не найдено окно занятия.")?;
    let filter: Vec<u16> = if vst {
        "VST3 x64 (*.vst3)\0*.vst3\0\0"
    } else {
        "MIDI (*.mid, *.midi)\0*.mid;*.midi\0\0"
    }
    .encode_utf16()
    .collect();
    let title: Vec<u16> = title.encode_utf16().chain([0]).collect();
    let mut buffer = vec![0u16; 32768];
    let mut params = OPENFILENAMEW {
        lStructSize: size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner.0,
        lpstrFilter: filter.as_ptr(),
        nFilterIndex: 1,
        lpstrTitle: title.as_ptr(),
        lpstrFile: buffer.as_mut_ptr(),
        nMaxFile: buffer.len() as u32,
        Flags: OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_FILEMUSTEXIST
            | OFN_PATHMUSTEXIST
            | OFN_HIDEREADONLY
            | OFN_DONTADDTORECENT,
        ..Default::default()
    };
    // SAFETY: the owner window lives across this synchronous modal call. Both
    // strings are terminated and the output capacity is in UTF-16 code units.
    if unsafe { GetOpenFileNameW(&mut params) } == 0 {
        // SAFETY: query this thread's most recent common dialog result.
        let code = unsafe { CommDlgExtendedError() };
        if code == 0 {
            return Ok(None);
        }
        return Err(format!("Окно выбора файла недоступно (код {code})."));
    }
    let end = buffer
        .iter()
        .position(|&w| w == 0)
        .ok_or("Слишком длинный путь к файлу.")?;
    Ok(Some(PathBuf::from(OsString::from_wide(&buffer[..end]))))
}
fn source(
    kind: &str,
    title: &str,
    d: &Desktop,
    parent: &tauri::WebviewWindow,
) -> Result<Option<Source>, String> {
    let path = match kind {
        "demo" => {
            return Ok(Some(Source {
                path: None,
                title: "Две линии".into(),
            }));
        }
        "last" => {
            return lock(&d.shared)
                .library
                .last
                .clone()
                .map(Some)
                .ok_or("Ещё нет сохранённых занятий.".into());
        }
        "drop" => lock(&d.shared).pending.take(),
        "open" => pick_file(parent, false, title)?,
        _ => return Err("Выберите MIDI или упражнение.".into()),
    };
    Ok(path.map(|p| Source {
        title: p
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path: Some(p),
    }))
}
fn bytes(src: &Source) -> Result<Vec<u8>, String> {
    if let Some(path) = &src.path {
        if !matches!(
            path.extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
                .as_str(),
            "mid" | "midi"
        ) {
            return Err("Подходит MIDI с расширением .mid или .midi.".into());
        }
        let info = path
            .metadata()
            .map_err(|_| "Файл недоступен. Если вы его перенесли, выберите «Открыть MIDI».")?;
        if !info.is_file() || info.len() > import::MAX_BYTES as u64 {
            return Err("Выберите файл .mid или .midi размером до 24 МБ.".into());
        }
        fs::read(path).map_err(|e| format!("Не удалось открыть MIDI. {e}"))
    } else {
        Ok(include_bytes!("../resources/coordination.mid").to_vec())
    }
}
#[tauri::command]
async fn load_song(
    kind: String,
    title: Option<String>,
    window: tauri::WebviewWindow,
    d: State<'_, Desktop>,
) -> Result<Option<Page>, String> {
    let d = d.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(src) = source(&kind, title.as_deref().unwrap_or("MIDI"), &d, &window)? else {
            return Ok(None);
        };
        let mut song = import::parse(&bytes(&src)?, src.title.clone())?;
        let mut progress = d.storage.progress(&song.key)?;
        {
            let s = lock(&d.shared);
            if let Some(e) = &s.engine
                && e.song.key == song.key
            {
                progress = e.bookmark(d.mono.now())
            }
        }
        progress.normalize(&song);
        assign(&mut song, &progress.edits);
        let song = Arc::new(song);
        let mut s = lock(&d.shared);
        if s.engine.is_some() {
            d.persist(&s, None)
        }
        s.library.last = Some(src.clone());
        s.undo.clear();
        s.generation += 1;
        let pass = s.generation << 32;
        let engine = Engine::new(
            song.clone(),
            progress,
            s.library.prefs.clone(),
            d.audio.clone(),
            pass,
        );
        let page = Page {
            source: src,
            song,
            practice: engine.progress.practice,
            snapshot: engine.snapshot(d.mono.now()),
            history: engine.progress.history.clone(),
        };
        s.engine = Some(engine);
        d.persist(&s, None);
        Ok(Some(page))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Action {
    Toggle,
    Pause,
    Repeat,
    Seek {
        pos: f64,
        keep: bool,
    },
    Scrub {
        pos: f64,
        play: bool,
    },
    Preview {
        lane: Option<usize>,
    },
    Configure {
        practice: Practice,
    },
    Start {
        practice: Practice,
        pos: f64,
        #[serde(default)]
        bounded: bool,
    },
    Home,
}
#[derive(Serialize)]
struct Reply {
    practice: Practice,
    snapshot: Snapshot,
}
#[tauri::command]
fn act(action: Action, d: State<'_, Desktop>) -> Result<Reply, String> {
    let mut s = lock(&d.shared);
    let e = s.engine.as_mut().ok_or("Сначала откройте пьесу.")?;
    let now = d.mono.now();
    let home = matches!(action, Action::Home);
    match action {
        Action::Toggle => e.toggle(now),
        Action::Pause | Action::Home => e.pause(now),
        Action::Repeat => e.repeat(now),
        Action::Seek { pos, keep } => e.seek(pos, keep, now),
        Action::Scrub { pos, play } => e.scrub(pos, play, now),
        Action::Preview { lane } => e.preview(lane, now),
        Action::Configure { practice } => e.configure(practice, now),
        Action::Start {
            practice,
            pos,
            bounded,
        } => {
            e.seek(pos, false, now);
            e.configure(practice, now);
            if bounded {
                e.repeat(now)
            } else {
                e.toggle(now)
            }
        }
    }
    let reply = Reply {
        practice: e.progress.practice,
        snapshot: e.snapshot(d.mono.now()),
    };
    d.notify(Notice::Tick(reply.snapshot.clone()));
    let _ = d.input.send(Incoming::Wake);
    d.persist(&s, None);
    if home {
        s.engine = None;
        s.undo.clear()
    }
    Ok(reply)
}

#[tauri::command]
fn preferences(mut prefs: Preferences, d: State<'_, Desktop>) -> Result<(), String> {
    prefs.validate();
    if let Choice::Midi { name } = d.rack.current()
        && prefs.device == name
    {
        return Err("Этот порт используется для звука. Выберите другой вход MIDI.".into());
    }
    let mut s = lock(&d.shared);
    if s.library.prefs.device != prefs.device {
        let _ = d.port.send(prefs.device.clone());
    }
    s.library.prefs = prefs.clone();
    if let Some(e) = s.engine.as_mut() {
        e.set_prefs(prefs)
    } else {
        d.audio.configure(&prefs)
    }
    d.persist(&s, None);
    Ok(())
}

#[tauri::command]
fn instrument_status(d: State<'_, Desktop>) -> tone::Status {
    d.rack.status()
}
#[tauri::command]
async fn instruments(d: State<'_, Desktop>) -> Result<tone::catalog::Catalog, String> {
    let current = d.rack.current();
    tauri::async_runtime::spawn_blocking(move || tone::catalog::list(&current))
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn instrument(
    action: String,
    title: Option<String>,
    window: tauri::WebviewWindow,
    d: State<'_, Desktop>,
) -> Result<tone::Status, String> {
    let d = d.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let info = d.audio.status(lock(&d.shared).sound.clone());
        match action.as_str() {
            "cancel" => d.rack.cancel(),
            "editor" | "apply" => {
                d.prepare_instrument(&d.rack.current())?;
                d.rack.editor(if action == "editor" {
                    tone::bridge::OPEN
                } else {
                    tone::bridge::APPLY
                })?;
            }
            "test" => {
                if info.rate == 0 {
                    return Err("Звук недоступен.".to_owned());
                }
                d.prepare_instrument(&d.rack.current())?;
                d.rack.editor(tone::bridge::PREVIEW)?;
                d.audio.audition(d.mono.now())
            }
            _ => {
                let file = if action == "file" {
                    let Some(path) = pick_file(&window, true, title.as_deref().unwrap_or("VST3"))?
                    else {
                        return Ok(d.rack.status());
                    };
                    Some(path)
                } else {
                    None
                };
                let resolve = || match file {
                    Some(path) => Choice::file(path),
                    None => Choice::find(&action),
                };
                let info = d.audio.status(lock(&d.shared).sound.clone());
                d.rack
                    .switch(resolve, &info, false, |which| d.prepare_instrument(which))?;
            }
        }
        Ok(d.rack.status())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Edit {
    Lane { id: usize, part: Part },
    Note { id: usize, part: Part, finger: u8 },
    Range { a: f64, b: f64, part: Part },
    Undo,
}
#[derive(Serialize)]
struct Changes {
    notes: Vec<Note>,
    lanes: Vec<Lane>,
    undo: bool,
    snapshot: Snapshot,
}
#[tauri::command]
async fn edit(request: Edit, d: State<'_, Desktop>) -> Result<Changes, String> {
    let d = d.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (original, mut edits, pass, undo) = {
            let s = lock(&d.shared);
            let e = s.engine.as_ref().ok_or("Нет пьесы.")?;
            if e.running {
                return Err("Для правки поставьте воспроизведение на паузу.".to_string());
            }
            (
                e.song.clone(),
                e.progress.edits.clone(),
                e.pass,
                s.undo.last().cloned(),
            )
        };
        let is_undo = matches!(request, Edit::Undo);
        match request {
            Edit::Lane { id, part } if id < original.lanes.len() => {
                if part == Part::Auto {
                    edits.lanes.remove(&id);
                } else {
                    edits.lanes.insert(id, part);
                }
            }
            Edit::Note { id, part, finger } if id < original.notes.len() && finger <= 5 => {
                if part == Part::Auto && finger == 0 {
                    edits.notes.remove(&id);
                } else {
                    edits.notes.insert(id, Pin { part, finger });
                }
            }
            Edit::Range { a, b, part } => {
                for n in original
                    .notes
                    .iter()
                    .filter(|n| n.start >= a && n.start < b)
                {
                    if part == Part::Auto {
                        edits.notes.remove(&n.id);
                    } else {
                        let pin = edits.notes.entry(n.id).or_default();
                        pin.part = part;
                    }
                }
            }
            Edit::Undo => edits = undo.ok_or("Нет предыдущей правки.")?,
            _ => return Err("Проверьте номер ноты и пальца.".into()),
        }
        let mut song = original.as_ref().clone();
        assign(&mut song, &edits);
        let notes = song
            .notes
            .iter()
            .zip(&original.notes)
            .filter(|(a, b)| {
                a.part != b.part
                    || a.finger != b.finger
                    || a.pinned != b.pinned
                    || a.conflict != b.conflict
                    || a.edited != b.edited
            })
            .map(|(n, _)| n.clone())
            .collect();
        let lanes = song.lanes.clone();
        let mut s = lock(&d.shared);
        let e = s.engine.as_mut().ok_or("Занятие уже закрыто.")?;
        if e.pass != pass || !Arc::ptr_eq(&e.song, &original) {
            return Err("Позиция изменилась. Выберите ноту ещё раз.".into());
        }
        e.song = Arc::new(song);
        let prior = std::mem::replace(&mut e.progress.edits, edits);
        e.seek(e.progress.position, false, d.mono.now());
        let snapshot = e.snapshot(d.mono.now());
        if is_undo {
            s.undo.pop();
        } else {
            if s.undo.len() >= 24 {
                s.undo.remove(0);
            }
            s.undo.push(prior)
        }
        d.persist(&s, None);
        Ok(Changes {
            notes,
            lanes,
            undo: !s.undo.is_empty(),
            snapshot,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(feature = "test-input")]
#[tauri::command]
fn test_snapshot(d: State<'_, Desktop>) -> Option<(Snapshot, f64, Practice)> {
    lock(&d.shared)
        .engine
        .as_ref()
        .map(|e| (e.snapshot(d.mono.now()), e.clock.epoch, e.progress.practice))
}
#[cfg(feature = "test-input")]
#[tauri::command]
fn test_event(data: Vec<u8>, d: State<'_, Desktop>) -> f64 {
    let stamp = d.mono.now();
    if data.is_empty() {
        let _ = d.input.send(Incoming::Devices(Ports::default()));
    } else if data == [1] {
        let _ = d.input.send(Incoming::Devices(Ports {
            names: vec!["Испытательный MIDI".into()],
            connected: Some("Испытательный MIDI".into()),
            problem: None,
        }));
    } else {
        devices::ingest(&d.input, stamp, &data)
    }
    stamp
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(not(windows))]
    let builder = builder.plugin(tauri_plugin_dialog::init());
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Pending::default())
        .setup(|app| {
            app.manage(Desktop::setup(app)?);
            Ok(())
        })
        .on_window_event(|w, event| {
            let d = w.state::<Desktop>();
            match event {
                tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                    if let Some(path) = paths.first() {
                        d.drop_path(path.clone())
                    }
                }
                tauri::WindowEvent::Focused(false) => {
                    let _ = d.input.send(Incoming::Screen(0, d.mono.now()));
                }
                tauri::WindowEvent::CloseRequested { .. } => d.close(),
                _ => (),
            }
        });
    #[cfg(feature = "test-input")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        updates::open_releases,
        updates::check_update,
        updates::install_update,
        subscribe,
        screen_keys,
        time_now,
        audio_status,
        list_drivers,
        set_driver,
        instruments,
        instrument_status,
        instrument,
        load_song,
        act,
        preferences,
        edit,
        test_event,
        test_snapshot
    ]);
    #[cfg(not(feature = "test-input"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        updates::open_releases,
        updates::check_update,
        updates::install_update,
        subscribe,
        screen_keys,
        time_now,
        audio_status,
        list_drivers,
        set_driver,
        instruments,
        instrument_status,
        instrument,
        load_song,
        act,
        preferences,
        edit
    ]);
    builder
        .run(tauri::generate_context!())
        .expect("Не удалось открыть Clefbound");
}
