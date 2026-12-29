// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! An edit, acted out.
//!
//! An edit asked for from outside the window - by Claude, from its own app -
//! lands whole: clips appear and words change, and whoever is watching sees
//! the result and none of the work. This works out what a hand at the
//! controls would have done to make it: turn the library to its page, take
//! hold of a card, carry it to the lanes, go to the razor and press. One
//! [`Beat`] after another, each with the document as it is by then.
//!
//! What is here knows the document and not the window. A place is a name
//! ([`Spot`]); finding it on the screen, and moving there, are the window's.

use std::sync::Arc;

use concat_doc::commands::{self, Command, Edge, ItemPatch};
use concat_doc::model::{
    Animated, Content, Effect, Entry, Item, ItemId, LaneId, MediaId, Model, Title,
};
use concat_doc::{Document, Tick, TickDur, TickLen};

/// How many of the clips one step lays are carried one at a time. The rest
/// land with the last of them.
const CARRIED: usize = 5;

/// The longest an edit is acted out, in milliseconds. A longer one goes by
/// faster, down to [`FASTEST`] of its own pace.
const LONGEST: f64 = 9_000.0;

/// The fastest pace there is, as a part of a beat's own length.
const FASTEST: f64 = 0.08;

/// The library's pages.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Page {
    /// The files of the project.
    Media,
    /// Titles.
    Text,
    /// Captions.
    Captions,
    /// Figures.
    Stickers,
    /// Transitions.
    Transitions,
    /// Effects.
    Effects,
    /// Filters.
    Filters,
    /// Adjustment layers and tables.
    Adjustments,
}

/// Where in the inspector.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Section {
    /// Place, size and speed.
    Basic,
    /// Colour.
    Adjust,
    /// How it comes and goes.
    Animate,
    /// The sound's level.
    Sound,
    /// The sound's effects.
    SoundEffects,
    /// The picture's effects.
    Effects,
    /// A title's words and look.
    Words,
}

/// A row of the inspector.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Row {
    /// How large the picture is.
    Scale,
    /// Where it is, across.
    Across,
    /// Where it is, down.
    Down,
    /// Which way up.
    Turn,
    /// How strongly it covers.
    Opacity,
    /// How fast it plays.
    Speed,
    /// How loud it is.
    Volume,
    /// A title's words.
    Words,
}

/// A button.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Tool {
    /// Takes the last step back.
    Undo,
    /// And puts it back.
    Redo,
    /// Cuts at the playhead.
    Split,
    /// Takes out what is selected.
    Trash,
    /// Puts a lane in.
    AddLane,
    /// The lanes following the main one.
    Linkage,
    /// Mirrors and turns.
    Mirror,
    /// Writes the video.
    Export,
    /// Changes the project's frame.
    Modify,
}

/// A place on the window, by what is there.
#[derive(Clone, PartialEq, Debug)]
pub enum Spot {
    /// A page's name on the library's rail.
    Rail(Page),
    /// The library's Import button.
    Import,
    /// A file's card.
    File(MediaId),
    /// A package's card, by the package's id.
    Card(String),
    /// The first card of the page that is up.
    FirstCard,
    /// On a clip, this much of the way along it.
    Clip(ItemId, f32),
    /// A clip's end.
    Edge(ItemId, Edge),
    /// The ruler, at this moment.
    Ruler(Tick),
    /// A lane, at this moment.
    Lane(LaneId, Tick),
    /// A lane's header.
    Head(LaneId),
    /// A button.
    Tool(Tool),
    /// A row of the inspector.
    Row(Row),
    /// The same row, its knob turned a little.
    Turned(Row),
    /// The picture, as shares of the way across it and down it.
    Stage(f32, f32),
}

/// What the document does while something is carried.
#[derive(Clone, PartialEq, Debug)]
pub enum Between {
    /// Nothing, until it is let go.
    Nothing,
    /// What the step changes goes from where it was to where it ends up.
    Change,
    /// A title's words are typed.
    Words(ItemId),
    /// The step's new clips are laid one after another.
    Laid,
}

/// What an edit is doing, for the window to say.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Doing {
    /// Reading the timeline.
    Looking,
    /// Looking at a frame.
    Checking,
    /// Bringing files in.
    Importing,
    /// Laying clips.
    Placing,
    /// Cutting.
    Cutting,
    /// Pulling an end.
    Trimming,
    /// Taking clips out.
    Removing,
    /// Moving clips.
    Moving,
    /// Writing a title.
    Writing,
    /// Laying captions.
    Captioning,
    /// Putting an effect, a filter or a transition on.
    Treating,
    /// Turning a clip's knobs.
    Adjusting,
    /// Seeing to the sound.
    Sound,
    /// Writing the video.
    Exporting,
    /// Going back a step.
    Undoing,
    /// Seeing to the project: its lanes, its frame.
    Arranging,
}

/// One thing the hand does.
#[derive(Clone, PartialEq, Debug)]
pub enum Beat {
    /// The window says what is being done.
    Say(Doing),
    /// The library is on this page from here.
    Turn(Page),
    /// The inspector is here from here.
    Inspect(Section),
    /// The lanes scroll along until all of this is in view.
    See(Tick, Tick),
    /// They scroll up or down until this one is.
    Reveal(LaneId),
    /// The hand goes there.
    Go(Spot),
    /// It presses and lets go.
    Click,
    /// It presses, and holds.
    Press,
    /// It lets go.
    LetGo,
    /// These are the clips selected.
    Select(Vec<ItemId>),
    /// The playhead goes there, the hand on it.
    Scrub(Tick),
    /// What it holds is taken there, the document meanwhile on its way
    /// through `step`.
    Carry {
        /// Where to.
        to: Spot,
        /// Which step.
        step: usize,
        /// How the document gets through it.
        between: Between,
    },
    /// The document is as `step` leaves it, but for these clips, which the
    /// hand has still to lay, and this title, whose words it has still to
    /// type.
    Show {
        /// Which step.
        step: usize,
        /// The clips not there yet.
        without: Vec<ItemId>,
        /// The title without its words.
        wordless: Option<ItemId>,
    },
    /// A moment for it to be seen.
    Rest,
}

impl Beat {
    /// How long it takes at its own pace, in milliseconds.
    pub fn millis(&self) -> f64 {
        match self {
            Beat::Say(_) | Beat::Select(_) | Beat::Reveal(_) => 0.0,
            Beat::Turn(_) | Beat::Inspect(_) => 130.0,
            Beat::See(..) => 260.0,
            Beat::Go(_) => 400.0,
            Beat::Click => 170.0,
            Beat::Press | Beat::LetGo => 90.0,
            Beat::Scrub(_) => 440.0,
            Beat::Carry { between, .. } => match between {
                Between::Nothing => 560.0,
                Between::Change => 640.0,
                Between::Words(_) => 850.0,
                Between::Laid => 1_300.0,
            },
            Beat::Show { .. } => 60.0,
            Beat::Rest => 200.0,
        }
    }
}

/// The part of their own length these beats are played at, so that they are
/// over in good time however many there are.
pub fn pace(beats: &[Beat]) -> f64 {
    let total: f64 = beats.iter().map(Beat::millis).sum();
    (LONGEST / total.max(1.0)).clamp(FASTEST, 1.0)
}

/// The window, as far as the hand needs to know it.
pub struct View<'a> {
    /// The page the library is on; none when that is not known.
    pub page: Option<Page>,
    /// The clips selected.
    pub selection: Vec<ItemId>,
    /// Where the playhead is.
    pub playhead: Tick,
    /// The page a package's card is on.
    pub shelf: &'a dyn Fn(&str) -> Page,
}

/// An edit, taken apart into steps.
#[derive(Clone, Debug)]
pub struct Scene {
    /// The document before the edit, and after each step.
    pub docs: Vec<Document<Model>>,
    steps: Vec<Command>,
}

impl Scene {
    /// The steps `commands` come to on `before`. None when one of them does
    /// not play again there, or nothing comes of them.
    pub fn of(before: &Document<Model>, commands: &[Command]) -> Option<Scene> {
        let mut scene = Scene {
            docs: vec![before.clone()],
            steps: Vec::new(),
        };
        for command in commands {
            scene.play(command)?;
        }
        (!scene.steps.is_empty()).then_some(scene)
    }

    /// Adds one command: a batch as its pieces, when each stands on its own
    /// and together they come to the same.
    fn play(&mut self, command: &Command) -> Option<()> {
        let from = self.docs.last()?.clone();
        let whole = commands::made(&from, command).ok()?.0;
        if let Command::Batch { commands: pieces } = command
            && pieces.len() > 1
        {
            let (mut at, mut docs) = (from.clone(), Vec::new());
            for piece in pieces {
                let Ok((next, _)) = commands::made(&at, piece) else {
                    break;
                };
                at = next;
                docs.push(at.clone());
            }
            if docs.len() == pieces.len() && at.same_content(&whole) {
                for (doc, piece) in docs.into_iter().zip(pieces) {
                    self.push(doc, piece);
                }
                return Some(());
            }
        }
        self.push(whole, command);
        Some(())
    }

    fn push(&mut self, doc: Document<Model>, command: &Command) {
        if self.docs.last().is_none_or(|last| !last.same_content(&doc)) {
            self.docs.push(doc);
            self.steps.push(command.clone());
        }
    }

    /// What the hand does, on a window that is as `view` says.
    pub fn beats(&self, view: View<'_>) -> Vec<Beat> {
        let mut director = Director {
            scene: self,
            view,
            beats: Vec::new(),
            doing: None,
        };
        for step in 0..self.steps.len() {
            director.act(step);
        }
        director.beats
    }

    /// The document as the last step leaves it.
    pub fn end(&self) -> &Model {
        self.docs.last().expect("there is always the first")
    }

    /// The document after `step`, but for the clips in `without`, and with
    /// no words yet in the title `wordless`.
    pub fn shown(&self, step: usize, without: &[ItemId], wordless: Option<ItemId>) -> Model {
        let mut model = Model::clone(self.after(step));
        for id in without {
            let _ = model.items.remove(*id);
        }
        if let Some(id) = wordless {
            let _ = model.items.update(id, |item| typed(item, 0.0));
        }
        model
    }

    /// The document `t` of the way through `step`, 0 to 1.
    pub fn part_way(&self, step: usize, between: &Between, t: f64) -> Model {
        let (before, after) = (&*self.docs[step], self.after(step));
        match between {
            Between::Nothing => Model::clone(before),
            Between::Change => {
                let mut model = Model::clone(before);
                for (id, item) in changed(before, after) {
                    let _ = model.items.update(id, |held| blend(held, &item, t));
                }
                model
            }
            Between::Words(id) => {
                let mut model = Model::clone(after);
                let _ = model.items.update(*id, |item| typed(item, t));
                model
            }
            Between::Laid => {
                let mut model = Model::clone(after);
                let fresh = fresh(before, after);
                let laid = ((fresh.len() as f64 * t).round() as usize).max(1);
                for (id, _) in &fresh[laid.min(fresh.len())..] {
                    let _ = model.items.remove(*id);
                }
                model
            }
        }
    }

    fn after(&self, step: usize) -> &Model {
        &self.docs[step + 1]
    }
}

/// The clips `after` has and `before` does not, in the order they play.
fn fresh(before: &Model, after: &Model) -> Vec<(ItemId, Arc<Item>)> {
    let mut fresh: Vec<_> = after
        .items
        .iter()
        .filter(|(id, _)| !before.items.contains(*id))
        .map(|(id, item)| (id, Arc::clone(item)))
        .collect();
    fresh.sort_by_key(|(id, item)| (item.start, *id));
    fresh
}

/// The clips both have that are not as they were, as `after` has them.
fn changed(before: &Model, after: &Model) -> Vec<(ItemId, Arc<Item>)> {
    after
        .items
        .iter()
        .filter(|(id, item)| {
            before
                .items
                .get(*id)
                .is_some_and(|held| !Arc::ptr_eq(held, item) && held != *item)
        })
        .map(|(id, item)| (id, Arc::clone(item)))
        .collect()
}

/// `from` and `to`, `t` of the way between them.
fn lerp(from: f64, to: f64, t: f64) -> f64 {
    from + (to - from) * t
}

fn ticks(from: i64, to: i64, t: f64) -> i64 {
    lerp(from as f64, to as f64, t).round() as i64
}

/// A number with no keys goes over to another with none; one that rides on
/// keys stays as it is until the step lands.
fn number(held: &mut Animated<f64>, then: &Animated<f64>, t: f64) {
    if !held.is_keyed() && !then.is_keyed() {
        held.value = lerp(held.value, then.value, t);
    }
}

/// `held` on its way to being `then`: what can be part of the way there is,
/// and the rest is as it was.
fn blend(held: &mut Item, then: &Item, t: f64) {
    held.start = Tick::new(ticks(held.start.get(), then.start.get(), t));
    held.offset = Tick::new(ticks(held.offset.get(), then.offset.get(), t));
    if let Some(len) = TickLen::new(ticks(held.len.get(), then.len.get(), t)) {
        held.len = len;
    }
    if t >= 0.5 {
        held.lane = then.lane;
    }
    let (picture, to) = (&mut held.picture, &then.picture);
    number(&mut picture.offset_x, &to.offset_x, t);
    number(&mut picture.offset_y, &to.offset_y, t);
    number(&mut picture.scale, &to.scale, t);
    number(&mut picture.rotation, &to.rotation, t);
    number(&mut picture.stretch_x, &to.stretch_x, t);
    number(&mut picture.stretch_y, &to.stretch_y, t);
    number(&mut picture.opacity, &to.opacity, t);
    let (sound, to) = (&mut held.sound, &then.sound);
    number(&mut sound.volume, &to.volume, t);
    sound.fade_in = TickDur::new(ticks(sound.fade_in.get(), to.fade_in.get(), t));
    sound.fade_out = TickDur::new(ticks(sound.fade_out.get(), to.fade_out.get(), t));
    if let (Content::Title(title), Content::Title(to)) = (&mut held.content, &then.content) {
        title.font_size = lerp(title.font_size, to.font_size, t);
        title.max_width = lerp(title.max_width, to.max_width, t);
        title.stroke_width = lerp(title.stroke_width, to.stroke_width, t);
    }
}

/// A title with the first `t` of its words, as they are typed.
fn typed(item: &mut Item, t: f64) {
    if let Content::Title(title) = &mut item.content {
        let by_its_words = item.name == first_line(&title.content);
        let letters = title.content.chars().count();
        let so_far = (letters as f64 * t.clamp(0.0, 1.0)).round() as usize;
        title.content = title.content.chars().take(so_far).collect();
        // They point at words that are not there yet.
        title.runs.clear();
        title.words.clear();
        title.word_looks = None;
        if by_its_words {
            item.name = first_line(&title.content).to_owned();
        }
    }
}

/// What the lane calls a title nobody has named.
fn first_line(words: &str) -> &str {
    words.lines().next().unwrap_or_default().trim()
}

fn words(item: &Item) -> Option<&Title> {
    match &item.content {
        Content::Title(title) => Some(title),
        _ => None,
    }
}

/// The packages in `now` that `then` does not have, by the entry's own id.
fn added(then: &[Entry<Effect>], now: &[Entry<Effect>]) -> Vec<String> {
    now.iter()
        .filter_map(Entry::known)
        .filter(|effect| {
            !then
                .iter()
                .filter_map(Entry::known)
                .any(|held| held.id == effect.id)
        })
        .map(|effect| effect.package.clone())
        .collect()
}

/// Turns steps into beats, remembering what it has done to the window.
struct Director<'a> {
    scene: &'a Scene,
    view: View<'a>,
    beats: Vec<Beat>,
    doing: Option<Doing>,
}

impl Director<'_> {
    fn say(&mut self, doing: Doing) {
        if self.doing != Some(doing) {
            self.doing = Some(doing);
            self.beats.push(Beat::Say(doing));
        }
    }

    fn go(&mut self, spot: Spot) {
        self.beats.push(Beat::Go(spot));
    }

    fn click(&mut self, spot: Spot) {
        self.go(spot);
        self.beats.push(Beat::Click);
    }

    /// Turns the library to a page, by pressing its name.
    fn turn(&mut self, page: Page) {
        if self.view.page != Some(page) {
            self.click(Spot::Rail(page));
            self.beats.push(Beat::Turn(page));
            self.view.page = Some(page);
        }
    }

    /// Selects clips, by pressing the first.
    fn pick(&mut self, items: &[ItemId]) {
        let Some(first) = items.first() else {
            return;
        };
        if self.view.selection != items {
            self.click(Spot::Clip(*first, 0.4));
            self.beats.push(Beat::Select(items.to_vec()));
            self.view.selection = items.to_vec();
        }
    }

    fn scrub(&mut self, to: Tick) {
        if self.view.playhead != to {
            self.beats.push(Beat::See(to, to));
            self.go(Spot::Ruler(self.view.playhead));
            self.beats
                .extend([Beat::Press, Beat::Scrub(to), Beat::LetGo]);
            self.view.playhead = to;
        }
    }

    /// Takes the playhead to where a clip plays, when it is not there, so
    /// that what is done to it is seen: some way in, once it has come in.
    fn over(&mut self, item: &Item) {
        let Some(end) = item.end() else {
            return;
        };
        if !(item.start..end).contains(&self.view.playhead) {
            let long = end.get() - item.start.get();
            self.scrub(Tick::new(item.start.get() + long / 3));
        }
    }

    fn see(&mut self, items: &[&Item]) {
        let from = items.iter().map(|item| item.start).min();
        let to = items.iter().filter_map(|item| item.end()).max();
        if let (Some(from), Some(to)) = (from, to) {
            self.beats.push(Beat::See(from, to));
        }
    }

    fn show(&mut self, step: usize) {
        self.beats.push(Beat::Show {
            step,
            without: Vec::new(),
            wordless: None,
        });
        self.beats.push(Beat::Rest);
    }

    /// Takes hold here and lets go there, the step happening on the way.
    fn drag(&mut self, from: Spot, to: Spot, step: usize) {
        self.go(from);
        self.beats.extend([
            Beat::Press,
            Beat::Carry {
                to,
                step,
                between: Between::Change,
            },
            Beat::LetGo,
        ]);
        self.show(step);
    }

    /// Turns one of a clip's knobs.
    fn knob(&mut self, item: ItemId, section: Section, row: Row, step: usize) {
        let scene = self.scene;
        if section != Section::Sound
            && let Some(held) = scene.docs[step].items.get(item)
        {
            self.over(held);
        }
        self.pick(&[item]);
        self.beats.push(Beat::Inspect(section));
        self.drag(Spot::Row(row), Spot::Turned(row), step);
    }

    /// Lays the step's new clips from their cards, one at a time.
    fn lay(&mut self, step: usize, card: impl Fn(&Item) -> Spot) {
        let scene = self.scene;
        let fresh = fresh(&scene.docs[step], scene.after(step));
        self.see(&fresh.iter().map(|(_, item)| &**item).collect::<Vec<_>>());
        // Words are typed once the title is there, when there is one title.
        let wordless = match fresh.as_slice() {
            [(id, item)] if words(item).is_some_and(|title| !title.content.is_empty()) => Some(*id),
            _ => None,
        };
        for (n, (_, item)) in fresh.iter().enumerate().take(CARRIED) {
            self.go(card(item));
            self.beats.extend([
                Beat::Press,
                Beat::Carry {
                    to: Spot::Lane(item.lane, item.start),
                    step,
                    between: Between::Nothing,
                },
                Beat::LetGo,
            ]);
            let left = if n + 1 == CARRIED { fresh.len() } else { n + 1 };
            let without = fresh[left.min(fresh.len())..].iter().map(|(id, _)| *id);
            self.beats.push(Beat::Show {
                step,
                without: without.collect(),
                wordless,
            });
            // Its lane may be one that is there from now on.
            self.beats.push(Beat::Reveal(item.lane));
        }
        if fresh.is_empty() {
            self.show(step);
        }
        self.beats.push(Beat::Rest);
        if let [(_, item)] = fresh.as_slice()
            && !matches!(item.content, Content::Media(_))
        {
            self.over(item);
        }
        if let Some(title) = wordless {
            self.say(Doing::Writing);
            self.pick(&[title]);
            self.write(title, step);
        }
    }

    /// Types a title's words, as the step leaves them.
    fn write(&mut self, title: ItemId, step: usize) {
        let scene = self.scene;
        if let Some(item) = scene.after(step).items.get(title) {
            self.over(item);
        }
        self.beats.push(Beat::Inspect(Section::Words));
        self.click(Spot::Row(Row::Words));
        self.beats.push(Beat::Carry {
            to: Spot::Row(Row::Words),
            step,
            between: Between::Words(title),
        });
        self.show(step);
    }

    /// Carries a package's card onto a clip.
    fn treat(&mut self, item: ItemId, package: &str, step: usize) {
        self.say(Doing::Treating);
        let scene = self.scene;
        if let Some(held) = scene.docs[step].items.get(item) {
            self.over(held);
        }
        self.turn((self.view.shelf)(package));
        self.go(Spot::Card(package.to_owned()));
        self.beats.extend([
            Beat::Press,
            Beat::Carry {
                to: Spot::Clip(item, 0.5),
                step,
                between: Between::Nothing,
            },
            Beat::LetGo,
        ]);
        self.show(step);
    }

    /// What the hand does for one step.
    fn act(&mut self, step: usize) {
        let scene = self.scene;
        let (before, after) = (&*scene.docs[step], scene.after(step));
        match &scene.steps[step] {
            Command::AddMedia { .. }
            | Command::AddMediaUnder { .. }
            | Command::FillSlot { .. }
            | Command::AddFont { .. } => {
                self.say(Doing::Importing);
                self.turn(Page::Media);
                self.click(Spot::Import);
                self.show(step);
            }
            Command::RemoveMedia { media } => {
                self.say(Doing::Removing);
                self.turn(Page::Media);
                self.click(Spot::File(*media));
                self.show(step);
            }

            Command::AddClip { .. }
            | Command::AddClipAtFirstFree { .. }
            | Command::AddClipsInSequence { .. } => {
                self.say(Doing::Placing);
                self.turn(Page::Media);
                self.lay(step, |item| match &item.content {
                    Content::Media(cut) => Spot::File(cut.media),
                    _ => Spot::FirstCard,
                });
            }
            Command::AddTextClip { .. } => {
                self.say(Doing::Writing);
                self.turn(Page::Text);
                self.lay(step, |_| Spot::FirstCard);
            }
            Command::AddShapeClip { .. } => {
                self.say(Doing::Placing);
                self.turn(Page::Stickers);
                self.lay(step, |_| Spot::FirstCard);
            }
            Command::AddLayerClip { package, .. } | Command::AddTransitionClip { package, .. } => {
                self.say(Doing::Treating);
                self.turn((self.view.shelf)(package));
                self.lay(step, |_| Spot::Card(package.clone()));
            }
            Command::PlaceCaptions { .. } => {
                self.say(Doing::Captioning);
                self.turn(Page::Captions);
                self.click(Spot::FirstCard);
                let fresh = fresh(before, after);
                self.see(&fresh.iter().map(|(_, item)| &**item).collect::<Vec<_>>());
                if let (Some((id, first)), Some((_, last))) = (fresh.first(), fresh.last()) {
                    // The first alone, for their lane to be there and in
                    // view, and then the rest one after another.
                    self.beats.push(Beat::Show {
                        step,
                        without: fresh[1..].iter().map(|(id, _)| *id).collect(),
                        wordless: None,
                    });
                    self.go(Spot::Clip(*id, 0.5));
                    self.beats.push(Beat::Carry {
                        to: Spot::Lane(last.lane, last.end().unwrap_or(last.start)),
                        step,
                        between: Between::Laid,
                    });
                    self.show(step);
                    self.over(first);
                } else {
                    self.show(step);
                }
            }

            Command::EditCaptions { .. } | Command::SetCaptionLook { .. } => {
                self.say(Doing::Captioning);
                self.turn(Page::Captions);
                self.click(Spot::FirstCard);
                self.show(step);
            }

            Command::SplitClips { items, at } => {
                self.say(Doing::Cutting);
                self.see(&held(before, items));
                self.pick(items);
                self.scrub(*at);
                self.click(Spot::Tool(Tool::Split));
                self.show(step);
            }
            Command::FreezeFrame { at, item, .. } => {
                self.say(Doing::Cutting);
                self.pick(&[*item]);
                self.scrub(*at);
                self.click(Spot::Tool(Tool::Mirror));
                self.show(step);
            }
            Command::CutOut { items, spans } => {
                self.say(Doing::Cutting);
                self.pick(items);
                // The first cuts one by one, and then what they leave.
                for (from, _) in spans.iter().take(3) {
                    self.scrub(*from);
                    self.click(Spot::Tool(Tool::Split));
                }
                self.click(Spot::Tool(Tool::Trash));
                self.show(step);
            }
            Command::RemoveClips { items, .. } => {
                self.say(Doing::Removing);
                self.see(&held(before, items));
                self.pick(items);
                self.click(Spot::Tool(Tool::Trash));
                self.show(step);
                self.view.selection.clear();
            }
            Command::TrimClip { item, edge, .. } => {
                self.say(Doing::Trimming);
                self.see(&held(before, &[*item]));
                self.pick(&[*item]);
                self.drag(Spot::Edge(*item, *edge), Spot::Edge(*item, *edge), step);
            }
            Command::MoveClips { moves } | Command::MoveClipsToNewTrack { moves, .. } => {
                self.say(Doing::Moving);
                let items: Vec<ItemId> = moves.iter().map(|moved| moved.item).collect();
                let mut both = held(before, &items);
                both.extend(held(after, &items));
                self.see(&both);
                self.pick(&items);
                if let Some(first) = items.first() {
                    self.drag(Spot::Clip(*first, 0.4), Spot::Clip(*first, 0.4), step);
                }
            }

            Command::SetClipTransform {
                item,
                offset_x,
                offset_y,
                rotation,
                scale,
                stretch_x,
                stretch_y,
            } => {
                self.say(Doing::Adjusting);
                let placed = offset_x.is_some() || offset_y.is_some();
                let sized = scale.is_some() || stretch_x.is_some() || stretch_y.is_some();
                if placed && let (Some(was), Some(is)) = (place(before, *item), place(after, *item))
                {
                    if let Some(held) = before.items.get(*item) {
                        self.over(held);
                    }
                    self.pick(&[*item]);
                    self.beats.push(Beat::Inspect(Section::Basic));
                    self.drag(Spot::Stage(was.0, was.1), Spot::Stage(is.0, is.1), step);
                } else {
                    let row = match (sized, rotation) {
                        (false, Some(_)) => Row::Turn,
                        _ => Row::Scale,
                    };
                    self.knob(*item, Section::Basic, row, step);
                }
            }
            Command::FrameClip { item, .. } => {
                self.say(Doing::Adjusting);
                self.knob(*item, Section::Basic, Row::Scale, step);
            }
            Command::SetClipSpeed { item, .. } | Command::SetClipSpeedCurve { item, .. } => {
                self.say(Doing::Adjusting);
                self.knob(*item, Section::Basic, Row::Speed, step);
            }
            Command::SetClipKey { item, at, .. } => {
                self.say(Doing::Adjusting);
                self.pick(&[*item]);
                if let Some(held) = before.items.get(*item)
                    && let Some(into) = at.checked_since(held.offset)
                    && let Some(moment) = held.start.checked_add(into)
                {
                    self.scrub(moment);
                }
                self.beats.push(Beat::Inspect(Section::Basic));
                self.click(Spot::Row(Row::Scale));
                self.show(step);
            }
            Command::SetClipVoice { item, .. } => {
                self.say(Doing::Sound);
                self.knob(*item, Section::Sound, Row::Volume, step);
            }
            Command::StyleTextRange { item, .. } | Command::ClearTextStyles { item, .. } => {
                self.say(Doing::Writing);
                self.knob(*item, Section::Words, Row::Words, step);
            }
            Command::UpdateClip { item, patch } => self.patched(*item, patch, step),

            Command::SetEffectKey { item, .. }
            | Command::ClearEffectKey { item, .. }
            | Command::ClearEffectKeys { item, .. } => {
                self.say(Doing::Treating);
                self.pick(&[*item]);
                self.beats.push(Beat::Inspect(Section::Effects));
                self.show(step);
            }
            Command::ClearClipKey { item, .. }
            | Command::ClearClipKeys { item, .. }
            | Command::SetMaskKey { item, .. }
            | Command::ClearMaskKey { item, .. }
            | Command::ClearMaskKeys { item, .. }
            | Command::SetClipCutout { item, .. }
            | Command::SetClipStabilize { item, .. }
            | Command::AddCutoutStroke { item, .. }
            | Command::ReplaceClipMedia { item, .. }
            | Command::SetClipEnhanced { item, .. }
            | Command::DetachAudio { item }
            | Command::ReattachAudio { item } => {
                self.say(Doing::Adjusting);
                self.pick(&[*item]);
                self.beats.push(Beat::Inspect(Section::Basic));
                self.show(step);
            }
            Command::DuplicateClips { items }
            | Command::MergeClips { items }
            | Command::ConsolidateClips { items, .. } => {
                self.say(Doing::Placing);
                self.see(&held(before, items));
                self.pick(items);
                self.show(step);
            }

            Command::AddTrack { .. } => {
                self.say(Doing::Arranging);
                self.click(Spot::Tool(Tool::AddLane));
                self.show(step);
            }
            Command::RemoveTrack { lane } | Command::SetTrackFlag { lane, .. } => {
                self.say(Doing::Arranging);
                self.click(Spot::Head(*lane));
                self.show(step);
            }
            Command::SetTimelineLinkage { .. } => {
                self.say(Doing::Arranging);
                self.click(Spot::Tool(Tool::Linkage));
                self.show(step);
            }
            Command::SetTimelineVideo { .. } => {
                self.say(Doing::Arranging);
                self.click(Spot::Tool(Tool::Modify));
                self.show(step);
            }
            _ => {
                self.say(Doing::Arranging);
                self.show(step);
            }
        }
    }

    /// A clip whose settings are written in one go: the hand goes to what
    /// changed.
    fn patched(&mut self, item: ItemId, patch: &ItemPatch, step: usize) {
        let scene = self.scene;
        let (before, after) = (&*scene.docs[step], scene.after(step));
        let (Some(was), Some(is)) = (before.items.get(item), after.items.get(item)) else {
            self.show(step);
            return;
        };
        if let Some(package) = added(&was.effects, &is.effects).first() {
            self.treat(item, package, step);
            self.pick(&[item]);
            self.beats.push(Beat::Inspect(Section::Effects));
        } else if let Some(package) = added(&was.filters, &is.filters).first() {
            self.treat(item, package, step);
            self.pick(&[item]);
            self.beats.push(Beat::Inspect(Section::SoundEffects));
        } else if let (Some(Some(cut)), None) = (&patch.cut_in, &was.cut_in) {
            // Where one picture is going over to the other.
            self.scrub(was.start);
            self.treat(item, &cut.effect.package, step);
        } else if patch.effects.is_some() {
            self.say(Doing::Treating);
            self.over(was);
            self.pick(&[item]);
            self.beats.push(Beat::Inspect(Section::Effects));
            self.show(step);
        } else if words(was).map(|title| &title.content) != words(is).map(|title| &title.content) {
            self.say(Doing::Writing);
            self.pick(&[item]);
            self.write(item, step);
        } else if patch.title.is_some() {
            self.say(Doing::Writing);
            self.knob(item, Section::Words, Row::Words, step);
        } else if patch.volume.is_some()
            || patch.muted.is_some()
            || patch.fade_in.is_some()
            || patch.fade_out.is_some()
            || patch.stream.is_some()
            || patch.filters.is_some()
        {
            self.say(Doing::Sound);
            self.knob(item, Section::Sound, Row::Volume, step);
        } else if patch.opacity.is_some() || patch.blend.is_some() {
            self.say(Doing::Adjusting);
            self.knob(item, Section::Basic, Row::Opacity, step);
        } else {
            self.say(Doing::Adjusting);
            self.over(was);
            self.pick(&[item]);
            self.beats.push(Beat::Inspect(match patch.motion {
                Some(_) => Section::Animate,
                None => Section::Basic,
            }));
            self.show(step);
        }
    }
}

/// These clips, as the document has them.
fn held<'a>(model: &'a Model, items: &[ItemId]) -> Vec<&'a Item> {
    items
        .iter()
        .filter_map(|id| model.items.get(*id).map(|item| &**item))
        .collect()
}

/// Where a clip's picture is centred, as shares of the frame; none when it
/// moves by itself.
fn place(model: &Model, item: ItemId) -> Option<(f32, f32)> {
    let picture = &model.items.get(item)?.picture;
    (!picture.offset_x.is_keyed() && !picture.offset_y.is_keyed()).then(|| {
        (
            (0.5 + picture.offset_x.value).clamp(0.02, 0.98) as f32,
            (0.5 + picture.offset_y.value).clamp(0.02, 0.98) as f32,
        )
    })
}

/// The hand reading the timeline from one end to the other.
pub fn glance(model: &Model) -> Vec<Beat> {
    let mut items: Vec<&Arc<Item>> = model.items.iter().map(|(_, item)| item).collect();
    items.sort_by_key(|item| item.start);
    let mut beats = vec![Beat::Say(Doing::Looking)];
    if let (Some(first), Some(last)) = (items.first(), items.last()) {
        beats.push(Beat::Go(Spot::Lane(first.lane, first.start)));
        beats.push(Beat::Go(Spot::Lane(last.lane, last.start)));
    }
    beats
}

/// The hand taking the playhead from one moment to another, to see the
/// frame there.
pub fn check(from: Tick, at: Tick) -> Vec<Beat> {
    vec![
        Beat::Say(Doing::Checking),
        Beat::See(at, at),
        Beat::Go(Spot::Ruler(from)),
        Beat::Press,
        Beat::Scrub(at),
        Beat::LetGo,
    ]
}

/// The hand on a button.
pub fn press(doing: Doing, tool: Tool) -> Vec<Beat> {
    vec![Beat::Say(doing), Beat::Go(Spot::Tool(tool)), Beat::Click]
}

#[cfg(test)]
mod tests;
