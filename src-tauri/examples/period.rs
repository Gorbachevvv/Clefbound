//! Check the default Windows shared-mode endpoint. No setting changes.
#[cfg(not(windows))]
fn main() {
    eprintln!("This diagnostic requires Windows.");
}

#[cfg(windows)]
use windows::{
    Win32::{Media::Audio::*, System::Com::*},
    core::Result,
};
#[cfg(windows)]
fn main() -> Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let d = e.GetDefaultAudioEndpoint(eRender, eConsole)?;
        let a: IAudioClient3 = d.Activate(CLSCTX_ALL, None)?;
        let f = a.GetMixFormat()?;
        let (hz, ch, bits, kind) = (
            (*f).nSamplesPerSec,
            (*f).nChannels,
            (*f).wBitsPerSample,
            (*f).wFormatTag,
        );
        let (mut def, mut unit, mut min, mut max) = (0, 0, 0, 0);
        a.GetSharedModeEnginePeriod(f, &mut def, &mut unit, &mut min, &mut max)?;
        println!(
            "mix {hz}Hz, {ch}ch, {bits}bit format {kind}. Default {def} frames, multiple {unit}, min {min}, max {max}"
        );
        for n in [def, min] {
            let client: IAudioClient3 = d.Activate(CLSCTX_ALL, None)?;
            match client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, n, f, None)
            {
                Ok(_) => println!(
                    "period {} frames => ring {}, stream {} ms",
                    n,
                    client.GetBufferSize()?,
                    client.GetStreamLatency()? as f64 / 1e4
                ),
                Err(err) => println!("{err}"),
            }
        }
        for (i, prefill) in [def, def * 2].into_iter().enumerate() {
            use std::{ptr, time::Instant};
            use windows_sys::Win32::{
                Foundation::CloseHandle,
                System::Threading::{CreateEventW, WaitForSingleObject},
            };
            let client: IAudioClient3 = d.Activate(CLSCTX_ALL, None)?;
            client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, def, f, None)?;
            let signal = CreateEventW(ptr::null(), 0, 0, ptr::null());
            assert!(!signal.is_null());
            client.SetEventHandle(windows::Win32::Foundation::HANDLE(signal))?;
            let r: IAudioRenderClient = client.GetService()?;
            let c: IAudioClock = client.GetService()?;
            let freq = c.GetFrequency()?;
            let size = client.GetBufferSize()?;
            let mut rows = Vec::with_capacity(150);
            let mut written = prefill;
            r.GetBuffer(prefill)?;
            r.ReleaseBuffer(prefill, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)?;
            let t = Instant::now();
            client.Start()?;
            for j in 0..135 {
                if WaitForSingleObject(signal, 200) != 0 {
                    break;
                }
                let pad = client.GetCurrentPadding()?;
                let mut pos = 0;
                let mut pc = 0;
                c.GetPosition(&mut pos, Some(&mut pc))?;
                let dt = written as f64 / hz as f64 - pos as f64 / freq as f64;
                rows.push((j, t.elapsed().as_micros(), pad, dt * 1e3));
                if (i == 0 && pad >= def) || size - pad < def {
                    continue;
                }
                r.GetBuffer(def)?;
                r.ReleaseBuffer(def, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)?;
                written += def;
            }
            client.Stop()?;
            CloseHandle(signal);
            println!(
                "{prefill} prefill. (event, elapsed_us, queued_frames, stream_clock_offset_ms)"
            );
            for (j, us, pad, lag) in rows
                .iter()
                .filter(|r| r.0 < 7 || r.0 % 20 == 0 || r.0 >= 130)
            {
                println!("{j} {us} {pad} {lag:.3}")
            }
        }
        CoTaskMemFree(Some(f.cast()));
    }
    Ok(())
}
