pub mod audio;
mod desktop;
pub mod devices;
pub mod engine;
pub mod fingering;
pub mod import;
pub mod model;
pub mod score;
pub mod session;
pub mod store;
mod tone;
pub fn run() {
    #[cfg(windows)]
    if std::env::args_os()
        .nth(1)
        .is_some_and(|s| s == tone::vst::ARG)
    {
        tone::vst::child();
        return;
    }
    desktop::run();
}
