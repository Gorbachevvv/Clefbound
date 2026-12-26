//! Optional low-latency Windows output. WASAPI via CPAL stays the default.
//! The ASIO owner thread opens only the first stereo pair for playback. It
//! adopts the driver's *current* rate and preferred size, never its inputs.
use super::{AudioStatus, Mixer, Mono, Output, SoundFont, read_bank};
use crate::tone::bridge::FRAMES;
use crossbeam_channel::{Receiver, Sender, bounded};
use maolan_asio::{Driver, StreamConfig, com, drivers, stream::event};
use std::{
    path::Path,
    sync::{Arc, atomic::Ordering::Relaxed},
    thread,
    time::Duration,
};

pub struct Device {
    _standard: Option<cpal::Stream>,
    low: Option<(Sender<()>, thread::JoinHandle<()>)>,
}
impl Drop for Device {
    fn drop(&mut self) {
        if let Some((stop, join)) = self.low.take() {
            let _ = stop.send(());
            let _ = join.join();
        }
    }
}
pub fn names() -> Vec<String> {
    drivers()
        .unwrap_or_default()
        .into_iter()
        .map(|d| d.name)
        .collect()
}
pub fn open(
    bank: &Path,
    name: &str,
    mono: Mono,
    out: Output,
) -> Result<(Device, AudioStatus), String> {
    if name.is_empty() {
        let (play, base) = super::start(bank, mono, out)?;
        return Ok((
            Device {
                _standard: Some(play),
                low: None,
            },
            base,
        ));
    }
    let bank = read_bank(bank)?;
    let (ready, rx) = bounded(1);
    let (shutdown, stop) = bounded(1);
    let name = name.to_owned();
    let join = thread::Builder::new()
        .name("ASIO output".into())
        .spawn(move || {
            if let Err(e) = serve(&name, bank, mono, out, &ready, &stop) {
                let _ = ready.try_send(Err(e));
            }
        })
        .map_err(|_| "Не удалось запустить поток ASIO.")?;
    match rx.recv_timeout(Duration::from_secs(8)) {
        Ok(Ok(base)) => Ok((
            Device {
                _standard: None,
                low: Some((shutdown, join)),
            },
            base,
        )),
        Ok(Err(reason)) => {
            let _ = join.join();
            Err(reason)
        }
        Err(_) => {
            let _ = shutdown.send(());
            Err("Драйвер ASIO не отвечает.".into())
        }
    }
}
fn serve(
    name: &str,
    bank: Arc<SoundFont>,
    mono: Mono,
    out: Output,
    ready: &Sender<Result<AudioStatus, String>>,
    stop: &Receiver<()>,
) -> Result<(), String> {
    let d = drivers()
        .map_err(|_| "Не удалось прочитать список ASIO.")?
        .into_iter()
        .find(|p| p.name == name)
        .ok_or("Драйвер ASIO больше не установлен.")?;
    let guard = com::initialize().map_err(|_| "Не удалось открыть интерфейс ASIO.")?;
    let mut device =
        Driver::open(&d, &guard).map_err(|_| "Драйвер ASIO занят или устройство отключено.")?;
    let rate = device
        .sample_rate()
        .map_err(|_| "Драйвер не сообщил частоту звука.")?;
    let frames = device
        .buffer_sizes()
        .map_err(|_| "Неизвестен размер буфера ASIO.")?
        .preferred as usize;
    let outputs = device.channels().map_err(|_| "Нет выходов ASIO.")?.1;
    if !(16000.0..=192000.0).contains(&rate) || !(16..=FRAMES).contains(&frames) || outputs < 1 {
        return Err("Не поддерживаются частота или размер буфера устройства.".into());
    }
    let channels = outputs.min(2) as usize;
    let report = device
        .latencies()
        .ok()
        .map_or((2 * frames) as i32, |(_, n)| n);
    let latency = 1000. * report.clamp(0, rate as i32 / 2) as f64 / rate;
    let cfg = StreamConfig {
        sample_rate: rate,
        buffer_size: frames,
        num_inputs: 0,
        num_outputs: channels,
    };
    let mut buffer = vec![0f32; frames * channels];
    let mut mixer = Mixer::new(out.clone(), rate as u32, bank)?;
    let stats = out.stats.clone();
    let mut stream = device
        .stream(&cfg, move |mut ctx| {
            if ctx.frames() != frames {
                for ch in 0..ctx.num_outputs() {
                    ctx.output(ch).fill(0.);
                }
                stats.errors.fetch_add(1, Relaxed);
                return;
            }
            mixer.render(&mut buffer, channels, mono.now(), latency);
            for ch in 0..channels {
                for (dest, frame) in ctx.output(ch).iter_mut().zip(buffer.chunks_exact(channels)) {
                    *dest = frame[ch];
                }
            }
        })
        .map_err(
            |_| "Не удалось открыть выходы ASIO 1–2. Возможно, устройство уже используется.",
        )?;
    if stream.buffer_size != frames {
        return Err("Размер буфера ASIO изменился.".into());
    }
    if !matches!(stop.try_recv(), Err(crossbeam_channel::TryRecvError::Empty)) {
        return Ok(());
    }
    stream
        .start()
        .map_err(|_| "Драйвер ASIO не начал воспроизведение.")?;
    let _ = ready.send(Ok(AudioStatus {
        device: format!(
            "{} · выход {}",
            name,
            if channels == 2 { "1–2" } else { "1" }
        ),
        driver: name.to_owned(),
        rate: rate as u32,
        frames: frames as u64,
        latency,
        ..Default::default()
    }));
    let mut count = 0;
    let mut stale = 0;
    while let Err(crossbeam_channel::RecvTimeoutError::Timeout) =
        stop.recv_timeout(Duration::from_millis(100))
    {
        let flags = stream.take_events();
        if flags & (event::RESYNC_REQUESTED | event::OVERLOAD) != 0 {
            out.stats.xruns.fetch_add(1, Relaxed);
        }
        let total = out.stats.callbacks.load(Relaxed);
        if count == total {
            stale += 1
        } else {
            stale = 0
        }
        count = total;
        if stale >= 12
            || flags
                & (event::RESET_REQUESTED | event::BUFFER_SIZE_CHANGED | event::SAMPLE_RATE_CHANGED)
                != 0
        {
            out.stats.errors.fetch_add(1, Relaxed);
            break;
        }
    }
    let _ = stream.stop();
    Ok(())
}
