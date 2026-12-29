// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! Claude's hand on the window.
//!
//! What Claude asks for lands in the project as one edit (see `claude`).
//! Before it does, the window acts it out, so that whoever is watching sees
//! the editor at work: the library turns to its page, a hand takes a card
//! to the lanes, the playhead runs to the cut, words are typed. What an
//! edit looks like is worked out by [`concat_hand`], which knows the
//! document and no window. This finds the places it names, by the names the
//! controls have for assistive tools, and moves the hand between them.
//!
//! It is a picture of the edit and never the edit: it is drawn on the echo
//! a drag is previewed on. Cut short, by a press of the person's or an edit
//! of theirs, it costs nothing.

use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::ops::ControlFlow;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use concat_api::{Act, ErrorCode, Event, ExportSpec};
use concat_core::Halt;
use concat_doc::commands::Edge;
use concat_hand::{Beat, Between, Doing, Page, Row, Scene, Section, Spot, Tool, View};
use slint::ComponentHandle;
use slint::private_unstable_api::re_exports::{
    AccessibleStringProperty, ItemRc, ScrollBehavior, WindowInner,
};

use super::*;
use crate::host::Shell;
use crate::panes::Msg;
use crate::panes::export::ExportMsg;

/// A window's frame.
const FRAME: Duration = Duration::from_millis(16);

/// What a page takes to be laid out after it is turned to: no less, however
/// fast the rest goes by.
const LAID_OUT: f64 = 0.05;

/// What the lanes take to scroll up or down, and be where they go: a little
/// over what TimelinePane takes to do it.
const SCROLLED: f64 = 0.24;

/// How long after its last request Claude is taken to be thinking, and how
/// long after that to have gone.
const THINKING: Duration = Duration::from_millis(1_500);
const GONE: Duration = Duration::from_secs(25);

/// A request that comes this long after the last is the start of something:
/// the window comes up in front of the person.
const AFRESH: Duration = Duration::from_secs(180);

/// A request that comes this soon after the last was done was asked for
/// together with it: between one and the next that Claude thinks of there
/// is more.
const TOGETHER: Duration = Duration::from_millis(500);

/// How long Claude is refused after the person pressed Stop, and after each
/// time it tries all the same. Long enough for it to be told, and shorter
/// than it takes the person to ask for something else.
const STOPPED: Duration = Duration::from_secs(20);
const STILL_STOPPED: Duration = Duration::from_secs(8);

/// The longest a request waits for what it does to be acted out: longer than
/// any scene is.
pub(super) const PATIENCE: Duration = Duration::from_secs(30);

/// Something to act out, worked out away from the window's thread.
pub(super) enum Plan {
    /// The timeline is read, or a frame looked at.
    Look(Option<f64>),
    /// The last step is taken back, or done again.
    Step(bool),
    /// An edit, when it can be acted out.
    Edit(Option<Scene>),
    /// The video is written.
    Export(Box<ExportSpec>),
}

impl From<Act> for Plan {
    fn from(act: Act) -> Plan {
        match act {
            Act::Look { time } => Plan::Look(time),
            Act::Step { back } => Plan::Step(back),
            Act::Edit { before, commands } => Plan::Edit(Scene::of(&before, &commands)),
            Act::Export(spec) => Plan::Export(spec),
        }
    }
}

#[derive(Default)]
struct Stage {
    /// What is being acted out, and the clock it goes by.
    playing: RefCell<Option<Play>>,
    clock: slint::Timer,
    /// Where the hand's tip is, while it is on the window.
    tip: Cell<Option<(f32, f32)>>,
    /// The echo is a scene's, and not a drag's of the person's.
    echoed: Cell<bool>,
    /// When Claude last asked for something, and the wait for the next.
    asked: Cell<Option<Instant>>,
    quiet: slint::Timer,
    /// When what was asked for last had been acted out, and how many of
    /// them have come one straight after another.
    over: Cell<Option<Instant>>,
    together: Cell<u32>,
    /// Until when Claude is refused.
    stopped: Cell<Option<Instant>>,
    /// An export that is about to start.
    exporting: RefCell<Option<Box<ExportSpec>>>,
}

thread_local! {
    static STAGE: Stage = Stage::default();
}

/// What the window has to be told of again.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Changed {
    Nothing,
    Lanes,
    All,
}

/// Acts `plan` out on the project on screen. `done` is let go of when it is
/// time to make the edit, which is at once when there is nothing to show.
pub(super) fn begin(shell: &Shell, app: &App, plan: Plan, done: Sender<()>) {
    if refused().is_some() {
        return;
    }
    arrive(app);
    let studio = &mut *shell.studio.borrow_mut();
    cut(studio);
    // The sheet an export of Claude's left up, done.
    if studio.export.elsewhere()
        && studio.export.phase != ExportPhase::Running
        && !matches!(plan, Plan::Look(_))
    {
        studio.handle(Msg::Export(ExportMsg::Close));
    }
    // The person is in the middle of something, or a sheet is in the way.
    if studio.on_start
        || studio.export.open
        || studio.echo.is_some()
        || !matches!(studio.gesture, Gesture::None)
        || studio.confirm.is_some()
        || studio.settings.open
        || studio.relink.open
        || studio.project_sheet.open
    {
        return;
    }
    let playhead = doc_view::tick(f64::from(studio.playhead));
    let (scene, beats, done) = match plan {
        Plan::Look(None) => (None, concat_hand::glance(studio.doc()), None),
        Plan::Look(Some(time)) => {
            let beats = concat_hand::check(playhead, doc_view::tick(time));
            (None, beats, None)
        }
        Plan::Step(back) => {
            let tool = if back { Tool::Undo } else { Tool::Redo };
            let beats = concat_hand::press(Doing::Undoing, tool);
            (None, beats, Some(done))
        }
        Plan::Export(spec) => {
            STAGE.with(|stage| stage.exporting.replace(Some(spec)));
            let beats = concat_hand::press(Doing::Exporting, Tool::Export);
            (None, beats, Some(done))
        }
        Plan::Edit(None) => return,
        Plan::Edit(Some(scene)) => {
            studio.pause();
            let view = View {
                page: page_of(app.global::<ClaudeHand>().get_page_shown()),
                selection: studio.selected_ids(),
                playhead,
                shelf: &shelf,
            };
            let beats = scene.beats(view);
            (Some(scene), beats, Some(done))
        }
    };
    app.global::<ClaudeHand>().set_busy(scene.is_some());
    // Many things asked for at once wait for one another: each of them goes
    // by a little faster than the one before.
    let together = STAGE.with(|stage| {
        let straight = |over: Instant| over.elapsed() < TOGETHER;
        let count = match stage.over.get() {
            Some(over) if straight(over) => stage.together.get() + 1,
            _ => 0,
        };
        stage.together.replace(count);
        count
    });
    let play = Play {
        pace: concat_hand::pace(&beats) / (1.0 + 0.3 * f64::from(together)),
        beats: beats.into(),
        scene,
        now: None,
        ring: None,
        around: None,
        scrolled: false,
        _done: done,
    };
    STAGE.with(|stage| {
        stage.playing.replace(Some(play));
        stage.clock.start(slint::TimerMode::Repeated, FRAME, tick);
    });
}

/// Claude is here, and at work.
fn arrive(app: &App) {
    let now = Instant::now();
    let last = STAGE.with(|stage| stage.asked.replace(Some(now)));
    if last.is_none_or(|last| now.duration_since(last) > AFRESH) {
        platform::show_to_claude(ComponentHandle::window(app));
    }
    let hand = app.global::<ClaudeHand>();
    hand.set_working(true);
    if STAGE.with(|stage| stage.tip.get()).is_none() {
        // Out of the button it is asked with.
        let from = find(app, |_, label| label == "Claude").map_or((400.0, 300.0), |button| {
            (button.x + button.width / 2.0, button.y + button.height)
        });
        point(app, from);
    }
    wait(THINKING);
}

/// Waits for Claude's next request: at first it is thinking, and then it has
/// gone.
fn wait(how_long: Duration) {
    STAGE.with(|stage| {
        stage
            .quiet
            .start(slint::TimerMode::SingleShot, how_long, move || {
                if STAGE.with(|stage| stage.playing.borrow().is_some()) {
                    wait(THINKING);
                    return;
                }
                Shell::with(|shell, app| {
                    // An edit that was acted out and then not made.
                    if STAGE.with(|stage| stage.echoed.get()) {
                        land(&mut shell.studio.borrow_mut());
                        shell.studio.borrow().publish(&app, &shell.models);
                    }
                    if how_long == THINKING {
                        app.global::<ClaudeHand>()
                            .set_doing(t("claude.hand.thinking").into());
                        wait(GONE);
                    } else {
                        leave(&app);
                    }
                });
            });
    });
}

fn leave(app: &App) {
    let hand = app.global::<ClaudeHand>();
    hand.set_working(false);
    hand.set_here(false);
    STAGE.with(|stage| {
        stage.tip.set(None);
        stage.quiet.stop();
    });
}

/// Ends what is being acted out where it is.
fn cut(studio: &mut Studio) {
    let playing = STAGE.with(|stage| stage.playing.take());
    if playing.is_some() {
        Shell::with(|_, app| rest(&app));
    }
    land(studio);
}

/// The hand lets go of whatever it has.
fn rest(app: &App) {
    let hand = app.global::<ClaudeHand>();
    hand.set_busy(false);
    hand.set_down(false);
    hand.set_ring(1.0);
    hand.set_carrying(SharedString::default());
    hand.set_marked(false);
    STAGE.with(|stage| {
        stage.clock.stop();
        stage.over.set(Some(Instant::now()));
    });
}

/// The edit is about to be made: what was shown of it goes.
pub(super) fn land(studio: &mut Studio) {
    if STAGE.with(|stage| stage.echoed.replace(false)) {
        studio.echo = None;
    }
}

/// The person pressed somewhere: the edit is made now.
pub(crate) fn hurry() {
    Shell::with(|shell, app| {
        let Some(play) = STAGE.with(|stage| stage.playing.take()) else {
            return;
        };
        rest(&app);
        if let Some(scene) = &play.scene {
            show(&mut shell.studio.borrow_mut(), Doc::clone(scene.end()));
            shell.studio.borrow().publish(&app, &shell.models);
        }
    });
}

/// The person pressed Stop: what Claude was doing is not done, and it is
/// told so.
pub(crate) fn stop() {
    log::info!("claude: stopped by the person");
    Shell::with(|shell, app| {
        STAGE.with(|stage| stage.stopped.set(Some(Instant::now() + STOPPED)));
        let mut studio = shell.studio.borrow_mut();
        let _ = STAGE.with(|stage| stage.playing.take());
        rest(&app);
        land(&mut studio);
        leave(&app);
        if studio.export.elsewhere() && studio.export.phase == ExportPhase::Running {
            studio.handle(Msg::Export(ExportMsg::Cancel));
            studio.handle(Msg::Export(ExportMsg::Close));
        }
        studio.notify(&t("claude.hand.stopped"), false);
        drop(studio);
        shell.studio.borrow().publish(&app, &shell.models);
    });
}

/// Why Claude gets nothing done here now, if it does not.
pub(super) fn refused() -> Option<String> {
    let now = Instant::now();
    STAGE.with(|stage| {
        let until = stage.stopped.get().filter(|until| *until > now)?;
        stage.stopped.set(Some(until.max(now + STILL_STOPPED)));
        Some(
            "the person pressed Stop in the editor, so this was not done. Do not try again: tell them how far you got and ask what they want"
                .to_owned(),
        )
    })
}

/// Shows an export Claude asked for on the Export sheet, as one begun there.
pub(super) fn tell(event: &Event) {
    let told = match event {
        Event::ExportProgress {
            frame,
            total,
            stage,
            ..
        } => ExportMsg::Progress {
            fraction: *frame as f32 / (*total).max(1) as f32,
            stage: crate::panes::export::stage_name(stage),
        },
        Event::ExportDone { output, .. } => ExportMsg::Finished(Ok(output.clone())),
        Event::ExportFailed { error, .. } => {
            ExportMsg::Finished(Err(if error.code == ErrorCode::Cancelled {
                Halt::Cancelled
            } else {
                Halt::Failed(error.message.clone())
            }))
        }
        _ => return,
    };
    on_shell(move |shell, app| {
        let mut studio = shell.studio.borrow_mut();
        if let Some(spec) = STAGE.with(|stage| stage.exporting.take()) {
            studio.handle(Msg::Export(ExportMsg::Elsewhere(spec)));
        }
        // Not on the sheet: the person has it for an export of their own.
        if !studio.export.elsewhere() {
            if matches!(told, ExportMsg::Finished(Ok(_))) {
                studio.notify(&t("export.exportFinished"), false);
            }
            return;
        }
        let running = studio.export.phase == ExportPhase::Running;
        drop(studio);
        if running {
            arrive(app);
            app.global::<ClaudeHand>()
                .set_doing(says(Doing::Exporting).into());
        }
        shell.studio.borrow_mut().handle(Msg::Export(told));
    });
}

/// Runs `body` on the window's thread with nobody holding the studio, which
/// is what [`search`] asks for, and brings the window up to it.
pub(super) fn on_shell(body: impl FnOnce(&Shell, &App) + Send + 'static) {
    let _ = slint::invoke_from_event_loop(move || {
        Shell::with(|shell, app| {
            body(shell, &app);
            shell.studio.borrow().publish(&app, &shell.models);
        });
    });
}

fn tick() {
    Shell::with(|shell, app| {
        let Some(mut play) = STAGE.with(|stage| stage.playing.take()) else {
            STAGE.with(|stage| stage.clock.stop());
            return;
        };
        let (changed, over) = play.step(&shell.studio, &app);
        if over {
            // Letting go of the play is what lets the edit be made.
            rest(&app);
            wait(THINKING);
        } else {
            STAGE.with(|stage| stage.playing.replace(Some(play)));
        }
        if changed > Changed::Nothing {
            shell.studio.borrow_mut().refresh_art();
        }
        match changed {
            Changed::Nothing => {}
            Changed::Lanes => shell.studio.borrow().publish_lanes(&app, &shell.models),
            Changed::All => shell.studio.borrow().publish(&app, &shell.models),
        }
    });
}

/// Puts `model` on the window in place of the document.
fn show(studio: &mut Studio, model: Doc) {
    studio.echo = Some(model);
    STAGE.with(|stage| stage.echoed.set(true));
}

/// Puts the hand's tip here.
fn point(app: &App, (x, y): (f32, f32)) {
    let hand = app.global::<ClaudeHand>();
    hand.set_x(x);
    hand.set_y(y);
    hand.set_here(true);
    STAGE.with(|stage| stage.tip.set(Some((x, y))));
}

/// An edit, or a look, on its way.
struct Play {
    scene: Option<Scene>,
    beats: VecDeque<Beat>,
    pace: f64,
    now: Option<Now>,
    /// When the ring of the last press began to spread.
    ring: Option<Instant>,
    /// What the hand last went to.
    around: Option<[f32; 4]>,
    /// The lanes were just scrolled for the beat that comes next.
    scrolled: bool,
    /// Whoever waits for this to be over waits for this to go.
    _done: Option<Sender<()>>,
}

/// The beat being played.
struct Now {
    beat: Beat,
    began: Instant,
    /// In seconds.
    lasts: f64,
    from: (f32, f32),
    to: (f32, f32),
    /// Two numbers on their way: the lanes' left and their zoom, or the
    /// playhead.
    going: Option<([f32; 2], [f32; 2])>,
}

/// Slow off the mark and slow to stop, as a hand is.
fn eased(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

fn between(from: f32, to: f32, t: f64) -> f32 {
    from + (to - from) * t as f32
}

impl Play {
    /// The person edited meanwhile, and what is shown is of what was.
    fn stale(&self, studio: &Studio) -> bool {
        self.scene.as_ref().is_some_and(|scene| {
            !studio
                .session
                .as_ref()
                .is_some_and(|session| Document::ptr_eq(&session.document(), &scene.docs[0]))
        })
    }

    /// Goes on by a frame: what changed, and whether it is over.
    fn step(&mut self, studio: &RefCell<Studio>, app: &App) -> (Changed, bool) {
        let stale = self.stale(&studio.borrow());
        if stale {
            land(&mut studio.borrow_mut());
            return (Changed::All, true);
        }
        let mut changed = Changed::Nothing;
        loop {
            let now = match self.now.take() {
                Some(now) => now,
                None => {
                    let Some(beat) = self.beats.pop_front() else {
                        return (changed, true);
                    };
                    let (now, told) = self.start(beat, studio, app);
                    changed = changed.max(told);
                    now
                }
            };
            let t = if now.lasts > 0.0 {
                (now.began.elapsed().as_secs_f64() / now.lasts).min(1.0)
            } else {
                1.0
            };
            changed = changed.max(self.advance(&now, t, &mut studio.borrow_mut(), app));
            if t < 1.0 {
                self.now = Some(now);
                break;
            }
            self.end(&now, app);
            // The next place is looked for on the window as this left it.
            if changed == Changed::All {
                break;
            }
        }
        (changed, false)
    }

    /// The lane a beat needs in view, and the document that has it.
    fn lane_of(&self, beat: &Beat, studio: &Studio) -> Option<LaneId> {
        let (spot, doc) = match beat {
            Beat::Reveal(lane) => return Some(*lane),
            Beat::Go(spot) => (spot, studio.doc()),
            Beat::Carry { to, step, .. } => (to, self.scene.as_ref()?.docs[*step + 1].tables()),
            _ => return None,
        };
        match spot {
            Spot::Lane(lane, _) | Spot::Head(lane) => Some(*lane),
            Spot::Clip(item, _) | Spot::Edge(item, _) => {
                doc_view::item(doc, *item).map(|item| item.lane)
            }
            _ => None,
        }
    }

    fn start(&mut self, beat: Beat, studio: &RefCell<Studio>, app: &App) -> (Now, Changed) {
        let hand = app.global::<ClaudeHand>();
        let from = STAGE.with(|stage| stage.tip.get()).unwrap_or_default();
        // A lane out of sight comes into it before the hand sets off for it.
        let lane = self.lane_of(&beat, &studio.borrow());
        if !self.scrolled
            && let Some(lane) = lane
            && let Some(by) = Panel::of(studio, app).and_then(|panel| panel.beyond(app, lane))
        {
            hand.set_marked(false);
            hand.set_lanes_by(by);
            hand.set_lanes_token(hand.get_lanes_token() + 1);
            self.beats.push_front(beat);
            self.scrolled = true;
            let now = Now {
                beat: Beat::Rest,
                began: Instant::now(),
                lasts: SCROLLED,
                from,
                to: from,
                going: None,
            };
            return (now, Changed::Nothing);
        }
        self.scrolled = false;
        let mut lasts = beat.millis() * self.pace / 1000.0;
        let (mut to, mut going, mut changed) = (from, None, Changed::Nothing);
        match &beat {
            Beat::Say(doing) => hand.set_doing(says(*doing).into()),
            Beat::Turn(page) => {
                hand.set_page(page_number(*page));
                hand.set_page_token(hand.get_page_token() + 1);
                lasts = lasts.max(LAID_OUT);
            }
            Beat::Inspect(section) => {
                let (tab, part) = section_name(*section);
                let jump = &mut studio.borrow_mut().inspector_jump;
                *jump = (jump.0 + 1, tab, part);
                changed = Changed::All;
                lasts = lasts.max(LAID_OUT);
            }
            Beat::See(start, end) => {
                let (start, end) = (doc_view::secs(*start) as f32, doc_view::secs(*end) as f32);
                let lanes = &studio.borrow().lanes;
                match to_see(lanes, start, end) {
                    Some(view) => {
                        going = Some(([lanes.scroll_left, lanes.seconds_per_pixel], view));
                    }
                    None => lasts = 0.0,
                }
            }
            Beat::Go(spot) => {
                hand.set_marked(false);
                let doc = studio.borrow().doc().clone();
                match place(spot, &doc, studio, app) {
                    Some(place) => {
                        to = place.at;
                        self.around = place.around;
                        let far = (to.0 - from.0).hypot(to.1 - from.1);
                        lasts *= f64::from(0.45 + far / 900.0).clamp(0.5, 1.3);
                    }
                    None => {
                        self.around = None;
                        lasts = 0.0;
                    }
                }
            }
            Beat::Click | Beat::Press => {
                hand.set_down(true);
                self.ring = Some(Instant::now());
                self.mark(&hand);
            }
            Beat::LetGo => {
                hand.set_down(false);
                hand.set_carrying(SharedString::default());
            }
            Beat::Select(items) => {
                let mut studio = studio.borrow_mut();
                studio.selection = items.iter().map(ItemId::to_string).collect();
                studio.transition_selected = None;
                changed = Changed::All;
            }
            Beat::Scrub(at) => {
                let at = doc_view::secs(*at) as f32;
                going = Some(([studio.borrow().playhead, 0.0], [at, 0.0]));
                if let Some(view) = Panel::of(studio, app) {
                    to = (view.across(at), view.y + RULER / 2.0);
                }
            }
            Beat::Carry { to: spot, step, .. } => {
                hand.set_marked(false);
                if let Some(scene) = &self.scene {
                    let after = scene.docs[*step + 1].tables();
                    if let Some(place) = place(spot, after, studio, app) {
                        to = place.at;
                        self.around = place.around;
                    }
                    if let Spot::Lane(lane, at) = spot
                        && let Some(id) = after.items.index().at(*lane, *at)
                        && let Some(item) = after.items.get(id)
                    {
                        hand.set_carrying(name_of(after, item).into());
                        // Where it will be, drawn as it nears.
                        self.around = clip_box(studio, app, after, id);
                    }
                }
            }
            Beat::Show {
                step,
                without,
                wordless,
            } => {
                hand.set_marked(false);
                if let Some(scene) = &self.scene {
                    let model = scene.shown(*step, without, *wordless);
                    let mut studio = studio.borrow_mut();
                    show(&mut studio, model);
                    studio.assign_media_rows();
                    studio.request_preview();
                    changed = Changed::All;
                }
            }
            Beat::Rest | Beat::Reveal(_) => {}
        }
        let now = Now {
            beat,
            began: Instant::now(),
            lasts,
            from,
            to,
            going,
        };
        (now, changed)
    }

    fn advance(&mut self, now: &Now, t: f64, studio: &mut Studio, app: &App) -> Changed {
        let hand = app.global::<ClaudeHand>();
        let along = eased(t);
        if now.from != now.to {
            // A little off the straight line, as an arm swings.
            let (dx, dy) = (now.to.0 - now.from.0, now.to.1 - now.from.1);
            let swing = match now.beat {
                Beat::Go(_) => 0.07 * (std::f64::consts::PI * along).sin() as f32,
                _ => 0.0,
            };
            let x = between(now.from.0, now.to.0, along) + dy * swing;
            let y = between(now.from.1, now.to.1, along) - dx * swing;
            point(app, (x, y));
        }
        if let Some(began) = self.ring {
            let spread = began.elapsed().as_secs_f32() / 0.32;
            hand.set_ring(spread.min(1.0));
            if spread >= 1.0 {
                self.ring = None;
            }
        }
        match &now.beat {
            Beat::Click if t > 0.55 => {
                hand.set_down(false);
                Changed::Nothing
            }
            Beat::See(..) => {
                let Some((from, to)) = now.going else {
                    return Changed::Nothing;
                };
                studio.lanes.scroll_left = between(from[0], to[0], along);
                studio.lanes.seconds_per_pixel = between(from[1], to[1], along);
                Changed::Lanes
            }
            Beat::Scrub(_) => {
                if let Some((from, to)) = now.going {
                    studio.seek(between(from[0], to[0], along));
                }
                Changed::Lanes
            }
            Beat::Carry {
                step,
                between: how,
                to,
            } => {
                if *how == Between::Nothing {
                    if t > 0.35 && matches!(to, Spot::Lane(..)) && !hand.get_marked() {
                        self.mark(&hand);
                    }
                    return Changed::Nothing;
                }
                let Some(scene) = &self.scene else {
                    return Changed::Nothing;
                };
                show(studio, scene.part_way(*step, how, along));
                studio.request_preview();
                Changed::Lanes
            }
            _ => Changed::Nothing,
        }
    }

    fn end(&mut self, now: &Now, app: &App) {
        if matches!(now.beat, Beat::Click) {
            app.global::<ClaudeHand>().set_down(false);
        }
    }

    /// Outlines what the hand is on.
    fn mark(&self, hand: &ClaudeHand<'_>) {
        if let Some([x, y, width, height]) = self.around {
            hand.set_mark_x(x);
            hand.set_mark_y(y);
            hand.set_mark_width(width);
            hand.set_mark_height(height);
        }
        hand.set_marked(self.around.is_some());
    }
}

/// What a clip is called while it is carried.
fn name_of(doc: &Doc, item: &Item) -> String {
    let file = doc_view::media_of(doc, item).map(|media| media.name.clone());
    file.unwrap_or_else(|| item.name.clone())
}

/// The lanes' left and zoom that bring this stretch of the timeline into
/// view, unless it is in view.
fn to_see(lanes: &crate::panes::timeline::TimelinePane, start: f32, end: f32) -> Option<[f32; 2]> {
    let (left, zoom) = (lanes.scroll_left, lanes.seconds_per_pixel);
    let screen = lanes.width * zoom;
    if screen <= 0.0 || (start >= left && end <= left + screen * 0.96) {
        return None;
    }
    let long = (end - start).max(0.0);
    if long > screen * 0.85 {
        let zoom = (long * 1.25 / lanes.width).min(crate::panes::timeline::ZOOM_OUT_LIMIT);
        return Some([(start - long * 0.08).max(0.0), zoom]);
    }
    Some([(start - (screen - long) * 0.35).max(0.0), zoom])
}

// ── the places ──

/// The ruler's height; see TimelinePane.
const RULER: f32 = 28.0;

/// Where the hand goes for a spot, and what is there.
struct Place {
    at: (f32, f32),
    around: Option<[f32; 4]>,
}

impl Place {
    fn on(control: &Control) -> Place {
        Place {
            at: (
                control.x + control.width * 0.5,
                control.y + control.height * 0.55,
            ),
            around: Some(control.outline()),
        }
    }
}

/// A control, where it is on the window.
struct Control {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
}

impl Control {
    fn of(item: &ItemRc) -> Control {
        let shape = item.geometry();
        let corner = item.map_to_window(shape.origin);
        Control {
            x: corner.x,
            y: corner.y,
            width: shape.size.width,
            height: shape.size.height,
        }
    }

    fn outline(&self) -> [f32; 4] {
        [self.x, self.y, self.width, self.height]
    }
}

/// Whether nobody holds the studio.
fn let_go() -> bool {
    let mut free = false;
    Shell::with(|shell, _| free = shell.studio.try_borrow_mut().is_ok());
    free
}

/// The first control `wanted` takes, by its id and its label, and whether it
/// is in sight: one that is, before one that is not.
///
/// Looking the window over builds whatever of it has not been drawn yet, and
/// a pane that is built tells the studio its size. So the studio is let go
/// of first: held, that ends the program (it did, on a Mac that had not
/// drawn its first frame when Claude asked).
fn search(app: &App, wanted: impl Fn(&str, &str) -> bool) -> Option<(ItemRc, bool)> {
    let free = let_go();
    debug_assert!(free, "the window is looked over with the studio held");
    if !free {
        return None;
    }
    let root = WindowInner::from_pub(ComponentHandle::window(app)).try_component()?;
    let mut hidden = None;
    let seen = ItemRc::new_root(root).visit_descendants(|item| {
        if !item.is_accessible() {
            return ControlFlow::Continue(());
        }
        let said = |what| item.accessible_string_property(what).unwrap_or_default();
        let (id, label) = (
            said(AccessibleStringProperty::Id),
            said(AccessibleStringProperty::Label),
        );
        if !wanted(&id, &label) {
            return ControlFlow::Continue(());
        }
        if item.is_visible() {
            return ControlFlow::Break(item.clone());
        }
        hidden.get_or_insert_with(|| item.clone());
        ControlFlow::Continue(())
    });
    seen.map(|item| (item, true))
        .or_else(|| hidden.map(|item| (item, false)))
}

/// The same control, brought into sight where it can be.
fn find(app: &App, wanted: impl Fn(&str, &str) -> bool) -> Option<Control> {
    let (item, seen) = search(app, wanted)?;
    if !seen {
        item.try_scroll_into_visible(ScrollBehavior::Instant);
        if !item.is_visible() {
            return None;
        }
    }
    Some(Control::of(&item))
}

/// The lanes, on the window.
struct Panel {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    left: f32,
    zoom: f32,
}

impl Panel {
    fn of(studio: &RefCell<Studio>, app: &App) -> Option<Panel> {
        let lanes = find(app, |id, _| id == "lanes")?;
        let studio = studio.borrow();
        Some(Panel {
            x: lanes.x,
            y: lanes.y,
            width: lanes.width,
            height: lanes.height,
            left: studio.lanes.scroll_left,
            zoom: studio.lanes.seconds_per_pixel.max(f32::EPSILON),
        })
    }

    /// Where a moment is, held to what is on screen.
    fn across(&self, seconds: f32) -> f32 {
        (self.x + (seconds - self.left) / self.zoom)
            .clamp(self.x + 2.0, self.x + (self.width - 4.0).max(2.0))
    }

    /// Where a lane is, from its top to its foot; the first one's place for
    /// one that is not there yet.
    fn down(&self, app: &App, lane: LaneId) -> (f32, f32) {
        let (top, foot) = (self.y + RULER, self.y + self.height);
        match row(app, lane) {
            Some(row) => (
                row.y.clamp(top, foot),
                (row.y + row.height).clamp(top, foot),
            ),
            None => (top, (top + 44.0).min(foot)),
        }
    }

    /// How far down the lanes have to scroll to have all of this one in
    /// view; up, when it is less than nothing. None when it is.
    fn beyond(&self, app: &App, lane: LaneId) -> Option<f32> {
        let row = row(app, lane)?;
        let (over, under) = (
            self.y + RULER - row.y,
            row.y + row.height - (self.y + self.height),
        );
        match (over > 1.0, under > 1.0) {
            (true, _) => Some(-over),
            (false, true) => Some(under.min(-over)),
            (false, false) => None,
        }
    }
}

/// A lane's header, in sight or not.
fn row(app: &App, lane: LaneId) -> Option<Control> {
    let name = format!("lane-{lane}");
    let (row, _) = search(app, |id, _| id == name)?;
    Some(Control::of(&row))
}

/// A clip as `doc` has it, on the window.
fn clip_box(studio: &RefCell<Studio>, app: &App, doc: &Doc, id: ItemId) -> Option<[f32; 4]> {
    let item = doc_view::item(doc, id)?;
    let panel = Panel::of(studio, app)?;
    let from = panel.across(doc_view::start_s(item) as f32);
    let to = panel.across(doc_view::end_s(item) as f32);
    let (top, foot) = panel.down(app, item.lane);
    Some([from, top, (to - from).max(6.0), (foot - top).max(6.0)])
}

/// The box of a view, where it is up.
fn pane(studio: &RefCell<Studio>, app: &App, kind: PaneKind) -> Option<Control> {
    let seat = studio
        .borrow()
        .dock_layout()
        .seats
        .into_iter()
        .find(|seat| seat.kind == kind)?;
    let name = format!("seat-{}", seat.index);
    find(app, |id, _| id == name)
}

fn place(spot: &Spot, doc: &Doc, studio: &RefCell<Studio>, app: &App) -> Option<Place> {
    let named = |name: &str| find(app, |id, _| id == name).map(|control| Place::on(&control));
    let labelled = |label: String| find(app, |_, said| said == label).map(|at| Place::on(&at));
    match spot {
        Spot::Rail(page) => labelled(t(page_name(*page))),
        Spot::Import => labelled(t("mediaPane.import")),
        Spot::File(media) => {
            let row = studio.borrow().media.row_of(&media.to_string());
            row.and_then(|row| named(&format!("file-{row}")))
                .or_else(|| library(studio, app))
        }
        Spot::Card(package) => {
            named(&format!("card-{package}")).or_else(|| place(&Spot::FirstCard, doc, studio, app))
        }
        Spot::FirstCard => find(app, |id, _| id.starts_with("card-"))
            .map(|card| Place::on(&card))
            .or_else(|| library(studio, app)),
        Spot::Clip(item, along) => {
            let around = clip_box(studio, app, doc, *item)?;
            let [x, y, width, height] = around;
            Some(Place {
                at: (x + width * along, y + height * 0.55),
                around: Some(around),
            })
        }
        Spot::Edge(item, edge) => {
            let around = clip_box(studio, app, doc, *item)?;
            let [x, y, width, height] = around;
            let end = match edge {
                Edge::Head => x + 1.0,
                Edge::Tail => x + width - 1.0,
            };
            Some(Place {
                at: (end, y + height * 0.55),
                around: Some(around),
            })
        }
        Spot::Ruler(at) => {
            let panel = Panel::of(studio, app)?;
            Some(Place {
                at: (
                    panel.across(doc_view::secs(*at) as f32),
                    panel.y + RULER / 2.0,
                ),
                around: None,
            })
        }
        Spot::Lane(lane, at) => {
            let panel = Panel::of(studio, app)?;
            let (top, foot) = panel.down(app, *lane);
            Some(Place {
                at: (
                    panel.across(doc_view::secs(*at) as f32) + 6.0,
                    (top + foot) / 2.0,
                ),
                around: None,
            })
        }
        Spot::Head(lane) => {
            let head = row(app, *lane)?;
            Some(Place {
                at: (head.x + 24.0, head.y + head.height / 2.0),
                around: Some(head.outline()),
            })
        }
        // A tray with no room for a button has it under its last.
        Spot::Tool(tool) => named(tool_name(*tool)).or_else(|| named("more")),
        Spot::Row(Row::Words) | Spot::Turned(Row::Words) => {
            let words = find(app, |id, _| id == "words")?;
            Some(Place {
                at: (
                    words.x + words.width * 0.45,
                    words.y + words.height.min(60.0) * 0.6,
                ),
                around: Some(words.outline()),
            })
        }
        // The number at the row's end, which turns as it is dragged.
        Spot::Row(row) => number(app, *row, 0.3),
        Spot::Turned(row) => number(app, *row, 0.8),
        Spot::Stage(x, y) => {
            let stage = find(app, |id, _| id == "stage")?;
            Some(Place {
                at: (stage.x + stage.width * x, stage.y + stage.height * y),
                around: Some(stage.outline()),
            })
        }
    }
}

/// Somewhere in the library, for what is not on its page by a name.
fn library(studio: &RefCell<Studio>, app: &App) -> Option<Place> {
    let library = pane(studio, app, PaneKind::Media)?;
    Some(Place {
        at: (
            library.x + library.width * 0.6,
            library.y + library.height * 0.4,
        ),
        around: None,
    })
}

/// The box a row of the inspector has its number in, this far across it.
fn number(app: &App, row: Row, across: f32) -> Option<Place> {
    let name = format!("number-{}", t(row_name(row)));
    let number = find(app, |id, _| id == name)?;
    Some(Place {
        at: (
            number.x + number.width * across,
            number.y + number.height * 0.6,
        ),
        around: Some(number.outline()),
    })
}

/// The library's page of each of its numbers; see MediaPane.
fn page_number(page: Page) -> i32 {
    match page {
        Page::Media => 0,
        Page::Text => 1,
        Page::Stickers => 2,
        Page::Transitions => 3,
        Page::Effects => 4,
        Page::Filters => 5,
        Page::Adjustments => 7,
        Page::Captions => 9,
    }
}

const PAGES: [Page; 8] = [
    Page::Media,
    Page::Text,
    Page::Stickers,
    Page::Transitions,
    Page::Effects,
    Page::Filters,
    Page::Adjustments,
    Page::Captions,
];

fn page_of(number: i32) -> Option<Page> {
    PAGES.into_iter().find(|page| page_number(*page) == number)
}

fn page_name(page: Page) -> &'static str {
    match page {
        Page::Media => "common.media",
        Page::Text => "common.text",
        Page::Stickers => "mediaPane.stickers",
        Page::Transitions => "mediaPane.transitions",
        Page::Effects => "common.effects",
        Page::Filters => "mediaPane.filters",
        Page::Adjustments => "mediaPane.adjustments",
        Page::Captions => "captions.captions",
    }
}

/// The page a package's card is on.
fn shelf(package: &str) -> Page {
    if package == ADJUST_ID {
        return Page::Adjustments;
    }
    let kind = Catalogue::builtin()
        .get(package)
        .map(|package| package.manifest.effect.kind);
    match kind {
        Some(PackageKind::Filter) => Page::Filters,
        Some(PackageKind::Transition) => Page::Transitions,
        _ => Page::Effects,
    }
}

/// The tab and the section of a place in the inspector, as ConfigPane's jump
/// names them.
fn section_name(section: Section) -> (&'static str, &'static str) {
    match section {
        Section::Basic => ("Video", "Basic"),
        Section::Adjust => ("Video", "Adjust"),
        Section::Animate => ("Video", "Animate"),
        Section::Sound => ("Audio", "Audio"),
        Section::SoundEffects => ("Audio", "AudioEffects"),
        Section::Effects => ("Effects", "Effects"),
        Section::Words => ("Video", "Text"),
    }
}

fn row_name(row: Row) -> &'static str {
    match row {
        Row::Scale => "common.scale",
        Row::Across => "common.positionX",
        Row::Down => "common.positionY",
        Row::Turn => "common.rotation",
        Row::Opacity => "common.opacity",
        Row::Speed => "common.rate",
        Row::Volume => "clipInspector.volumeLevel",
        Row::Words => "common.text",
    }
}

fn tool_name(tool: Tool) -> &'static str {
    match tool {
        Tool::Undo => "undo",
        Tool::Redo => "redo",
        Tool::Split => "split",
        Tool::Trash => "trash",
        Tool::AddLane => "add-lane",
        Tool::Linkage => "linkage",
        Tool::Mirror => "mirror",
        Tool::Export => "export",
        Tool::Modify => "modify",
    }
}

fn says(doing: Doing) -> String {
    match doing {
        Doing::Looking => t("claude.hand.looking"),
        Doing::Checking => t("claude.hand.checking"),
        Doing::Importing => t("claude.hand.importing"),
        Doing::Placing => t("claude.hand.placing"),
        Doing::Cutting => t("claude.hand.cutting"),
        Doing::Trimming => t("claude.hand.trimming"),
        Doing::Removing => t("claude.hand.removing"),
        Doing::Moving => t("claude.hand.moving"),
        Doing::Writing => t("claude.hand.writing"),
        Doing::Captioning => t("claude.hand.captioning"),
        Doing::Treating => t("claude.hand.treating"),
        Doing::Adjusting => t("claude.hand.adjusting"),
        Doing::Sound => t("claude.hand.sound"),
        Doing::Exporting => t("claude.hand.exporting"),
        Doing::Undoing => t("claude.hand.undoing"),
        Doing::Arranging => t("claude.hand.arranging"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::panes::timeline::TimelinePane;

    #[test]
    fn a_page_is_known_by_its_number() {
        for page in PAGES {
            assert_eq!(page_of(page_number(page)), Some(page));
        }
        assert_eq!(page_of(6), None, "templates are not the hand's");
    }

    #[test]
    fn the_lanes_move_only_for_what_is_out_of_sight() {
        // A thousand pixels of a twentieth of a second: fifty seconds.
        let lanes = TimelinePane {
            width: 1000.0,
            ..TimelinePane::default()
        };
        assert_eq!(to_see(&lanes, 2.0, 40.0), None);
        let [left, zoom] = to_see(&lanes, 90.0, 95.0).expect("out of sight");
        assert_eq!(zoom, 0.05, "it fits as it is");
        assert!(left < 90.0 && 95.0 < left + 50.0);
        let [left, zoom] = to_see(&lanes, 0.0, 300.0).expect("too long");
        assert_eq!(left, 0.0);
        assert!(300.0 < left + zoom * 1000.0);
        // Before the lanes have a width there is nothing to move.
        assert_eq!(to_see(&TimelinePane::default(), 90.0, 95.0), None);
    }

    #[test]
    fn an_effect_and_a_look_are_on_their_own_pages() {
        assert_eq!(shelf(ADJUST_ID), Page::Adjustments);
        let transition = Catalogue::builtin()
            .of_kind(PackageKind::Transition)
            .next()
            .expect("transitions ship");
        assert_eq!(shelf(transition.id()), Page::Transitions);
    }
}
