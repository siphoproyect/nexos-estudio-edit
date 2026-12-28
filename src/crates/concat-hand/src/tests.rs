// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

use concat_doc::commands::{ClipMove, Cue, made};
use concat_doc::model::{CaptionLook, Media, MediaKind};

use super::*;

fn at(seconds: f64) -> Tick {
    Tick::from_display_seconds(seconds).expect("a moment")
}

fn lasts(seconds: f64) -> TickLen {
    TickLen::new(at(seconds).get()).expect("a length")
}

/// A project with a lane, a ten-second file, and a clip of it at zero.
struct Project {
    doc: Document<Model>,
    lane: LaneId,
    file: MediaId,
    clip: ItemId,
}

fn apply(doc: &mut Document<Model>, command: &Command) -> Option<concat_doc::AnyId> {
    let (after, applied) = made(doc, command).expect("the command is taken");
    *doc = after;
    applied.created
}

fn project() -> Project {
    let mut doc = Document::new();
    apply(&mut doc, &Command::AddTimeline);
    let lane = doc.lanes.ids().next().expect("a lane");
    let media = Media {
        path: "/media/a.mp4".to_owned(),
        name: "a.mp4".to_owned(),
        kind: MediaKind::Video,
        length: Some(lasts(10.0)),
        has_sound: true,
        ..Media::default()
    };
    let file = apply(&mut doc, &Command::AddMedia { media })
        .and_then(|id| id.typed())
        .expect("the file");
    let clip = apply(&mut doc, &add(file, lane, 0.0))
        .and_then(|id| id.typed())
        .expect("the clip");
    Project {
        doc,
        lane,
        file,
        clip,
    }
}

fn add(media: MediaId, lane: LaneId, start: f64) -> Command {
    Command::AddClip {
        media,
        lane,
        start: at(start),
        ripple: false,
    }
}

fn shelf(_: &str) -> Page {
    Page::Effects
}

fn view(page: Page) -> View<'static> {
    View {
        page: Some(page),
        selection: Vec::new(),
        playhead: Tick::ZERO,
        shelf: &shelf,
    }
}

/// The places the hand goes to, in order.
fn places(beats: &[Beat]) -> Vec<Spot> {
    beats
        .iter()
        .filter_map(|beat| match beat {
            Beat::Go(spot) | Beat::Carry { to: spot, .. } => Some(spot.clone()),
            _ => None,
        })
        .collect()
}

#[test]
fn a_clip_is_carried_from_its_card_to_its_place() {
    let project = project();
    let scene = Scene::of(&project.doc, &[add(project.file, project.lane, 12.0)]).expect("a scene");
    let beats = scene.beats(view(Page::Text));
    assert_eq!(
        places(&beats),
        [
            Spot::Rail(Page::Media),
            Spot::File(project.file),
            Spot::Lane(project.lane, at(12.0)),
        ]
    );
    // On that page already, it does not press its name again.
    let beats = scene.beats(view(Page::Media));
    assert_eq!(places(&beats).len(), 2);
    assert_eq!(scene.end().items.len(), 2);
}

#[test]
fn a_cut_takes_the_playhead_there_and_presses_the_razor() {
    let project = project();
    let split = Command::SplitClips {
        items: vec![project.clip],
        at: at(4.0),
    };
    let scene = Scene::of(&project.doc, &[split]).expect("a scene");
    let beats = scene.beats(view(Page::Media));
    assert!(beats.contains(&Beat::Scrub(at(4.0))));
    assert_eq!(
        places(&beats),
        [
            Spot::Clip(project.clip, 0.4),
            Spot::Ruler(Tick::ZERO),
            Spot::Tool(Tool::Split),
        ]
    );
}

#[test]
fn what_is_done_to_a_picture_is_done_where_it_plays() {
    let mut project = project();
    let away = add(project.file, project.lane, 20.0);
    let later: ItemId = apply(&mut project.doc, &away)
        .and_then(|id| id.typed())
        .expect("the clip");
    let larger = |item| Command::SetClipTransform {
        item,
        offset_x: None,
        offset_y: None,
        rotation: None,
        scale: Some(1.5),
        stretch_x: None,
        stretch_y: None,
    };
    let taken = |item| {
        let scene = Scene::of(&project.doc, &[larger(item)]).expect("a scene");
        scene
            .beats(view(Page::Media))
            .iter()
            .find_map(|beat| match beat {
                Beat::Scrub(to) => Some(*to),
                _ => None,
            })
    };
    assert_eq!(taken(project.clip), None, "the playhead is on it already");
    let to = taken(later).expect("the playhead goes there");
    assert!(at(20.0) < to && to < at(30.0));
}

#[test]
fn captions_are_laid_in_a_lane_that_is_in_view() {
    let project = project();
    let cue = |start: f64, words: &str| Cue {
        start: at(start),
        len: lasts(1.0),
        words: words.to_owned(),
        times: Vec::new(),
        heard: None,
    };
    let step = Command::PlaceCaptions {
        cues: vec![cue(0.0, "Hola"), cue(1.0, "a"), cue(2.0, "todos")],
        look: CaptionLook::default(),
        lane: None,
    };
    let scene = Scene::of(&project.doc, &[step]).expect("a scene");
    let beats = scene.beats(view(Page::Captions));
    let left = |beat: &Beat| match beat {
        Beat::Show { without, .. } => Some(without.len()),
        _ => None,
    };
    assert_eq!(beats.iter().filter_map(left).collect::<Vec<_>>(), [2, 0]);
    // The hand goes to the first once it is there, and lays the rest.
    let laid = beats.iter().position(|beat| left(beat) == Some(2));
    let gone = beats
        .iter()
        .position(|beat| matches!(beat, Beat::Go(Spot::Clip(..))));
    assert!(laid.expect("the first") < gone.expect("the hand on it"));
    let there = |t| scene.part_way(0, &Between::Laid, t).items.len();
    assert_eq!((there(0.0), there(1.0)), (2, 4));
}

#[test]
fn a_batch_is_acted_out_piece_by_piece() {
    let project = project();
    let batch = Command::Batch {
        commands: vec![
            Command::SplitClips {
                items: vec![project.clip],
                at: at(4.0),
            },
            add(project.file, project.lane, 12.0),
        ],
    };
    let whole = made(&project.doc, &batch).expect("taken").0;
    let scene = Scene::of(&project.doc, &[batch]).expect("a scene");
    assert_eq!(scene.docs.len(), 3);
    assert!(
        scene.docs[2].same_content(&whole),
        "it ends where the edit does"
    );
}

#[test]
fn a_moved_clip_is_on_its_way_there() {
    let project = project();
    let step = Command::MoveClips {
        moves: vec![ClipMove {
            item: project.clip,
            start: at(8.0),
            lane: None,
        }],
    };
    let scene = Scene::of(&project.doc, &[step]).expect("a scene");
    let start = |t| {
        let model = scene.part_way(0, &Between::Change, t);
        model.items.get(project.clip).expect("the clip").start
    };
    assert_eq!(start(0.0), Tick::ZERO);
    assert_eq!(start(0.5), at(4.0));
    assert_eq!(start(1.0), at(8.0));
}

#[test]
fn a_title_is_typed_once_it_is_there() {
    let project = project();
    let title = Command::AddTextClip {
        start: at(1.0),
        len: Some(lasts(3.0)),
        lane: None,
        above: true,
        offset_y: None,
        title: Some(Title {
            content: "Hola".to_owned(),
            ..Title::default()
        }),
    };
    let scene = Scene::of(&project.doc, &[title]).expect("a scene");
    let beats = scene.beats(view(Page::Text));
    let written = beats.iter().find_map(|beat| match beat {
        Beat::Carry {
            between: Between::Words(title),
            ..
        } => Some(*title),
        _ => None,
    });
    let title = written.expect("its words are typed");
    let reads = |model: Model| {
        let item = model.items.get(title).expect("the title").clone();
        words(&item).expect("a title").content.clone()
    };
    assert_eq!(reads(scene.shown(0, &[], Some(title))), "");
    let typing = Between::Words(title);
    assert_eq!(reads(scene.part_way(0, &typing, 0.5)), "Ho");
    assert_eq!(reads(scene.part_way(0, &typing, 1.0)), "Hola");
}

#[test]
fn several_clips_are_laid_one_at_a_time() {
    let project = project();
    let step = Command::AddClipsInSequence {
        media: vec![project.file; 8],
        start: at(10.0),
        lane: Some(project.lane),
        ripple: false,
    };
    let scene = Scene::of(&project.doc, &[step]).expect("a scene");
    let left: Vec<usize> = scene
        .beats(view(Page::Media))
        .iter()
        .filter_map(|beat| match beat {
            Beat::Show { without, .. } => Some(without.len()),
            _ => None,
        })
        .collect();
    // The last one carried brings the rest with it.
    assert_eq!(left, [7, 6, 5, 4, 0]);
}

#[test]
fn a_long_edit_is_over_in_good_time() {
    let few = vec![Beat::Go(Spot::Import); 3];
    assert_eq!(pace(&few), 1.0);
    let many = vec![Beat::Go(Spot::Import); 60];
    let lasts: f64 = many.iter().map(Beat::millis).sum::<f64>() * pace(&many);
    assert!((lasts - LONGEST).abs() < 1.0);
    let endless = vec![Beat::Go(Spot::Import); 100_000];
    assert_eq!(pace(&endless), FASTEST);
}

#[test]
fn what_does_not_play_again_is_not_acted_out() {
    let project = project();
    let gone = made(
        &project.doc,
        &Command::RemoveClips {
            items: vec![project.clip],
            ripple: false,
        },
    )
    .expect("taken")
    .0;
    let trim = Command::TrimClip {
        item: project.clip,
        edge: Edge::Tail,
        delta: TickDur::new(-at(2.0).get()),
        ripple: false,
    };
    assert!(Scene::of(&gone, std::slice::from_ref(&trim)).is_none());
    let scene = Scene::of(&project.doc, &[trim]).expect("a scene");
    assert!(
        places(&scene.beats(view(Page::Media))).contains(&Spot::Edge(project.clip, Edge::Tail))
    );
}
