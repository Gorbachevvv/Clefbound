use clefbound::{
    audio::*, engine::*, fingering::assign, import::parse, model::*, score::*, session::*,
};
use std::sync::Arc;
fn engine(mode: Mode, hand: Part) -> Engine {
    let mut song = parse(
        include_bytes!("../../tests/midi/mixed.midi"),
        "Пример".into(),
    )
    .unwrap();
    assign(&mut song, &Edits::default());
    let progress = Progress {
        practice: Practice {
            hand,
            mode,
            speed: 100.,
            ..Default::default()
        },
        ..Default::default()
    };
    Engine::new(
        Arc::new(song),
        progress,
        Preferences {
            count: 0,
            ..Default::default()
        },
        Output::default(),
        1,
    )
}
fn key(e: &mut Engine, msg: &[u8], wall: f64) {
    e.input(decode(msg).unwrap(), wall);
}
#[test]
fn audition_preserves_lesson_across_restarts() {
    let mut e = engine(Mode::Study, Part::Right);
    e.configure(
        Practice {
            metro: true,
            stage: 2,
            a: 3000.,
            b: 6000.,
            ..e.progress.practice
        },
        0.,
    );
    e.seek(3625., false, 5.);
    let lesson = e.progress.practice;
    e.preview(Some(0), 100.);
    assert_eq!(e.progress.practice.mode, Mode::Show);
    assert!(!e.progress.practice.metro);
    assert_eq!(e.progress.practice.preview, Some(0));
    let p = e.bookmark(1800.);
    assert_eq!(p.position, 3625.);
    assert_eq!(p.practice, lesson);
    e.preview(Some(0), 1900.);
    e.preview(None, 2000.);
    assert!(!e.running);
    assert_eq!(e.pos(2000.), 3625.);
    assert_eq!(e.progress.practice, lesson);
    e.preview(Some(42), 2002.);
    assert!(!e.running);
}
#[test]
fn wait_keeps_correct_and_requires_new_attack() {
    let mut e = engine(Mode::Study, Part::Auto);
    e.toggle(0.);
    let t = e.clock.epoch;
    e.tick(t + 2000.);
    assert_eq!(e.phase(t + 2000.), Phase::Waiting);
    assert_eq!(e.pos(t + 2000.), 0.);
    key(&mut e, &[0x90, 64, 69], t + 2100.);
    key(&mut e, &[0x90, 77, 69], t + 2200.);
    key(&mut e, &[0xb0, 64, 127], t + 2400.);
    let s = e.snapshot(t + 2400.);
    assert_eq!(s.done, [64]);
    assert!(s.pedal);
    assert_eq!(s.expected, [48, 64]);
    assert_eq!(s.pos, 0.);
    key(&mut e, &[0x91, 48, 69], t + 2900.);
    assert_eq!(e.snapshot(t + 2910.).expected, [50, 64]);
    assert!((e.pos(t + 2960.) - 60.).abs() < 0.001);
    key(&mut e, &[0x90, 50, 88], t + 3500.);
    key(&mut e, &[0x90, 64, 89], t + 3600.);
    assert_eq!(e.snapshot(t + 3600.).done, [50]);
    key(&mut e, &[0x90, 64, 0], t + 3700.);
    key(&mut e, &[0x90, 64, 80], t + 3720.);
    assert_eq!(e.snapshot(t + 3720.).expected, [52, 67]);
    assert!(e.pos(t + 3850.) > 500.);
}
#[test]
fn accompaniment_is_not_the_student() {
    let mut e = engine(Mode::Study, Part::Right);
    e.toggle(0.);
    e.tick(4000.);
    let s = e.snapshot(4000.);
    assert_eq!(s.phase, Phase::Waiting);
    assert!(s.done.is_empty());
    assert_eq!(s.expected, [64]);
    key(&mut e, &[0x90, 48, 70], 4040.);
    assert_eq!(e.snapshot(4050.).phase, Phase::Waiting);
    key(&mut e, &[0x90, 64, 70], 4060.);
    assert_eq!(e.snapshot(4070.).phase, Phase::Playing);
}
#[test]
fn clock_and_count_are_not_frame_driven() {
    let mut e = engine(Mode::Timed, Part::Auto);
    e.prefs.count = 4;
    e.toggle(0.);
    let t = e.clock.epoch;
    assert_eq!(e.phase(t - 1900.), Phase::Count);
    assert_eq!(e.snapshot(t - 1900.).count, 4);
    assert_eq!(e.phase(t + 300.), Phase::Playing);
    assert_eq!(e.pos(t + 819.), 819.);
    e.pause(t + 819.);
    assert_eq!(e.pos(t + 3819.), 819.);
    e.toggle(t + 4200.);
    assert_eq!(e.pos(e.clock.epoch + 181.), 1000.);
}
fn play(fps: f64) -> Report {
    let mut e = engine(Mode::Timed, Part::Auto);
    e.toggle(0.);
    let t = e.clock.epoch;
    let mut frame = 0.;
    for (at, pitch) in [
        (0., 48),
        (2., 64),
        (7., 64),
        (300., 50),
        (520., 64),
        (1210., 52),
        (3200., 65),
        (6000., 62),
    ] {
        while frame < at {
            e.tick(t + frame);
            frame += 1000. / fps;
        }
        key(&mut e, &[0x90, pitch, 70], t + at);
        key(&mut e, &[0x80, pitch, 0], t + at + 1.);
    }
    e.tick(t + 10000.);
    e.report.unwrap()
}
#[test]
fn grades_are_ordered_and_dont_depend_on_cadence() {
    let report = play(30.);
    let t = report.summary.total;
    assert_eq!(
        (t.expected(), t.early, t.late, t.hit, t.extra, t.miss),
        (10, 1, 1, 4, 2, 4)
    );
    assert_eq!(report.summary.hands.iter().map(|h| h.extra).sum::<u32>(), 0);
    for fps in [60., 85., 144., 240.] {
        let other = play(fps);
        assert_eq!(
            serde_json::to_string(&report.bars).unwrap(),
            serde_json::to_string(&other.bars).unwrap()
        );
    }
}
#[test]
fn successive_good_passes_and_loop_cleanup() {
    let mut e = engine(Mode::Timed, Part::Auto);
    e.progress.practice.b = 499.;
    e.progress.practice.looping = true;
    e.prefs.loop_count = 0;
    e.toggle(0.);
    for i in 1..=23 {
        let t = e.clock.epoch;
        key(&mut e, &[0x90, 48, 70], t);
        key(&mut e, &[0x90, 64, 82], t + 15.);
        key(&mut e, &[0xb0, 64, 127], t + 120.);
        e.tick(t + 870.);
        let s = e.snapshot(t + 870.);
        assert_eq!(e.completed, i);
        assert!(s.held.is_empty());
        assert!(!s.pedal);
        assert_eq!(e.report.as_ref().unwrap().summary.streak, i as u32);
    }
    assert_eq!(e.progress.history.len(), 23);
}
#[test]
fn speed_seek_and_hand_changes_preserve_position() {
    let mut e = engine(Mode::Show, Part::Auto);
    e.toggle(100.);
    let t = e.clock.epoch;
    e.configure(
        Practice {
            speed: 50.,
            ..e.progress.practice
        },
        t + 800.,
    );
    assert_eq!(e.pos(t + 1000.), 900.);
    e.configure(
        Practice {
            mode: Mode::Study,
            ..e.progress.practice
        },
        t + 1000.,
    );
    assert_eq!(e.pos(t + 1000.), 900.);
    assert_eq!(e.progress.practice.speed, 50.);
    e.seek(3400., false, t + 2000.);
    let pass = e.pass;
    e.toggle(t + 2050.);
    assert!(e.pass > pass);
    assert_eq!(e.snapshot(t + 2100.).group, Some(6000.));
}
#[test]
fn windows_for_fast_repeated_pitch_are_disjoint() {
    let mut e = engine(Mode::Timed, Part::Right);
    let song = Arc::make_mut(&mut e.song);
    song.notes[2].start = 100.;
    song.notes[3].start = 100.;
    let mut a = Attempt::new(song, 0., 250., Part::Right);
    assert_eq!(a.attack(64, 0., 1., 150., 0), Grade::Hit);
    assert_eq!(a.attack(64, 8., 1., 150., 0), Grade::Extra);
    assert_eq!(a.attack(64, 55., 1., 150., 0), Grade::Early);
    assert_eq!(a.attack(64, 104., 1., 150., 0), Grade::Extra);
}

#[test]
fn repeat_plays_the_selection_once_and_survives_pause() {
    let mut e = engine(Mode::Show, Part::Auto);
    e.progress.practice.a = 500.;
    e.progress.practice.b = 820.;
    e.prefs.loop_count = 0;
    e.repeat(0.);
    let t = e.clock.epoch;
    assert_eq!(e.clock.start, 500.);
    assert_eq!(e.clock.limit, 820.);
    e.pause(t + 120.);
    e.toggle(t + 500.);
    let r = e.clock.epoch;
    assert_eq!(e.clock.limit, 820.);
    e.tick(r + 199.);
    assert!(e.running);
    e.tick(r + 201.);
    assert_eq!(e.progress.position, 820.);
    assert_eq!(e.completed, 1);
    assert!(!e.running);
    assert!(!e.progress.practice.looping);
    e.seek(900., false, r + 350.);
    e.toggle(r + 400.);
    assert_eq!(e.clock.limit, e.song.duration);
}
#[test]
fn metro_and_tempo_keep_partly_solved_chord() {
    let mut e = engine(Mode::Study, Part::Auto);
    e.prefs.loop_count = 0;
    e.progress.practice.b = 322.;
    e.repeat(0.);
    let t = e.clock.epoch;
    key(&mut e, &[0x90, 64, 90], t + 20.);
    e.configure(
        Practice {
            metro: true,
            ..e.progress.practice
        },
        t + 21.,
    );
    e.configure(
        Practice {
            speed: 55.,
            ..e.progress.practice
        },
        t + 25.,
    );
    assert_eq!(e.snapshot(t + 100.).done, [64]);
    key(&mut e, &[0x90, 48, 90], t + 200.);
    assert_eq!(e.clock.limit, 322.);
    assert!((e.pos(t + 400.) - 110.).abs() < 1e-6);
    e.tick(t + 900.);
    assert_eq!(e.phase(t + 900.), Phase::Ended);
}
#[test]
fn tempo_is_locked_in_a_continuous_test() {
    let mut e = engine(Mode::Timed, Part::Auto);
    e.toggle(0.);
    let epoch = e.clock.epoch;
    e.configure(
        Practice {
            speed: 145.,
            ..e.progress.practice
        },
        epoch + 100.,
    );
    assert_eq!(e.progress.practice.speed, 100.);
    assert_eq!(e.pos(epoch + 191.), 191.);
    e.pause(epoch + 192.);
    e.configure(
        Practice {
            speed: 145.,
            ..e.progress.practice
        },
        epoch + 200.,
    );
    assert_eq!(e.progress.practice.speed, 145.);
}
#[test]
fn snapshots_carry_the_precise_clock_before_sound_starts() {
    let mut e = engine(Mode::Show, Part::Auto);
    e.seek(123., false, 100.);
    e.toggle(110.);
    let s = e.snapshot(110.);
    assert_eq!((s.pos, s.origin, s.rate), (123., 123., 1.));
    assert_eq!(s.epoch, e.clock.epoch);
    assert!(s.epoch > 110.);
}

#[test]
fn drag_is_silent_and_resumes_without_a_second_count() {
    let mut e = engine(Mode::Timed, Part::Auto);
    e.prefs.count = 4;
    e.toggle(0.);
    let t = e.clock.epoch;
    e.pause(t + 145.);
    e.scrub(935., true, t + 1200.);
    let s = e.snapshot(t + 1200.);
    assert_eq!(s.pos, 935.);
    assert_eq!(s.count, 0);
    assert_eq!(e.pos(e.clock.epoch + 65.), 1000.);
    e.pause(t + 1600.);
    e.scrub(123., false, t + 2000.);
    assert!(!e.running);
    assert_eq!(e.pos(t + 4000.), 123.);
}
#[test]
fn late_left_hand_is_located_without_assigning_extras() {
    let e = engine(Mode::Timed, Part::Auto);
    let mut a = Attempt::new(&e.song, 0., 3000., Part::Auto);
    assert_eq!(a.attack(48, 180., 1., 100., 0), Grade::Late);
    assert_eq!(a.attack(50, 650., 1., 100., 0), Grade::Late);
    assert_eq!(a.attack(61, 825., 1., 100., 0), Grade::Extra);
    let r = a.finish(&e.song, 100., &[]);
    assert_eq!(r.summary.late, Some((Part::Left, 0, 0.)));
    assert_eq!(r.detail[&0][0].late, 2);
    assert_eq!(r.detail[&0][1].late, 0);
    assert_eq!(r.bars[&0].extra, 1);
    assert_eq!(r.summary.hands[0].extra, 0);
}
#[test]
fn threshold_requires_ninety_percent_and_no_extras() {
    let e = engine(Mode::Timed, Part::Auto);
    for (num, extra, success) in [
        (8, false, false),
        (9, false, true),
        (10, true, false),
        (10, false, true),
    ] {
        let mut a = Attempt::new(&e.song, 0., e.song.duration, Part::Auto);
        for n in e.song.notes.iter().take(num) {
            a.attack(n.pitch, n.start, 1., 100., n.bar);
        }
        if extra {
            a.attack(86, 722., 1., 100., 0);
        }
        let r = a.finish(&e.song, 100., &[]);
        assert_eq!(r.summary.success, success)
    }
}
