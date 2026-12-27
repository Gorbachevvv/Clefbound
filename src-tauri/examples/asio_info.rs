//! Inspect (never configure) one named ASIO output driver. No inputs are opened.
#[cfg(not(windows))]
fn main() {
    eprintln!("This diagnostic requires Windows.");
}

#[cfg(windows)]
use maolan_asio::{Driver, com, drivers};
#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let Some(name) = std::env::args().nth(1) else {
        for d in drivers()? {
            println!("{}", d.name)
        }
        return Ok(());
    };
    let guard = com::initialize().map_err(|e| std::io::Error::from_raw_os_error(e.0))?;
    let d = drivers()?
        .into_iter()
        .find(|p| p.name == name)
        .ok_or("Driver not found")?;
    let mut device = Driver::open(&d, &guard)?;
    println!(
        "{}: {} Hz, {:?}, latency {:?}, output count {}",
        device.driver_name(),
        device.sample_rate()?,
        device.buffer_sizes()?,
        device.latencies(),
        device.channels()?.1
    );
    for i in 0..device.channels()?.1.min(2) {
        println!("{:?}", device.channel_info(i, false)?);
    }
    if std::env::args().nth(2).as_deref() == Some("--silent") {
        use std::{
            sync::{
                Arc,
                atomic::{AtomicU64, Ordering::Relaxed},
            },
            time::Duration,
        };
        let cfg = maolan_asio::StreamConfig {
            sample_rate: device.sample_rate()?,
            buffer_size: device.buffer_sizes()?.preferred as usize,
            num_inputs: 0,
            num_outputs: 2,
        };
        let count = Arc::<AtomicU64>::default();
        let ticks = count.clone();
        let mut stream = device.stream(&cfg, move |mut ctx| {
            for ch in 0..ctx.num_outputs() {
                ctx.output(ch).fill(0.);
            }
            ticks.fetch_add(1, Relaxed);
        })?;
        stream.start()?;
        std::thread::sleep(Duration::from_secs(2));
        stream.stop()?;
        println!(
            "{} frames, {} callbacks, flags {}",
            stream.buffer_size,
            count.load(Relaxed),
            stream.take_events()
        );
        assert!(count.load(Relaxed) > 30);
    }
    Ok(())
}
