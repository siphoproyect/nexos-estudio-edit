// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! The windows of this machine that lend the project they have on screen
//! ([`concat_api::Live`]), as another process reaches them: an agent's
//! `--mcp` running on its own, a launch that brings a project to a window
//! already up.
//!
//! Each such window serves on loopback, and lists where, with its token, in
//! a file of its own ([`listing`]), the way the Automation page's server
//! does in the one it has ([`discovery`]). Which window has a project is
//! what the project folder's lock says.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use concat_api::{ApiError, Request, alive, window_with};
use serde::Serialize;
use serde_json::Value;

use crate::client::Client;
use crate::discovery;

/// How long a window may take to let this process in.
const PATIENCE: Duration = Duration::from_secs(3);

/// Between a job's name in its window and the window's process, in the name
/// it goes by here.
const AT: char = '@';

/// Where the window of process `pid` lists its server, under the app's
/// config folder.
pub fn listing(config: &Path, pid: u32) -> PathBuf {
    config.join("windows").join(format!("{pid}.json"))
}

/// The windows that list a server. The listings of those that crashed are
/// taken away.
fn windows(config: &Path) -> Vec<u32> {
    let Ok(files) = std::fs::read_dir(config.join("windows")) else {
        return Vec::new();
    };
    files
        .filter_map(|file| {
            let file = file.ok()?.path();
            let pid = file.file_stem()?.to_str()?.parse().ok()?;
            if alive(pid) {
                return Some(pid);
            }
            let _ = std::fs::remove_file(file);
            None
        })
        .collect()
}

/// Lets this process into the window of process `pid`.
fn connect(config: &Path, pid: u32) -> Option<Client> {
    let listing = discovery::read(&listing(config, pid)).ok()??;
    // Somebody else may answer at the address of a window that crashed, and
    // is not to be handed its token.
    if listing.pid != pid || !alive(pid) {
        return None;
    }
    Client::connect(listing.address, &listing.token, PATIENCE)
        .inspect_err(|error| eprintln!("concat: the window of process {pid}: {error}"))
        .ok()
}

/// Brings the project at `path` up in a window that is already there: the
/// one that has it open, or one with nothing open. False when there is none,
/// and the project needs a window of its own.
pub fn show(config: &Path, path: &Path) -> bool {
    let Some(name) = path.to_str() else {
        return false;
    };
    let ask = Request::ProjectOpen {
        path: name.to_owned(),
    };
    let asked = |pid| connect(config, pid).is_some_and(|mut window| window.call(&ask).is_ok());
    match window_with(path) {
        Some(pid) => asked(pid),
        None => windows(config).into_iter().any(asked),
    }
}

/// A window that lends its project.
#[derive(Clone, PartialEq, Eq, Debug, Serialize)]
pub struct Showing {
    /// The project it has open; none on its launch screen.
    pub project: Option<String>,
}

/// This machine's windows, for a process that works on projects itself.
pub struct Screens {
    config: PathBuf,
    /// The windows this process has been let into.
    windows: BTreeMap<u32, Client>,
}

impl Screens {
    /// The windows that list themselves under the config folder `config`.
    pub fn new(config: &Path) -> Screens {
        Screens {
            config: config.to_path_buf(),
            windows: BTreeMap::new(),
        }
    }

    /// Whether a window has the project at `path` on screen, and lends it.
    pub fn has(&self, path: &Path) -> bool {
        window_with(path).is_some_and(|pid| connect(&self.config, pid).is_some())
    }

    /// The windows there are, and which of `recents` each has open.
    pub fn showing<'a>(&self, recents: impl Iterator<Item = &'a str>) -> Vec<Showing> {
        let held: Vec<(u32, &str)> = recents
            .filter_map(|path| Some((window_with(Path::new(path))?, path)))
            .collect();
        windows(&self.config)
            .into_iter()
            .map(|pid| Showing {
                project: held
                    .iter()
                    .find(|(holder, _)| *holder == pid)
                    .map(|(_, path)| (*path).to_owned()),
            })
            .collect()
    }

    /// Runs `request` in the window that has its project open, or that began
    /// the job it is about. None when no window does, or not one that lends
    /// its project: the request is this process's own to run.
    pub fn call(&mut self, request: &Request) -> Option<Result<Value, ApiError>> {
        let mut request = request.clone();
        let pid = match job(&mut request) {
            Some(job) => {
                let (name, window) = job.split_once(AT)?;
                let window = window.parse().ok()?;
                *job = name.to_owned();
                window
            }
            None => window_with(Path::new(request.project()?))?,
        };
        // Opening it is what brings its window up in front of the person,
        // who may be busy elsewhere. It is open already: this only looks.
        if let Request::ProjectOpen { path } = request {
            request = Request::ProjectGet { path };
        }
        let mut outcome = self.ask(pid, &request)?;
        if let Ok(reply) = &mut outcome
            && let Some(Value::String(job)) = reply.get_mut("job")
        {
            // Two processes each have a job called "j1".
            job.push(AT);
            job.push_str(&pid.to_string());
        }
        Some(outcome)
    }

    fn ask(&mut self, pid: u32, request: &Request) -> Option<Result<Value, ApiError>> {
        if let Some(window) = self.windows.get_mut(&pid) {
            match window.call(request) {
                // Its server went, or was started again.
                Err(error) if Client::dropped(&error) => {
                    self.windows.remove(&pid);
                }
                outcome => return Some(outcome),
            }
        }
        let mut window = connect(&self.config, pid)?;
        let outcome = window.call(request);
        self.windows.insert(pid, window);
        Some(outcome)
    }
}

/// The job a request is about.
fn job(request: &mut Request) -> Option<&mut String> {
    match request {
        Request::ExportStatus { job }
        | Request::ExportCancel { job }
        | Request::CaptionsCancel { job }
        | Request::SpeechCancel { job }
        | Request::ReverseCancel { job } => Some(job),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use concat_api::{Api, AppDirs, ErrorCode, Holder, Live, OpenProjects, Visit};

    use super::*;
    use crate::{Config, Server};

    /// A window that has nothing to say about its project but its folder:
    /// enough to see who a request goes to.
    struct Window(OpenProjects);

    impl Live for Window {
        fn visit(&self, _: &str, _: Visit) -> Result<(), String> {
            Err("this is the window".to_owned())
        }
        fn show(&self, path: &str) -> Result<(), String> {
            self.0
                .claim(path, Holder::Window)
                .map_err(|refusal| refusal.to_string())
        }
    }

    /// A window in this process, listed under `home`, and the register it
    /// claims its project in.
    fn window(home: &Path) -> (Server, OpenProjects) {
        let open = OpenProjects::default();
        let config = Config {
            json: Some(([127, 0, 0, 1], 0).into()),
            roots: vec![home.to_path_buf()],
            discovery: Some(listing(home, std::process::id())),
            ..Config::default()
        };
        let (dirs, register) = (AppDirs::under(home), open.clone());
        let server = Server::start(config, move |events| {
            let mut api = Api::with_dirs(dirs, events);
            api.share_open_projects(register.clone());
            api.share_screen(Box::new(Window(register)));
            Ok(api)
        })
        .expect("starts");
        (server, open)
    }

    fn project(home: &Path, name: &str) -> String {
        let mut api = Api::with_dirs(AppDirs::under(home), Arc::new(|_| {}));
        let location = home.to_string_lossy();
        api.create(&location, name, Default::default())
            .expect("creates");
        home.join(name).to_string_lossy().into_owned()
    }

    #[test]
    fn a_project_on_screen_is_its_windows_and_the_rest_are_not() {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path();
        let (on_screen, other) = (project(home, "On screen"), project(home, "Other"));
        let (server, open) = window(home);
        let mut screens = Screens::new(home);
        let get = |path: &str| Request::ProjectGet {
            path: path.to_owned(),
        };
        let recents = [other.as_str(), on_screen.as_str()];
        assert!(screens.call(&get(&on_screen)).is_none(), "open nowhere");
        assert_eq!(
            screens.showing(recents.into_iter()),
            [Showing { project: None }],
            "a window with nothing open"
        );

        assert!(!screens.has(Path::new(&on_screen)));
        open.claim(&on_screen, Holder::Window).expect("free");
        assert!(screens.has(Path::new(&on_screen)));
        assert!(!screens.has(Path::new(&other)));
        let answer = screens.call(&get(&on_screen)).expect("the window's");
        let error = answer.expect_err("this one lends nothing");
        assert_eq!(error.message, "this is the window");
        assert!(screens.call(&get(&other)).is_none());
        assert!(screens.call(&Request::Version).is_none());
        assert_eq!(
            screens.showing(recents.into_iter()),
            [Showing {
                project: Some(on_screen.clone())
            }]
        );

        // The window stops lending it: whoever asks is on their own again.
        server.stop();
        assert!(screens.call(&get(&on_screen)).is_none());
        assert_eq!(screens.showing(recents.into_iter()), []);
    }

    #[test]
    fn a_job_is_asked_after_in_the_window_that_began_it() {
        let home = tempfile::tempdir().expect("a folder");
        let (server, _open) = window(home.path());
        let mut screens = Screens::new(home.path());
        let status = |job: String| Request::ExportStatus { job };
        assert!(screens.call(&status("j1".to_owned())).is_none(), "its own");
        let answer = screens
            .call(&status(format!("j1@{}", std::process::id())))
            .expect("the window's");
        assert_eq!(answer.expect_err("none yet").code, ErrorCode::NotFound);
        assert!(screens.call(&status("j1@1".to_owned())).is_none());
        server.stop();
    }

    #[test]
    fn a_launch_brings_its_project_to_a_window_with_nothing_open() {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path();
        let (first, second) = (project(home, "First"), project(home, "Second"));
        assert!(!show(home, Path::new(&first)), "no window");

        let (server, open) = window(home);
        // What it is asked for next it has no session to answer with, so
        // the call fails; that it was taken is what counts here.
        show(home, Path::new(&first));
        assert_eq!(open.holder(&first), Some(Holder::Window));
        assert!(!show(home, Path::new(&second)), "it stays with the first");
        server.stop();
    }

    #[test]
    fn a_window_that_crashed_is_forgotten() {
        let home = tempfile::tempdir().expect("a folder");
        let gone = listing(home.path(), u32::MAX - 1);
        std::fs::create_dir_all(gone.parent().expect("a folder")).expect("makes it");
        std::fs::write(&gone, "{}").expect("writes");
        assert!(windows(home.path()).is_empty());
        assert!(!gone.exists());
    }
}
