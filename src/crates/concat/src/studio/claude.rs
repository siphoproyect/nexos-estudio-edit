// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! The Claude button, and this window's end of what it is for: Claude, from
//! its own app, edits the project on screen while the person watches.
//!
//! The button opens a chat with the project written in. What reaches back is
//! the connector the Claude app has installed, which runs this program as
//! `--mcp` in a process of its own. That process finds this window
//! ([`concat_server::screens`]), or opens one, and has it make the edits:
//! each is acted out first ([`super::hand`]), and is a step of undo like the
//! person's own.

use std::cell::RefCell;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError, mpsc};
use std::time::{Duration, Instant};

use concat_api::{Act, Live, Visit};
use concat_doc::Document;
use concat_host::claude::{self, Connected};
use slint::ComponentHandle;

use super::{Confirm, Studio, hand, same_folder};
use crate::i18n::{t, tf};
use crate::start_watch::DREW;
use crate::ui::{ConfirmData, Glyph};
use crate::{App, host, platform};

/// How long Claude is kept waiting for the window's thread, which a file
/// dialog holds for as long as it is open.
const PATIENCE: Duration = Duration::from_secs(10);

/// How long it is waited for before an edit is made without acting it out.
const HELD: Duration = Duration::from_secs(2);

/// How long a window that has just come up has for all of that, and to draw
/// for the first time: the first frames after it is installed can hold its
/// thread for many seconds, and until they are done there is nothing for
/// the person to see.
const COMING_UP: Duration = Duration::from_secs(45);

/// Set for a window that is opened for Claude to work in, which lends its
/// project whatever connector it was asked through.
pub const LEND: &str = "CONCAT_LEND_SCREEN";

thread_local! {
    /// The project Claude had this window open, if that is how it was opened.
    static BROUGHT: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// How long after the connector was handed over the window looks out for it.
const INSTALLING: Duration = Duration::from_secs(10 * 60);

/// What the button has to ask before there can be a chat.
#[derive(Clone, Debug, PartialEq)]
pub enum Ask {
    /// To get the Claude app, which is not on this computer.
    GetApp,
    /// To let the Claude app, `app`, use this editor: for the first time, or
    /// `again` because this build brings a newer connector.
    Connect { app: PathBuf, again: bool },
}

impl Ask {
    /// The question, as the sheet shows it.
    pub(super) fn data(&self) -> ConfirmData {
        let (title, message, action) = match self {
            Ask::GetApp => (
                t("claude.getAppTitle"),
                t("claude.getAppMessage"),
                t("claude.getApp"),
            ),
            Ask::Connect { again: false, .. } => (
                t("claude.connectTitle"),
                t("claude.connectMessage"),
                t("claude.connect"),
            ),
            Ask::Connect { again: true, .. } => (
                t("claude.updateTitle"),
                t("claude.updateMessage"),
                t("claude.update"),
            ),
        };
        ConfirmData {
            open: true,
            title: title.into(),
            message: message.into(),
            action: action.into(),
            calm: true,
            glyph: Glyph::Chat,
            ..Default::default()
        }
    }
}

impl Studio {
    /// The button was pressed.
    pub fn claude_pressed(&mut self) {
        self.lend_screen();
        let dirs = self.host.dirs.clone();
        host::spawn(
            move || (claude::app(), claude::connected(&dirs)),
            |studio, window, _, (app, connected)| match app {
                None => studio.confirm = Some(Confirm::Claude(Ask::GetApp)),
                Some(_) if connected == Connected::Yes => {
                    // It can take the app a while to come up.
                    studio.notify(&t("claude.opening"), false);
                    studio.open_claude(window);
                }
                Some(app) => {
                    let again = connected == Connected::Outdated;
                    studio.confirm = Some(Confirm::Claude(Ask::Connect { app, again }));
                }
            },
        );
    }

    /// The answer to an [`Ask`] was yes.
    pub(super) fn claude_accepted(&mut self, ask: Ask) {
        match ask {
            Ask::GetApp => {
                if let Err(error) = platform::open_link(claude::DOWNLOAD) {
                    self.notify(
                        &tf("start.couldNotOpenLink", &[&claude::DOWNLOAD, &error]),
                        true,
                    );
                }
            }
            Ask::Connect { app, .. } => self.connect_claude(app),
        }
    }

    /// A chat in the Claude app, beside `window`, with what is on screen
    /// written in and what to do with it left for the person to say.
    fn open_claude(&mut self, window: &App) {
        let words = match &self.session {
            Some(session) => tf("claude.askEdit", &[&self.project_name, &session.path()]),
            None => t("claude.askNew"),
        };
        match platform::open_claude(&claude::chat_link(&words)) {
            Ok(()) => platform::claude_beside(ComponentHandle::window(window)),
            Err(error) => self.notify(&tf("claude.couldNotOpen", &[&error]), true),
        }
    }

    /// Hands the connector to the Claude app, `app`, and opens the chat once
    /// Claude has it going.
    fn connect_claude(&mut self, app: PathBuf) {
        /// Somebody is on the look-out already: the connector was handed
        /// over a second time.
        static WAITING: AtomicBool = AtomicBool::new(false);

        self.notify(&t("claude.connecting"), false);
        let dirs = self.host.dirs.clone();
        // A thread of its own: it waits on a person.
        let started = std::thread::Builder::new()
            .name("claude connector".to_owned())
            .spawn(move || {
                if let Err(error) = claude::offer_connector(&dirs, &app) {
                    log::warn!("claude: the connector could not be handed over: {error}");
                    host::on_ui(move |studio, _, _| {
                        studio.notify(&tf("claude.couldNotConnect", &[&error]), true);
                    });
                    return;
                }
                if WAITING.swap(true, Ordering::AcqRel) {
                    return;
                }
                let handed = Instant::now();
                let connected = || claude::connected(&dirs) == Connected::Yes;
                while !connected() && handed.elapsed() < INSTALLING {
                    std::thread::sleep(Duration::from_secs(1));
                }
                WAITING.store(false, Ordering::Release);
                if connected() {
                    log::info!("claude: connected");
                    host::on_ui(|studio, window, _| {
                        studio.notify(&t("claude.connected"), false);
                        studio.open_claude(window);
                    });
                }
            });
        if let Err(error) = started {
            self.notify(&tf("claude.couldNotConnect", &[&error]), true);
        }
    }

    /// Lends the project on screen to Claude from the start of the run, once
    /// the person has connected it.
    pub fn greet_claude(&mut self) {
        let for_claude = std::env::var_os(LEND).is_some();
        if for_claude && let Some(session) = &self.session {
            BROUGHT.set(Some(session.path().to_owned()));
        }
        if for_claude || claude::connected(&self.host.dirs) != Connected::No {
            self.lend_screen();
        }
    }

    /// Has this window make the edits Claude asks for, from now on: a server
    /// that only this computer reaches, and only with its token.
    fn lend_screen(&mut self) {
        if self.host.claude.is_some() {
            return;
        }
        let me = std::process::id();
        let config = concat_server::Config {
            json: Some(([127, 0, 0, 1], 0).into()),
            discovery: Some(concat_server::screens::listing(&self.host.dirs.config, me)),
            ..Default::default()
        };
        let exporter = self.host.exporter.clone();
        let open_projects = self.host.open_projects.clone();
        let started = concat_server::Server::start(config, move |events| {
            let told = Arc::clone(&events);
            let mut api = concat_api::Api::new(Arc::new(move |event| {
                hand::tell(&event);
                told(event);
            }))?;
            api.share_exporter(exporter);
            api.share_open_projects(open_projects);
            api.share_screen(Box::new(Screen));
            Ok(api)
        });
        match started {
            Ok(server) => {
                log::info!("claude: the project on screen can be edited from the Claude app");
                self.host.claude = Some(server);
            }
            Err(error) => log::warn!(
                "claude: the project on screen cannot be edited from the Claude app: {error}"
            ),
        }
    }

    /// The window is on its way out, and takes no more from Claude: nor a
    /// project from the next window, which would go down with this one.
    pub fn stop_lending(&mut self) {
        if let Some(server) = self.host.claude.take() {
            server.stop_detached();
        }
    }

    /// Runs `visit` on the project open at `path` and brings the window up
    /// to what it did, as it is after an edit made here. False when that is
    /// not the project open.
    fn visited(&mut self, path: &str, visit: Visit) -> bool {
        hand::land(self);
        // Words still being typed are the project's already.
        self.flush_commit();
        let selection = self.selected_ids();
        let Some(session) = self
            .session
            .as_mut()
            .filter(|session| same_folder(session.path(), path))
        else {
            return false;
        };
        session.set_selection(selection);
        let before = session.document();
        visit(session);
        let changed = !Document::ptr_eq(&session.document(), &before);
        // Saved under another name.
        if session.name() != self.project_name {
            self.project_name = session.name().to_owned();
        }
        if changed {
            let step = session.undo_label().unwrap_or("nothing done yet");
            log::info!("edit: asked by Claude; the last step is now: {step}");
            self.echo = None;
            self.last_commit = None;
            self.refresh_document();
            self.after_change();
        }
        true
    }

    /// Opens the project at `path`, unless the person has another one here.
    fn bring_up(&mut self, path: &str) -> Result<(), String> {
        if let Some(open) = &self.session {
            if same_folder(open.path(), path) {
                return Ok(());
            }
            if !self.only_looked_at() {
                return Err("the window has another project open".to_owned());
            }
        }
        self.open_project_at(path)?;
        BROUGHT.set(Some(path.to_owned()));
        Ok(())
    }

    /// The project here is one Claude opened, and nobody has done anything
    /// to it: it gives its place to the next. Claude looking for something
    /// in one project after another goes through them in one window.
    fn only_looked_at(&self) -> bool {
        let Some(open) = &self.session else {
            return false;
        };
        let brought = |by_claude: &Option<String>| {
            by_claude
                .as_deref()
                .is_some_and(|path| same_folder(path, open.path()))
        };
        BROUGHT.with_borrow(brought)
            && !open.can_undo()
            && !open.can_redo()
            && !self.playing
            && !self.export.open
            && !self.settings.open
            && self.confirm.is_none()
    }
}

/// This window, to the API it serves Claude with.
struct Screen;

impl Live for Screen {
    fn visit(&self, path: &str, visit: Visit) -> Result<(), String> {
        let path = path.to_owned();
        on_screen(move |studio, _| {
            if let Some(why) = hand::refused() {
                Err(why)
            } else if studio.visited(&path, visit) {
                Ok(())
            } else {
                Err(format!("{path} is not open in the window any more"))
            }
        })
    }

    fn show(&self, path: &str) -> Result<(), String> {
        let path = path.to_owned();
        on_screen(move |studio, app| {
            studio.bring_up(&path)?;
            platform::bring_forward(ComponentHandle::window(app));
            Ok(())
        })
    }

    fn perform(&self, path: &str, act: Act) {
        drawn();
        let (done, over) = mpsc::channel::<()>();
        let (path, plan) = (path.to_owned(), hand::Plan::from(act));
        // Whoever gets to it first: the window, or this giving up on it.
        let taken = Arc::new(AtomicBool::new(false));
        let begun = Arc::clone(&taken);
        hand::on_shell(move |shell, app| {
            let here = (shell.studio.borrow().session.as_ref())
                .is_some_and(|session| same_folder(session.path(), &path));
            if here && !begun.swap(true, Ordering::AcqRel) {
                hand::begin(shell, app, plan, done);
            }
        });
        // Nothing is ever sent: it is over when nobody holds the other end.
        if over.recv_timeout(patience(HELD)) == Err(mpsc::RecvTimeoutError::Timeout)
            && taken.swap(true, Ordering::AcqRel)
        {
            let _ = over.recv_timeout(hand::PATIENCE);
        }
    }
}

/// Waits for the window to have drawn, once.
fn drawn() {
    let asked = Instant::now();
    while !DREW.load(Ordering::Relaxed) {
        if asked.elapsed() > COMING_UP {
            DREW.store(true, Ordering::Relaxed);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// `usual`, or as long as a window takes to come up when Claude has only
/// begun to ask for things in this one.
fn patience(usual: Duration) -> Duration {
    static BEGAN: OnceLock<Instant> = OnceLock::new();
    match BEGAN.get_or_init(Instant::now).elapsed() < COMING_UP {
        true => COMING_UP,
        false => usual,
    }
}

/// Runs `body` on the window's thread and waits for what it says.
fn on_screen(
    body: impl FnOnce(&mut Studio, &App) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    drawn();
    let body = Arc::new(Mutex::new(Some(body)));
    let (answer, answered) = mpsc::channel();
    let turn = Arc::clone(&body);
    host::on_ui(move |studio, app, _| {
        let body = turn.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(body) = body {
            let _ = answer.send(body(studio, app));
        }
    });
    if let Ok(said) = answered.recv_timeout(patience(PATIENCE)) {
        return said;
    }
    // Taken back, so that it is not done later behind the back of whoever
    // is told now that it was not. Unless it has just begun.
    let begun = body
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take()
        .is_none();
    let busy = "the window is busy, perhaps with a dialog the person has open in it, so nothing was done: try again once it is closed";
    match begun {
        true => answered.recv().unwrap_or_else(|_| Err(busy.to_owned())),
        false => Err(busy.to_owned()),
    }
}
