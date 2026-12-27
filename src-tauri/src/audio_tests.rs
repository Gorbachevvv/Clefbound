//! Offline render tests use the exact bundled bank and WASAPI mixer. The
//! sample timestamps are controlled, without playing audio over the desktop.
use super::*;
use crate::{
    engine::{Engine, Phase},
    fingering::assign,
    import::parse,
};
use std::sync::OnceLock;

fn mixer() -> Mixer {
    mixer_at(48_000)
}
fn mixer_at(rate: u32) -> Mixer {
    static BANK: OnceLock<Arc<SoundFont>> = OnceLock::new();
    let piano = BANK.get_or_init(|| {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/piano.sf2");
        let mut reader = BufReader::new(File::open(path).unwrap());
        Arc::new(SoundFont::new(&mut reader).unwrap())
    });
    Mixer::new(Output::default(), rate, piano.clone()).unwrap()
}
fn lesson() -> Arc<Song> {
    let mut song = parse(
        include_bytes!("../resources/coordination.mid"),
        "Две линии".into(),
    )
    .unwrap();
    assign(&mut song, &Edits::default());
    Arc::new(song)
}
fn block(s: &mut Mixer, t: f64) -> f32 {
    // Exactly 10 ms in stereo, identical to the device's observed period.
    let mut data = [0f32; 960];
    s.render(&mut data, 2, t, 0.);
    assert!(data.iter().all(|v| v.is_finite() && v.abs() <= 1.));
    data.iter().map(|x| x.abs()).fold(0., f32::max)
}
fn span(s: &mut Mixer, at: u32, blocks: u32) -> f32 {
    (0..blocks)
        .map(|i| block(s, f64::from(at + i * 10)))
        .fold(0., f32::max)
}
/// Sample-domain timing only. Each note starts at a different sub-block phase
/// to include both the mixer quantization and the recorded piano attack.
#[test]
fn all_88_keys_sound_after_the_compensated_deadline() {
    for rate in [48_000, 96_000] {
        let per_ms = rate as usize / 1000;
        let mut m = mixer_at(rate);
        for velocity in [56, 103] {
            let mut deltas = Vec::new();
            for key in 21..=108 {
                let expected = 8 * per_ms + usize::from(key) % BLOCK;
                let plan = Plan {
                    events: vec![Event {
                        at: 0.,
                        bus: 0,
                        key,
                        vel: velocity,
                        id: 1,
                    }],
                    ..Default::default()
                };
                let clock = Clock {
                    epoch: 100. + expected as f64 / per_ms as f64,
                    rate: 1.,
                    limit: 500.,
                    ..Default::default()
                };
                m.out.start(clock, Arc::new(plan));
                m.next_sample = 0.;
                let mut data = vec![0f32; per_ms * 2 * 50];
                for (i, section) in data.chunks_mut(per_ms * 2 * 10).enumerate() {
                    m.render(section, 2, 60. + 10. * i as f64, 40.);
                }
                let first = data
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .position(|pair| pair[0].abs().max(pair[1].abs()) > 0.0001)
                    .unwrap_or_else(|| panic!("key {key} did not sound at {velocity}"));
                assert!(
                    first >= expected,
                    "early onset for {key}, {first} < {expected}"
                );
                deltas.push((first - expected, key));
                m.out.stop();
                let mut clear = [0f32; 96];
                m.render(&mut clear, 2, 110., 40.);
                assert!(clear.iter().all(|&x| x == 0.));
            }
            deltas.sort_unstable();
            let ms = |i: usize| deltas[i].0 as f64 / per_ms as f64;
            println!(
                "{rate} Hz, v={velocity}: {} keys, onset ms min={:.3} median={:.3} p95={:.3} max={:.3} (key {})",
                deltas.len(),
                ms(0),
                ms(43),
                ms(83),
                ms(87),
                deltas[87].1
            );
            assert!(ms(83) < 12. && ms(87) < 25.);
        }
    }
}
#[test]
fn screen_keyboard_plays_without_midi_echo_and_respects_live_gain() {
    let mut m = mixer();
    let out = m.out.clone();
    let down = KeyInput::On(61, 84);
    out.input(down);
    assert_eq!(span(&mut m, 0, 7), 0.);
    out.play_input(down, true);
    assert!(span(&mut m, 70, 10) > 0.001);
    out.configure(&Preferences::default());
    assert!(span(&mut m, 170, 12) > 0.0001);
    out.play_input(KeyInput::Off(61), true);
    span(&mut m, 290, 300);
    assert!(span(&mut m, 3290, 10) < 0.00001);
    out.configure(&Preferences {
        live: 0.,
        ..Default::default()
    });
    out.play_input(down, true);
    assert_eq!(span(&mut m, 3390, 10), 0.);
}

#[test]
fn live_monitor_and_pedal_are_independent() {
    let mut m = mixer();
    let output = m.out.clone();
    let play = KeyInput::On(60, 106);
    output.input(play);
    assert_eq!(span(&mut m, 0, 9), 0.);
    let listen = Preferences {
        monitor: true,
        ..Default::default()
    };
    output.configure(&listen);
    output.input(play);
    assert!(span(&mut m, 90, 8) > 0.001);
    output.input(KeyInput::Pedal(true));
    output.input(KeyInput::Off(60));
    span(&mut m, 170, 75);
    assert!(span(&mut m, 920, 12) > 0.0001);
    output.input(KeyInput::Pedal(false));
    span(&mut m, 1040, 280);
    assert!(span(&mut m, 3840, 10) < 0.00001);
    output.input(play);
    assert!(span(&mut m, 3940, 5) > 0.001);
    output.configure(&Preferences::default());
    assert_eq!(span(&mut m, 3990, 16), 0.);
    output.configure(&listen);
    assert_eq!(span(&mut m, 4150, 6), 0.);
    output.input(play);
    assert!(span(&mut m, 4210, 5) > 0.001);
    output.input(KeyInput::Reset);
    assert_eq!(span(&mut m, 4260, 6), 0.);
}
#[test]
fn clock_is_compensated_and_buses_are_distinct() {
    let mut m = mixer();
    let out = m.out.clone();
    let song = lesson();
    let c = Clock {
        start: 0.,
        epoch: 100.,
        rate: 1.,
        limit: 600.,
        count: 0,
        beat: 750.,
    };
    let opts = Practice {
        mode: Mode::Study,
        hand: Part::Right,
        ..Default::default()
    };
    let p = Plan::from_song(&song, opts, 0., 600.);
    assert!(p.events.iter().all(|e| e.bus == 1 || e.bus == 3));
    assert!(p.events.iter().any(|e| e.key == 48));
    assert!(!p.events.iter().any(|e| e.key == 63));
    out.start(c, Arc::new(p));
    out.configure(&Preferences {
        backing: 0.,
        ..Default::default()
    });
    assert_eq!(span(&mut m, 0, 20), 0.);
    out.configure(&Preferences {
        sample: 0.,
        monitor: false,
        ..Default::default()
    });
    assert!(span(&mut m, 200, 7) > 0.0001);
    out.stop();
    assert_eq!(span(&mut m, 270, 5), 0.);
    let p = Plan::from_song(&song, Practice::default(), 0., 600.);
    out.start(Clock { epoch: 400., ..c }, Arc::new(p));
    out.configure(&Preferences {
        audio_offset: 30.,
        ..Default::default()
    });
    let mut data = [0f32; 960];
    m.next_sample = 0.;
    // The block calculated at 390 ms will begin at 430 ms on this fake DAC.
    for t in (320..390).step_by(10) {
        m.render(&mut data, 2, t as f64, 40.);
        assert_eq!(m.cursor, 0);
        assert!(data.iter().all(|&x| x == 0.));
    }
    m.render(&mut data, 2, 390., 40.);
    assert!(m.cursor >= 4);
    assert!(data.iter().any(|x| x.abs() > 1e-5));
}
#[test]
fn studio_resumes_pedal_tails_and_gates_future_attacks() {
    let mut m = mixer();
    let out = m.out.clone();
    let song = lesson();
    let note = song.notes.iter().find(|n| n.tail > n.end + 5.).unwrap();
    let start = (note.end + note.tail) * 0.5;
    let p = Plan::from_song(&song, Practice::default(), start, song.duration);
    assert!(p.prime.iter().any(|e| e.id == note.id + 1));
    assert!(
        p.events
            .iter()
            .any(|e| e.id == note.id + 1 && e.vel == 0 && e.at == note.tail)
    );
    let c = Clock {
        start,
        epoch: 10.,
        rate: 1.,
        limit: start,
        count: 0,
        beat: 750.,
    };
    out.start(c, Arc::new(p));
    assert!(span(&mut m, 0, 6) > 0.0001);
    let waiting = m.cursor;
    span(&mut m, 60, 125);
    assert_eq!(m.cursor, waiting);
    assert!(m.released);
    out.shift(Clock {
        epoch: 1310.,
        limit: song.duration,
        ..c
    });
    assert!(span(&mut m, 1310, 161) > 0.001);
    assert!(m.cursor > waiting);
    out.stop();
    assert_eq!(span(&mut m, 2920, 20), 0.);
}
#[test]
fn continuous_render_through_24_loops_and_stop() {
    let mut m = mixer();
    let p = Preferences {
        monitor: true,
        loop_count: 0,
        ..Default::default()
    };
    let mut e = Engine::new(
        lesson(),
        Progress {
            practice: Practice {
                b: 140.,
                speed: 100.,
                looping: true,
                ..Default::default()
            },
            ..Default::default()
        },
        p,
        m.out.clone(),
        1,
    );
    e.toggle(0.);
    let mut t = 0.;
    let mut sounding = 0;
    let mut cycles = 0;
    loop {
        e.tick(t);
        if cycles != e.completed {
            assert!(sounding > 8);
            assert!(!e.snapshot(t).pedal);
            assert!(e.snapshot(t).held.is_empty());
            cycles = e.completed;
            sounding = 0;
            if cycles >= 24 {
                break;
            }
        }
        if sounding == 3 {
            e.input(KeyInput::Pedal(true), t);
            e.input(KeyInput::On(76, 80), t);
        }
        if block(&mut m, t) > 0.0001 {
            sounding += 1
        }
        t += 10.;
        assert!(t < 6000.);
    }
    e.pause(t);
    assert_eq!(e.phase(t), Phase::Paused);
    assert_eq!(block(&mut m, t), 0.);
    assert_eq!(span(&mut m, t as u32 + 10, 100), 0.);
    assert!(m.plan.is_none());
    assert_eq!(m.last, [[0; 128]; 2]);
    let status = m.out.status(AudioStatus::default());
    assert_eq!((status.queue_full, status.gaps), (0, 0));
}
#[test]
fn loop_follows_the_sample_clock_without_a_ui_or_per_pass_latency() {
    let mut m = mixer();
    let p = Preferences {
        loop_count: 0,
        ..Default::default()
    };
    let mut e = Engine::new(
        lesson(),
        Progress {
            practice: Practice {
                b: 20.,
                speed: 100.,
                looping: true,
                ..Default::default()
            },
            ..Default::default()
        },
        p,
        m.out.clone(),
        1,
    );
    e.toggle(0.);
    let first = e.clock.epoch;
    assert!(first > 0.);
    // The host is busy for a second. Only the audio callback runs.
    for i in 0..50 {
        assert!(span(&mut m, i * 20, 2) > 1e-6);
        assert_eq!(m.clock.epoch, first + 20. * i as f64);
        assert!(m.last[0][48] > 0);
    }
    e.tick(first + 1004.);
    assert_eq!(e.completed, 50);
    assert_eq!(e.pos(first + 1004.), 4.);
    assert!(block(&mut m, 1000.) > 1e-6);
    assert!(block(&mut m, 1010.) > 1e-6);
    assert_eq!(m.clock.epoch, e.clock.epoch);
    e.pause(first + 1010.);
    assert_eq!(block(&mut m, 1030.), 0.);
}
#[test]
fn resumed_loop_repeats_from_a_and_counts_at_selected_speed() {
    let mut m = mixer();
    let opts = Practice {
        speed: 50.,
        a: 750.,
        b: 1550.,
        looping: true,
        ..Default::default()
    };
    let p = Preferences {
        loop_count: 1,
        ..Default::default()
    };
    let mut e = Engine::new(
        lesson(),
        Progress {
            position: 1250.,
            practice: opts,
            ..Default::default()
        },
        p,
        m.out.clone(),
        1,
    );
    e.toggle(0.);
    let first = e.clock.epoch;
    span(&mut m, 0, 3);
    assert!(m.last[0][65] > 0 && m.last[0][48] > 0);
    span(&mut m, 30, 61);
    e.tick(first + 615.);
    assert_eq!(e.completed, 1);
    assert_eq!(e.phase(first + 615.), Phase::Count);
    assert_eq!(m.last, [[0; 128]; 2]);
    assert_eq!(e.clock.epoch, first + 600. + 1500.);
    assert_eq!(m.clock.epoch, e.clock.epoch);
    assert_eq!(e.clock.start, 750.);
    assert!(span(&mut m, 640, 6) > 0.);
    assert_eq!(span(&mut m, 700, 140), 0.);
    assert!(span(&mut m, 2100, 10) > 1e-5);
    assert!(m.last[0][65] > 0 && m.last[0][48] > 0);
}
#[test]
fn count_clicks_and_metronome_are_controlled_separately() {
    let mut m = mixer();
    let out = m.out.clone();
    let song = lesson();
    let p = Plan::from_song(
        &song,
        Practice {
            mode: Mode::Timed,
            ..Default::default()
        },
        0.,
        1800.,
    );
    out.start(
        Clock {
            start: 0.,
            epoch: 750.,
            rate: 1.,
            limit: 1800.,
            count: 1,
            beat: 750.,
        },
        Arc::new(p),
    );
    assert!(span(&mut m, 0, 5) > 0.001);
    assert_eq!(span(&mut m, 50, 145), 0.);
    out.metronome(true);
    assert!(span(&mut m, 1500, 5) > 0.001);
    out.metronome(false);
    assert_eq!(span(&mut m, 1550, 75), 0.);
}

#[test]
fn plugin_bus_uses_the_compensated_sample_position_and_resets_pending_frames() {
    use crate::tone::bridge::{CLEAR, NOTE, PEDAL};
    let mut m = mixer();
    let link = Arc::new(Link::create(true).unwrap());
    let o = m.out.clone();
    o.attach(Some(link.clone()));
    o.configure(&Preferences {
        monitor: true,
        ..Default::default()
    });
    let clock = Clock {
        start: 0.,
        epoch: 32.,
        limit: 550.,
        rate: 1.,
        beat: 750.,
        count: 0,
    };
    let plan = Plan::from_song(&lesson(), Practice::default(), 0., 550.);
    o.start(clock, Arc::new(plan));
    let mem = link.mem();
    for i in 0..3 {
        let p = block(&mut m, 10. * i as f64);
        assert_eq!(p, 0., "the built-in synth must not double the VST");
        let (seq, cmd) = mem.next().unwrap();
        let keys = cmd.events().filter(|v| v.kind == NOTE).collect::<Vec<_>>();
        let mut pcm = [0f32; 960];
        if i == 2 {
            assert_eq!(keys.len(), 4);
            assert!(keys.iter().all(|e| e.frame == 96 && e.bus == 0));
            pcm[192] = 0.2;
        } else {
            assert!(keys.is_empty())
        }
        cmd.return_pcm(&pcm);
        mem.finish(seq);
    }
    o.input(KeyInput::On(65, 90));
    o.input(KeyInput::Pedal(true));
    assert!((block(&mut m, 30.) - 0.2).abs() < 0.0001);
    let (seq, cmd) = mem.next().unwrap();
    assert!(
        cmd.events()
            .any(|e| e.bus == 2 && e.kind == NOTE && e.key == 65 && e.value == 90)
    );
    assert!(
        cmd.events()
            .any(|e| e.bus == 2 && e.kind == PEDAL && e.value == 127)
    );
    cmd.return_pcm(&[0.7; 960]);
    mem.finish(seq);
    o.stop();
    assert_eq!(block(&mut m, 40.), 0.);
    let (_, cmd) = mem.next().unwrap();
    assert_eq!(cmd.mask(), 0);
    assert!(
        cmd.events()
            .any(|e| e.kind == CLEAR && e.bus == ALL && e.key == 1)
    );
}

#[test]
fn a_slow_plugin_never_blocks_the_mixer_and_stale_results_are_skipped() {
    let mut m = mixer();
    let link = Arc::new(Link::create(true).unwrap());
    m.out.attach(Some(link.clone()));
    m.out.configure(&Preferences {
        monitor: true,
        ..Default::default()
    });
    m.out.input(KeyInput::On(67, 69));
    let mut pcm = [0f32; 256];
    for i in 0..4 {
        m.render(&mut pcm, 2, i as f64 * 128. / 48., 0.);
        assert!(pcm.iter().all(|&x| x == 0.))
    }
    assert_eq!(link.mem().dropouts.load(Relaxed), 1);
    for i in 1..=4 {
        let (seq, cmd) = link.mem().next().unwrap();
        cmd.return_pcm(&[i as f32 * 0.1; 256]);
        link.mem().finish(seq);
    }
    m.render(&mut pcm, 2, 512. / 48., 0.);
    assert_eq!(pcm[0], 0.2);
    m.out.attach(None);
    m.out.input(KeyInput::On(65, 98));
    assert!(span(&mut m, 15, 12) > 0.001)
}

#[test]
fn delayed_vst_keeps_releases_and_discards_late_audio() {
    use crate::tone::bridge::{NOTE, PEDAL, SLOTS};
    let mut m = mixer();
    let link = Arc::new(Link::create(true).unwrap());
    let mem = link.mem();
    m.out.attach(Some(link.clone()));
    m.out.configure(&Preferences {
        monitor: true,
        ..Default::default()
    });
    m.out.input(KeyInput::On(65, 92));
    m.out.input(KeyInput::Pedal(true));
    assert_eq!(span(&mut m, 0, SLOTS as u32), 0.);
    m.out.input(KeyInput::Off(65));
    m.out.input(KeyInput::Pedal(false));
    assert_eq!(span(&mut m, 160, 6), 0.);
    assert_eq!(mem.failed.load(Relaxed), 0);
    while let Some((id, cmd)) = mem.next() {
        cmd.return_pcm(&[0.7; 960]);
        mem.finish(id);
    }
    assert_eq!(block(&mut m, 220.), 0.);
    let (_, cmd) = mem.next().unwrap();
    assert!(
        cmd.events()
            .any(|e| e.kind == NOTE && e.key == 65 && e.value == 0)
    );
    assert!(cmd.events().any(|e| e.kind == PEDAL && e.value == 0));
    // A genuinely wedged helper is still reported to the supervisor.
    assert_eq!(span(&mut m, 230, SLOTS as u32 + 101), 0.);
    assert_eq!(mem.failed.load(Relaxed), 2);
}

#[test]
fn switching_cannot_leak_builtin_notes_or_the_last_block_of_a_previous_plugin() {
    use crate::tone::bridge::NOTE;
    let mut m = mixer();
    let o = m.out.clone();
    o.configure(&Preferences {
        monitor: true,
        ..Default::default()
    });
    o.switching(true);
    o.input(KeyInput::On(60, 110));
    assert_eq!(span(&mut m, 0, 8), 0.);
    let first = Arc::new(Link::create(true).unwrap());
    for _ in 0..o.queue.capacity() {
        o.input(KeyInput::Reset);
    }
    o.attach(Some(first.clone()));
    o.switching(false);
    assert_eq!(block(&mut m, 80.), 0.);
    let (id, cmd) = first.mem().next().unwrap();
    cmd.return_pcm(&[0.7; 960]);
    first.mem().finish(id);
    let second = Arc::new(Link::create(true).unwrap());
    o.attach(Some(second.clone()));
    o.input(KeyInput::On(62, 85));
    assert_eq!(block(&mut m, 90.), 0.);
    assert!(first.mem().next().is_none());
    let (_, cmd) = second.mem().next().unwrap();
    assert!(
        cmd.events()
            .any(|e| e.kind == NOTE && e.key == 62 && e.value == 85)
    );
    assert_eq!(span(&mut m, 100, 8), 0.);
}
