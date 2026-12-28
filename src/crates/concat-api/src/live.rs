// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! The project a window has on screen, worked on from outside while the
//! person watches.
//!
//! An [`Api`] keeps a session for each project it opens. The one a window
//! has open is the window's, and lives on the window's thread; an API the
//! window embeds is refused that folder. Given a way to [`Live::visit`] the
//! window's session, the API serves that project too: each request is run on
//! a [`Session::twin`] of it, where a file can be probed or a frame drawn
//! without holding the window up, and what the request changed is then done
//! to the window's own session, as one step the person can undo. When they
//! edited something in between, the request is run again on what they left.

use std::path::{Path, PathBuf};

use concat_doc::Document;
use concat_doc::commands::Command as DocCommand;
use concat_doc::model::Model;
use concat_host::projects;
use concat_host::session::{self, Session};

use crate::message::{ApiError, Done, ExportSpec, Reply, Request};
use crate::{Api, Holder, key_of, not_open, refused, view_of};

/// How many times a request is run again because the person's edits kept
/// getting there first.
const ATTEMPTS: usize = 6;

/// What is done on the window's thread with its session.
pub type Visit = Box<dyn FnOnce(&mut Session) + Send>;

/// What a request comes to, for the window to act out in front of the person
/// it is done for.
pub enum Act {
    /// The project is read, or the frame at `time` looked at.
    Look {
        /// The frame's moment, in seconds.
        time: Option<f64>,
    },
    /// The last step is taken back; or, without `back`, done again.
    Step {
        /// Which way.
        back: bool,
    },
    /// These edits are made, on this document.
    Edit {
        /// The document as they find it.
        before: Document<Model>,
        /// The edits, in order.
        commands: Vec<DocCommand>,
    },
    /// The video is written.
    Export(Box<ExportSpec>),
}

/// A window, for the [`Api`] it embeds.
pub trait Live: Send {
    /// Runs `visit` on the project the window has open at `path`, on the
    /// window's thread, and brings the window up to what it changed. An
    /// error, and `visit` not run, when that is not the project it has open
    /// or it does not answer.
    fn visit(&self, path: &str, visit: Visit) -> Result<(), String>;

    /// Brings the project at `path` up in the window, in front of the
    /// person: opened there first, if the window has none open. An error
    /// when it has another one.
    fn show(&self, path: &str) -> Result<(), String>;

    /// Acts out what is about to be done to the project open at `path`, and
    /// comes back when it is time to do it. Only shown: what is done is
    /// done by [`Live::visit`], whether or not this showed anything.
    fn perform(&self, path: &str, act: Act) {
        let _ = (path, act);
    }
}

impl Request {
    /// The project folder a request is about, for one about a project that
    /// is there already.
    pub fn project(&self) -> Option<&str> {
        match self {
            Request::ProjectOpen { path }
            | Request::ProjectClose { path, .. }
            | Request::ProjectGet { path }
            | Request::ProjectDocument { path }
            | Request::ProjectSave { path, .. }
            | Request::ProjectSetVideo { path, .. }
            | Request::ProjectCover { path, .. }
            | Request::EditApply { path, .. }
            | Request::EditUndo { path }
            | Request::EditRedo { path }
            | Request::MediaImport { path, .. }
            | Request::ClipsBounds { path }
            | Request::ClipsFreeze { path, .. }
            | Request::ClipsReplace { path, .. }
            | Request::ClipsReverse { path, .. }
            | Request::ClipsUseReversed { path, .. }
            | Request::TemplateSave { path, .. }
            | Request::ExportRun { path, .. }
            | Request::CaptionsTranscribe { path, .. }
            | Request::CaptionsPlace { path, .. }
            | Request::CaptionsImport { path, .. }
            | Request::CaptionsList { path, .. }
            | Request::CaptionsEdit { path, .. }
            | Request::SpeechSpeak { path, .. }
            | Request::PreviewFrame { path, .. } => Some(path),
            Request::MediaPeaks { path, .. } => path.as_deref(),
            _ => None,
        }
    }

    /// The folder of the project a request makes, for one that makes one.
    pub fn makes(&self) -> Option<PathBuf> {
        match self {
            Request::ProjectCreate { location, name, .. }
            | Request::TemplateInstantiate { location, name, .. } => {
                Some(Path::new(location).join(projects::folder_name(name)))
            }
            _ => None,
        }
    }
}

impl Api {
    /// Serves the project this process's window has open as well, through
    /// `live`; and [`Request::ProjectOpen`] brings a project up in the
    /// window, rather than open it here. The register the window claims its
    /// project in is to be shared too ([`Api::share_open_projects`]).
    pub fn share_screen(&mut self, live: Box<dyn Live>) {
        self.live = Some(live);
    }

    /// Runs `request` on the project on screen, when it is about that one.
    pub(crate) fn run_on_screen(&mut self, request: &Request) -> Option<Result<Reply, ApiError>> {
        let live = self.live.as_ref()?;
        let path = request.project()?;
        match (request, self.open.holder(path)) {
            (Request::ProjectOpen { .. }, None | Some(Holder::Window)) => {
                if let Err(why) = live.show(path) {
                    return Some(Err(refused(why)));
                }
            }
            (_, Some(Holder::Window)) => {}
            _ => return None,
        }
        Some(self.on_screen(path, request))
    }

    fn on_screen(&mut self, path: &str, request: &Request) -> Result<Reply, ApiError> {
        match request {
            // It is the person's to close. The window saves as it goes.
            Request::ProjectClose { .. } => return Ok(Reply::Done(Done {})),
            Request::ProjectSave { name, .. } => {
                let name = name.clone();
                let save = self.visit(path, move |window| window.prepare_save(name.as_deref()))?;
                session::write_save(&save).map_err(ApiError::failed)?;
                return Ok(Reply::Done(Done {}));
            }
            Request::EditUndo { .. } | Request::EditRedo { .. } => {
                let back = matches!(request, Request::EditUndo { .. });
                self.perform(path, Act::Step { back });
                let view = self.visit(path, move |window| {
                    if back {
                        window.undo()
                    } else {
                        window.redo()
                    };
                    view_of(window, None)
                })?;
                return Ok(Reply::View(Box::new(view)));
            }
            Request::ProjectGet { .. } | Request::ProjectDocument { .. } => {
                self.perform(path, Act::Look { time: None });
            }
            Request::PreviewFrame { time, .. } => {
                self.perform(path, Act::Look { time: Some(*time) });
            }
            Request::ExportRun { spec, .. } => {
                self.perform(path, Act::Export(Box::new(spec.clone())));
            }
            _ => {}
        }
        let key = key_of(path);
        for attempt in 0..ATTEMPTS {
            let (twin, can_undo, can_redo) = self.visit(path, |window| {
                (window.twin(), window.can_undo(), window.can_redo())
            })?;
            let base = twin.document();
            self.sessions.insert(key.clone(), twin);
            let outcome = self.run(request.clone());
            let twin = self.sessions.remove(&key);
            let mut reply = outcome?;
            let made = twin.map(|twin| twin.made().to_vec()).unwrap_or_default();
            let changed = !made.is_empty();
            // Once: run again because of the person's own edits, it is they
            // who are busy, and it is the same thing over.
            if changed && attempt == 0 {
                let act = Act::Edit {
                    before: base.clone(),
                    commands: made.clone(),
                };
                self.perform(path, act);
            }
            if changed
                && !self
                    .visit(path, move |window| window.take_up(&base, &made))?
                    .map_err(refused)?
            {
                continue;
            }
            // The history is the window's, not the twin's.
            if let Reply::View(view) = &mut reply {
                view.can_undo = can_undo || changed;
                view.can_redo = can_redo && !changed;
            }
            return Ok(reply);
        }
        Err(refused(
            "the person is editing this project right now, so the change was not made: try it again in a moment"
                .to_owned(),
        ))
    }

    fn perform(&self, path: &str, act: Act) {
        if let Some(live) = &self.live {
            live.perform(path, act);
        }
    }

    /// Asks the window's session something, or does something to it.
    fn visit<T: Send + 'static>(
        &self,
        path: &str,
        visit: impl FnOnce(&mut Session) -> T + Send + 'static,
    ) -> Result<T, ApiError> {
        let live = self.live.as_ref().ok_or_else(|| not_open(path))?;
        let (answer, answered) = std::sync::mpsc::channel();
        live.visit(
            path,
            Box::new(move |window| {
                let _ = answer.send(visit(window));
            }),
        )
        .map_err(refused)?;
        answered.try_recv().map_err(|_| not_open(path))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use concat_host::AppDirs;

    use super::*;
    use crate::{Command, EditorView, ErrorCode, OpenProjects, Response};

    /// A window as the API sees one: the session it has open, if any, in the
    /// register it shares. `meddle` is what the person does right after the
    /// API has looked, each time it does.
    #[derive(Clone)]
    struct Window {
        session: Arc<Mutex<Option<Session>>>,
        open: OpenProjects,
        meddle: Arc<Mutex<Vec<DocCommand>>>,
        /// What it was asked to act out, and how many timelines there were
        /// by then.
        acted: Arc<Mutex<Vec<(&'static str, usize)>>>,
    }

    impl Window {
        fn open_at(&self, path: &str) {
            let info = projects::open(path).expect("a project");
            self.open.claim(path, Holder::Window).expect("free");
            *self.session.lock().expect("the window") =
                Some(Session::open_info(&info).expect("opens"));
        }

        fn timelines(&self) -> usize {
            let session = self.session.lock().expect("the window");
            session
                .as_ref()
                .expect("open")
                .document()
                .sequences
                .iter()
                .count()
        }
    }

    impl Live for Window {
        fn visit(&self, path: &str, visit: Visit) -> Result<(), String> {
            let mut session = self.session.lock().expect("the window");
            let session = session
                .as_mut()
                .filter(|session| Path::new(session.path()) == Path::new(path))
                .ok_or("not open")?;
            visit(session);
            if let Some(command) = self.meddle.lock().expect("the person").pop() {
                session.apply(&command).expect("the person's edit");
            }
            Ok(())
        }

        fn show(&self, path: &str) -> Result<(), String> {
            let open = self
                .session
                .lock()
                .expect("the window")
                .as_ref()
                .map(|open| open.path().to_owned());
            match open {
                None => self.open_at(path),
                Some(open) if open == path => {}
                Some(_) => return Err("it has another one open".to_owned()),
            }
            Ok(())
        }

        fn perform(&self, _: &str, act: Act) {
            let what = match act {
                Act::Look { time: None } => "look",
                Act::Look { time: Some(_) } => "frame",
                Act::Step { back: true } => "undo",
                Act::Step { back: false } => "redo",
                Act::Edit { before, commands } => {
                    let timelines = before.sequences.iter().count();
                    let after = commands.iter().fold(before, |doc, command| {
                        concat_doc::commands::made(&doc, command)
                            .expect("it plays again")
                            .0
                    });
                    assert_eq!(after.sequences.iter().count(), timelines + 1);
                    "edit"
                }
                Act::Export(_) => "export",
            };
            let timelines = self.timelines();
            self.acted
                .lock()
                .expect("the stage")
                .push((what, timelines));
        }
    }

    /// A window on its launch screen, the API it embeds, and a project in a
    /// folder.
    fn window() -> (Window, Api, String, tempfile::TempDir) {
        let scratch = tempfile::tempdir().expect("scratch");
        let location = scratch.path().to_string_lossy().into_owned();
        let info = projects::create(&location, "Mine", 1920, 1080, 30, 1, [0, 0, 0, 255])
            .expect("a project");
        let window = Window {
            session: Arc::default(),
            open: OpenProjects::default(),
            meddle: Arc::default(),
            acted: Arc::default(),
        };
        let mut api = Api::with_dirs(AppDirs::under(scratch.path()), Arc::new(|_| {}));
        api.share_open_projects(window.open.clone());
        api.share_screen(Box::new(window.clone()));
        (window, api, info.path, scratch)
    }

    fn view(response: Response) -> EditorView {
        match response {
            Response::Result(Reply::View(view)) => *view,
            Response::Result(_) => panic!("not a view"),
            Response::Error(error) => panic!("refused: {error}"),
        }
    }

    fn add_timeline(path: &str) -> Request {
        Request::EditApply {
            path: path.to_owned(),
            command: Box::new(Command::AddTimeline),
        }
    }

    #[test]
    fn an_edit_to_the_project_on_screen_is_the_windows() {
        let (window, mut api, path, _scratch) = window();
        window.open_at(&path);
        let opened = view(api.dispatch(Request::ProjectOpen { path: path.clone() }));
        assert_eq!(opened.settings.name, "Mine");
        assert!(!opened.can_undo);

        let edited = view(api.dispatch(add_timeline(&path)));
        assert!(edited.can_undo);
        assert_eq!(window.timelines(), 2);
        // What the caller is told is what the window has, ids and all.
        let there = view(api.dispatch(Request::ProjectGet { path: path.clone() }));
        assert_eq!(there.project, edited.project);
        assert!(there.can_undo, "the window's history, not the twin's");

        view(api.dispatch(Request::EditUndo { path: path.clone() }));
        assert_eq!(window.timelines(), 1);
        assert!(view(api.dispatch(Request::ProjectGet { path: path.clone() })).can_redo);
        view(api.dispatch(Request::EditRedo { path: path.clone() }));
        assert_eq!(window.timelines(), 2);
    }

    /// Before it is done, and once.
    #[test]
    fn what_is_asked_for_is_acted_out_first() {
        let (window, mut api, path, _scratch) = window();
        window.open_at(&path);
        view(api.dispatch(Request::ProjectGet { path: path.clone() }));
        *window.meddle.lock().expect("the person") = vec![DocCommand::AddTimeline; 2];
        view(api.dispatch(add_timeline(&path)));
        view(api.dispatch(Request::EditUndo { path: path.clone() }));
        view(api.dispatch(Request::EditRedo { path: path.clone() }));
        assert_eq!(
            *window.acted.lock().expect("the stage"),
            [("look", 1), ("edit", 2), ("undo", 4), ("redo", 3)]
        );
    }

    #[test]
    fn what_the_person_did_meanwhile_is_kept() {
        let (window, mut api, path, _scratch) = window();
        window.open_at(&path);
        // Three times over: each look at the project is followed by an edit
        // of the person's, so what was worked out is out of date.
        *window.meddle.lock().expect("the person") = vec![DocCommand::AddTimeline; 3];
        view(api.dispatch(add_timeline(&path)));
        assert_eq!(window.timelines(), 5);
    }

    #[test]
    fn a_person_who_never_stops_is_not_fought() {
        let (window, mut api, path, _scratch) = window();
        window.open_at(&path);
        *window.meddle.lock().expect("the person") = vec![DocCommand::AddTimeline; 99];
        let Response::Error(error) = api.dispatch(add_timeline(&path)) else {
            panic!("landed over the person's edits");
        };
        assert_eq!(error.code, ErrorCode::Refused);
    }

    #[test]
    fn it_is_saved_where_it_is_and_never_closed() {
        let (window, mut api, path, _scratch) = window();
        window.open_at(&path);
        view(api.dispatch(add_timeline(&path)));
        for request in [
            Request::ProjectSave {
                path: path.clone(),
                name: Some("Otro nombre".to_owned()),
            },
            Request::ProjectClose {
                path: path.clone(),
                save: true,
            },
        ] {
            assert!(matches!(
                api.dispatch(request),
                Response::Result(Reply::Done(_))
            ));
        }
        assert_eq!(window.open.holder(&path), Some(Holder::Window));
        let saved = projects::open(&path).expect("a project");
        assert_eq!(saved.name, "Otro nombre");
        let saved = Session::open_info(&saved).expect("reads");
        assert_eq!(saved.document().sequences.iter().count(), 2);
    }

    #[test]
    fn a_project_nobody_has_open_is_opened_in_the_window() {
        let (window, mut api, path, scratch) = window();
        let get = Request::ProjectGet { path: path.clone() };
        assert!(
            matches!(api.dispatch(get), Response::Error(error) if error.code == ErrorCode::NotOpen)
        );
        view(api.dispatch(Request::ProjectOpen { path: path.clone() }));
        assert_eq!(window.open.holder(&path), Some(Holder::Window));

        // One at a time, and the one there stays.
        let location = scratch.path().to_string_lossy().into_owned();
        let other = projects::create(&location, "Other", 1920, 1080, 30, 1, [0, 0, 0, 255])
            .expect("a project");
        assert!(matches!(
            api.dispatch(Request::ProjectOpen { path: other.path }),
            Response::Error(_)
        ));
        assert_eq!(window.timelines(), 1);
    }

    /// Every method that takes the path of a project is known to.
    #[test]
    fn a_request_says_which_project_it_is_about() {
        let get = Request::ProjectGet {
            path: "/tmp/Cut".to_owned(),
        };
        assert_eq!(get.project(), Some("/tmp/Cut"));
        assert_eq!(Request::Version.project(), None);
        let probe = Request::MediaProbe {
            path: "/tmp/a.mp4".to_owned(),
        };
        assert_eq!(probe.project(), None, "a file's, not a project's");
    }
}
