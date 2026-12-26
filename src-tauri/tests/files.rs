use clefbound::{fingering::assign, import::parse, model::*};
const DEMO: &[u8] = include_bytes!("../resources/coordination.mid");
const MIX: &[u8] = include_bytes!("../../tests/midi/mixed.midi");
const POSES: &[u8] = include_bytes!("../../tests/midi/poses.mid");

#[test]
fn a_one_tick_unison_is_a_single_physical_key_not_two_thumbs() {
    let mut s = read(DEMO);
    s.notes.truncate(2);
    s.lanes[1].channel = s.lanes[0].channel;
    for (i, n) in s.notes.iter_mut().enumerate() {
        n.lane = i;
        n.start = 0.;
        n.pitch = 60;
        n.end = if i == 0 { 0.74 } else { 350. };
    }
    let mut edits = Edits::default();
    assign(&mut s, &edits);
    assert_eq!(s.notes[0].part, Part::Off);
    assert!(s.notes[1].part.hand());
    assert_eq!(s.notes[0].end, 0.74);
    edits.notes.insert(
        0,
        Pin {
            part: Part::Left,
            finger: 1,
        },
    );
    assign(&mut s, &edits);
    assert_eq!(s.notes[0].part, Part::Left);
    edits.notes.clear();
    s.notes[1].start = 0.75;
    assign(&mut s, &edits);
    assert!(s.notes[0].part.hand());
    s.notes[1].start = 0.;
    s.lanes[1].channel = (s.lanes[0].channel + 1) % 16;
    assign(&mut s, &edits);
    assert!(s.notes[0].part.hand());
}

#[test]
fn change_position_over_the_thumb_and_move_triads_as_a_unit() {
    let s = read(include_bytes!("../../tests/midi/transfer.mid"));
    let digits = |start: f64, stop: f64| {
        s.notes
            .iter()
            .filter(|n| n.part == Part::Right && n.start >= start && n.start < stop)
            .map(|n| n.finger)
            .collect::<Vec<_>>()
    };
    assert_eq!(digits(0., 1760.), [1, 2, 3, 1, 2, 3, 4, 5]);
    assert_eq!(digits(3750., 5220.), [1, 2, 3, 1, 2, 3, 5]);
    assert_eq!(digits(7000., 8350.), [1, 3, 5, 1, 3, 5, 1, 3, 5]);
    assert!(s.notes.iter().all(|n| !n.conflict));
}

#[test]
fn split_a_sustained_voice_only_in_automatic_mode() {
    let mut s = read(DEMO);
    s.notes.truncate(4);
    s.lanes[0].guess = Part::Left;
    for (i, n) in s.notes.iter_mut().enumerate() {
        n.lane = 0;
        n.start = i as f64 * 280.;
        n.end = if i == 0 { 1200. } else { n.start + 190. };
        n.tail = n.end;
        n.pitch = [65, 45, 43, 41][i];
    }
    let mut edits = Edits::default();
    assign(&mut s, &edits);
    assert_eq!(s.notes[0].part, Part::Right);
    assert!(
        s.notes[1..]
            .iter()
            .all(|n| n.part == Part::Left && !n.conflict)
    );
    edits.lanes.insert(0, Part::Left);
    assign(&mut s, &edits);
    assert!(s.notes.iter().all(|n| n.part == Part::Left));
    edits.lanes.clear();
    edits.notes.insert(
        0,
        Pin {
            part: Part::Left,
            finger: 1,
        },
    );
    assign(&mut s, &edits);
    assert_eq!(s.notes[0].part, Part::Left);
    assert!(s.notes[0].pinned);
    assert_eq!(s.notes[0].finger, 1);
}
fn read(bytes: &[u8]) -> Song {
    let mut s = parse(bytes, "Проба".to_string()).unwrap();
    assign(&mut s, &Edits::default());
    s
}
#[test]
fn format_one_and_pedal() {
    let s = read(DEMO);
    assert_eq!(s.lanes.len(), 2);
    assert_eq!(s.bars.len(), 8);
    assert_eq!(s.bars[1].start, 3000.);
    assert_eq!(s.duration, 24000.);
    assert_eq!(s.notes[0].part, Part::Left);
    assert_eq!(s.notes[3].part, Part::Right);
    assert!(s.notes[0].tail > s.notes[0].end);
    assert!(s.notes[3].end < 700.);
    assert!(s.notes.iter().all(|n| !n.conflict && n.finger > 0));
}
#[test]
fn key_signatures_from_conductor_track_follow_the_bars() {
    use midly::{MetaMessage, Smf, TrackEvent, TrackEventKind};
    let mut midi = Smf::parse(DEMO).unwrap();
    let signature = |delta: u32, fifths| TrackEvent {
        delta: delta.into(),
        kind: TrackEventKind::Meta(MetaMessage::KeySignature(fifths, false)),
    };
    midi.tracks[0].splice(0..0, [signature(0, -5)]);
    let end = midi.tracks[0].last_mut().unwrap();
    end.delta = (end.delta.as_int() - 1920).into();
    let i = midi.tracks[0].len() - 1;
    midi.tracks[0].insert(i, signature(1920, 3));
    let mut bytes = vec![];
    midi.write_std(&mut bytes).unwrap();
    let s = read(&bytes);
    assert_eq!(s.bars[0].fifths, -5);
    assert!(s.bars[1..].iter().all(|bar| bar.fifths == 3));
    assert!(read(MIX).bars.iter().all(|bar| bar.fifths == 0));
}
#[test]
fn common_lane_tempo_meter() {
    let s = read(MIX);
    assert_eq!(s.lanes.len(), 1);
    assert_eq!(s.bars.len(), 3);
    assert_eq!(s.bars[1].beats, 3);
    assert_eq!(s.bars[1].start, 3000.);
    assert_eq!(s.bars[2].start, 6000.);
    assert_eq!(s.tempos[1].at, 1000.);
    assert!((s.notes[0].end - 312.5).abs() < 0.001);
    assert_eq!(s.notes[0].tail, 875.);
    assert!((s.notes[1].tail - 500.).abs() < 1e-6);
    for pair in s.notes.chunks(2) {
        assert_eq!(pair[0].part, Part::Left);
        assert_eq!(pair[1].part, Part::Right)
    }
}
#[test]
fn bad_data_is_rejected() {
    for bytes in [
        &b""[..],
        &b"RIFF"[..],
        &MIX[..42],
        include_bytes!("../../tests/midi/broken.mid"),
    ] {
        assert!(parse(bytes, "".into()).is_err())
    }
    let mut b = DEMO.to_vec();
    b[9] = 2;
    assert!(parse(&b, "".into()).unwrap_err().contains("SMF 2"));
    b[9] = 1;
    b[12] = 0xe7;
    b[13] = 40;
    assert!(parse(&b, "".into()).unwrap_err().contains("SMPTE"));
}
#[test]
fn scale_holds_and_conflicts() {
    let mut s = read(POSES);
    let scale: Vec<_> = s
        .notes
        .iter()
        .filter(|n| n.part == Part::Right && n.start < 3000.)
        .map(|n| n.finger)
        .collect();
    println!("Гамма {scale:?}");
    assert!(scale.windows(2).any(|p| p[0] >= 2 && p[1] == 1));
    for n in s.notes.iter().filter(|n| n.start < 6000.) {
        assert!(!n.conflict, "{n:?}");
        for m in s
            .notes
            .iter()
            .filter(|m| m.id != n.id && m.part == n.part && m.start < n.end && m.end > n.start)
        {
            assert_ne!(n.finger, m.finger)
        }
    }
    assert!(s.notes.last().unwrap().conflict);
    let mut edits = Edits::default();
    let target = s.notes.iter().find(|n| n.pitch == 60).unwrap().id;
    edits.notes.insert(
        target,
        Pin {
            part: Part::Right,
            finger: 2,
        },
    );
    assign(&mut s, &edits);
    assert!(s.notes[target].pinned);
    assert_eq!(s.notes[target].finger, 2);
    assign(&mut s, &Edits::default());
    assert!(!s.notes[target].pinned);
}
#[test]
fn geometry_matches_the_keyboard() {
    assert_eq!(key_x(21), 0.5);
    assert_eq!(key_x(108), 51.5);
    assert_eq!(key_x(60), 23.5);
    for k in 21..108 {
        assert!(key_x(k) < key_x(k + 1))
    }
}
