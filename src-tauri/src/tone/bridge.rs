//! Wait-free, one-writer/one-reader blocks for the optional instrument.
//! No audio crosses Tauri. A VST child receives *unnamed* handles, duplicated
//! into that process only. The MIDI worker uses the same queue in-process.
use std::sync::atomic::{
    AtomicU8, AtomicU32, AtomicU64,
    Ordering::{Acquire, Relaxed, Release},
};
#[cfg(windows)]
pub use win::{Handles, Link};
#[cfg(windows)]
mod win {
    use super::*;
    use serde::{Deserialize, Serialize};
    use std::{
        io,
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
        process::Child,
        ptr::{self, NonNull},
    };
    use windows_sys::Win32::{
        Foundation::{
            DUPLICATE_SAME_ACCESS, DuplicateHandle, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
        },
        System::{Memory::*, Threading::*},
    };

    #[derive(Serialize, Deserialize)]
    pub struct Handles {
        map: usize,
        wake: usize,
        parent: usize,
    }
    pub struct Link {
        map: OwnedHandle,
        wake: OwnedHandle,
        parent: Option<OwnedHandle>,
        view: NonNull<Memory>,
        pub vst: bool,
    }
    // SAFETY: shared pages contain atomics only. The mapping is stable and owned
    // until the last Arc is dropped. Windows events and mapping handles are agile.
    unsafe impl Send for Link {}
    unsafe impl Sync for Link {}
    fn own(h: HANDLE) -> io::Result<OwnedHandle> {
        if h.is_null() || h == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: caller transfers a new kernel handle or a DuplicateHandle copy.
        Ok(unsafe { OwnedHandle::from_raw_handle(h) })
    }
    impl Link {
        pub fn create(vst: bool) -> io::Result<Self> {
            // SAFETY: anonymous, page-file backed (zeroed, valid atomic storage).
            unsafe {
                let map = own(CreateFileMappingW(
                    INVALID_HANDLE_VALUE,
                    ptr::null(),
                    PAGE_READWRITE,
                    0,
                    size_of::<Memory>() as u32,
                    ptr::null(),
                ))?;
                let wake = own(CreateEventW(ptr::null(), 0, 0, ptr::null()))?;
                Self::open(map, wake, None, vst)
            }
        }
        pub fn child(&self, child: &Child) -> io::Result<Handles> {
            let duplicate = |h: HANDLE, access| -> io::Result<usize> {
                let mut other = ptr::null_mut();
                // SAFETY: the target is our own new process blocked on its stdin.
                let ok = unsafe {
                    DuplicateHandle(
                        GetCurrentProcess(),
                        h,
                        child.as_raw_handle(),
                        &mut other,
                        access,
                        0,
                        if access == 0 {
                            DUPLICATE_SAME_ACCESS
                        } else {
                            0
                        },
                    )
                };
                if ok == 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(other as usize)
                }
            };
            Ok(Handles {
                map: duplicate(self.map.as_raw_handle(), 0)?,
                wake: duplicate(self.wake.as_raw_handle(), 0)?,
                parent: duplicate(unsafe { GetCurrentProcess() }, PROCESS_SYNCHRONIZE)?,
            })
        }
        pub fn receive(h: Handles) -> io::Result<Self> {
            Self::open(
                own(h.map as HANDLE)?,
                own(h.wake as HANDLE)?,
                Some(own(h.parent as HANDLE)?),
                true,
            )
        }
        fn open(
            map: OwnedHandle,
            wake: OwnedHandle,
            parent: Option<OwnedHandle>,
            vst: bool,
        ) -> io::Result<Self> {
            // SAFETY: requesting the full struct size makes the OS reject short
            // mappings. View bases are page aligned. Link::drop unmaps exactly once.
            let view = unsafe {
                MapViewOfFile(
                    map.as_raw_handle(),
                    FILE_MAP_ALL_ACCESS,
                    0,
                    0,
                    size_of::<Memory>(),
                )
            };
            let view =
                NonNull::new(view.Value.cast::<Memory>()).ok_or_else(io::Error::last_os_error)?;
            Ok(Self {
                map,
                wake,
                parent,
                view,
                vst,
            })
        }
        pub fn mem(&self) -> &Memory {
            // SAFETY: see open. Only atomics are accessed via this shared borrow.
            unsafe { self.view.as_ref() }
        }
        pub fn wait(&self, ms: u32) {
            unsafe {
                WaitForSingleObject(self.wake.as_raw_handle(), ms);
            }
        }
        pub fn done(&self) -> bool {
            let m = self.mem();
            m.exit.load(Acquire) != 0
                || m.failed.load(Acquire) != 0
                || self.parent.as_ref().is_some_and(
                    |p| unsafe { WaitForSingleObject(p.as_raw_handle(), 0) } == WAIT_OBJECT_0,
                )
        }
        pub fn close(&self) {
            self.mem().exit.store(1, Release);
            self.signal()
        }
        pub(super) fn signal(&self) {
            unsafe {
                SetEvent(self.wake.as_raw_handle());
            }
        }
    }
    impl Drop for Link {
        fn drop(&mut self) {
            unsafe {
                UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS {
                    Value: self.view.as_ptr().cast(),
                });
            }
        }
    }
}
pub const FRAMES: usize = 8192;
pub const CAP: usize = 1024;
pub const SLOTS: usize = 16;
pub const NOTE: u8 = 0;
pub const PEDAL: u8 = 1;
pub const CLEAR: u8 = 2;
pub const ALL: u8 = 3;
// One outstanding editor command. The UI thread acknowledges it by
// publishing IDLE only after the view and all three voices are up to date.
pub const IDLE: u32 = 0;
pub const OPEN: u32 = 1;
pub const APPLY: u32 = 2;
pub const PREVIEW: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Event {
    pub frame: u16,
    pub bus: u8,
    pub kind: u8,
    pub key: u8,
    pub value: u8,
}
impl Event {
    fn pack(self) -> u64 {
        let [a, b] = self.frame.to_le_bytes();
        u64::from_le_bytes([a, b, self.bus, self.kind, self.key, self.value, 0, 0])
    }
    fn unpack(raw: u64) -> Self {
        let [a, b, bus, kind, key, value, ..] = raw.to_le_bytes();
        Self {
            frame: u16::from_le_bytes([a, b]),
            bus,
            kind,
            key,
            value,
        }
    }
}
pub struct Request<'a> {
    pub frames: usize,
    pub target_ms: f64,
    pub gains: [f32; 3],
    pub events: &'a [Event],
    pub audible: u32,
}
#[repr(C, align(64))]
pub struct Block {
    frames: AtomicU32,
    target: AtomicU64,
    gains: [AtomicU32; 3],
    count: AtomicU32,
    mask: AtomicU32,
    events: [AtomicU64; CAP],
    samples: [AtomicU32; FRAMES * 2],
}
impl Block {
    pub fn len(&self) -> usize {
        (self.frames.load(Relaxed) as usize).min(FRAMES)
    }
    pub fn gain(&self, bus: usize) -> f32 {
        f32::from_bits(self.gains[bus].load(Relaxed))
    }
    #[cfg(any(windows, test))]
    pub fn mask(&self) -> u32 {
        self.mask.load(Relaxed)
    }
    pub fn target(&self) -> f64 {
        f64::from_bits(self.target.load(Relaxed))
    }
    pub fn events(&self) -> impl Iterator<Item = Event> + '_ {
        self.events
            .iter()
            .take(self.count.load(Relaxed) as usize)
            .map(|ev| Event::unpack(ev.load(Relaxed)))
    }
    #[cfg(any(windows, test))]
    pub fn return_pcm(&self, data: &[f32]) {
        for (dst, s) in self.samples.iter().zip(data) {
            dst.store(s.to_bits(), Relaxed)
        }
    }
}

#[repr(C)]
pub struct Memory {
    pub sent: AtomicU64,
    pub processed: AtomicU64,
    pub ready: AtomicU32,
    pub exit: AtomicU32,
    pub failed: AtomicU32,
    pub editor: AtomicU32,
    pub opened: AtomicU32,
    pub editor_error: AtomicU32,
    pub has_editor: AtomicU32,
    pub latency: AtomicU32,
    pub pedal: AtomicU32,
    pub saved: AtomicU32,
    pub peak: AtomicU32,
    pub last_peak: AtomicU32,
    pub dropouts: AtomicU64,
    pub render_us: AtomicU32,
    pub last_audio: AtomicU64,
    pub attacks: [AtomicU64; 3],
    pub releases: [AtomicU64; 3],
    pub pedals: AtomicU64,
    pub held: AtomicU32,
    pub state_error: AtomicU32,
    info: [AtomicU8; 768],
    slots: [Block; SLOTS],
}
impl Memory {
    pub fn message(&self, text: &str) {
        for (i, &b) in text.as_bytes().iter().take(self.info.len() - 1).enumerate() {
            self.info[i].store(b, Relaxed)
        }
        self.info[text.len().min(self.info.len() - 1)].store(0, Release);
    }
    pub fn description(&self) -> String {
        let bytes: Vec<_> = self
            .info
            .iter()
            .map(|b| b.load(Acquire))
            .take_while(|&b| b != 0)
            .collect();
        String::from_utf8_lossy(&bytes).into_owned()
    }
    pub fn fault(&self, why: &str) {
        self.message(why);
        self.failed.store(1, Release)
    }
    pub fn next(&self) -> Option<(u64, &Block)> {
        let prev = self.processed.load(Relaxed);
        if self.sent.load(Acquire) <= prev {
            return None;
        }
        Some((prev + 1, &self.slots[prev as usize % SLOTS]))
    }
    pub fn finish(&self, n: u64) {
        self.processed.store(n, Release)
    }
    pub fn record(&self, bus: usize, event: Event) {
        match event.kind {
            NOTE if event.value > 0 => self.attacks[bus].fetch_add(1, Relaxed),
            NOTE => self.releases[bus].fetch_add(1, Relaxed),
            PEDAL => self.pedals.fetch_add(1, Relaxed),
            _ => 0,
        };
    }
}

// Virtual MIDI lives in-process. Use the same bounded queue as the Windows
// bridge, with one wake token for the MIDI worker and no process handles.
#[cfg(not(windows))]
pub struct Link {
    memory: Box<Memory>,
    worker: std::sync::OnceLock<std::thread::Thread>,
    pub vst: bool,
}
#[cfg(not(windows))]
impl Link {
    pub fn create(vst: bool) -> std::io::Result<Self> {
        // SAFETY: Memory contains only atomic integers. Zero is a valid
        // initial value for every field. Allocate directly on the heap.
        let memory = unsafe { Box::<Memory>::new_zeroed().assume_init() };
        Ok(Self {
            memory,
            worker: Default::default(),
            vst,
        })
    }
    pub fn mem(&self) -> &Memory {
        &self.memory
    }
    pub fn wait(&self, ms: u32) {
        self.worker.get_or_init(std::thread::current);
        if !self.done() && self.memory.next().is_none() {
            std::thread::park_timeout(std::time::Duration::from_millis(ms.into()));
        }
    }
    fn signal(&self) {
        if let Some(thread) = self.worker.get() {
            thread.unpark()
        }
    }
    pub fn done(&self) -> bool {
        self.memory.exit.load(Acquire) != 0 || self.memory.failed.load(Acquire) != 0
    }
    pub fn close(&self) {
        self.memory.exit.store(1, Release);
        self.signal()
    }
}
impl Link {
    // Producer only, on the audio thread. It never waits for a slot, plug-in or lock.
    pub fn send(&self, block: Request<'_>) -> Option<u64> {
        let m = self.mem();
        let sent = m.sent.load(Relaxed);
        if sent.saturating_sub(m.processed.load(Acquire)) >= SLOTS as u64
            || block.frames > FRAMES
            || block.events.len() > CAP
        {
            m.failed.store(2, Release);
            return None;
        }
        let b = &m.slots[sent as usize % SLOTS];
        b.frames.store(block.frames as u32, Relaxed);
        b.mask.store(block.audible, Relaxed);
        b.target.store(block.target_ms.to_bits(), Relaxed);
        for (v, g) in b.gains.iter().zip(block.gains) {
            v.store(g.to_bits(), Relaxed);
        }
        b.count.store(block.events.len() as u32, Relaxed);
        for (w, e) in b.events.iter().zip(block.events) {
            w.store(e.pack(), Relaxed);
        }
        m.sent.store(sent + 1, Release);
        self.signal();
        Some(sent + 1)
    }
    pub fn read(&self, id: u64, stereo: &mut [f32]) -> bool {
        let m = self.mem();
        if m.processed.load(Acquire) < id {
            return false;
        }
        let b = &m.slots[(id - 1) as usize % SLOTS];
        if b.len() * 2 != stereo.len() {
            return false;
        }
        for (dst, v) in stereo.iter_mut().zip(&b.samples) {
            let sample = f32::from_bits(v.load(Relaxed));
            *dst = if sample.is_finite() {
                sample.clamp(-4., 4.)
            } else {
                0.
            };
        }
        true
    }
}
