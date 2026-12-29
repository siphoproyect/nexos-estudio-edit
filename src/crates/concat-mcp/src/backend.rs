// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Jareer Abdullah

//! Where a tool's request goes: the window's server, or an API of this
//! process's own.
//!
//! Both take a [`Request`] and give back its result as JSON, so a tool
//! cannot tell them apart and the meaning of every request stays the
//! API's. A third backend - the window's own open project, once the
//! window can be asked to edit it ("live mode", #337) - is one more
//! implementation of [`Backend`], with nothing above it changing.
//!
//! - [`Window`]: a JSON-RPC connection to the server the Automation page
//!   runs. Found through the listing the window writes
//!   (`concat_server::discovery`) or named by `CONCAT_API_ADDRESS` and
//!   `CONCAT_API_TOKEN`. Goes through the window's register of open
//!   projects, so the project on screen cannot be opened here and saved
//!   over, and through its one export slot.
//! - [`Headless`]: an [`Api`] in this process, writing under the user's
//!   home (or `CONCAT_MCP_ROOTS`). Nothing to start first. A project that
//!   a window has on screen is the window's, and refused here - unless the
//!   window lends it ([`Screens`]), and then what is asked of it is done
//!   there, in front of the person. Given a way to open one
//!   ([`OpenWindow`]), that is where every project is worked on: opened or
//!   made, it is brought up in a window first, and stays here only when no
//!   window comes up.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::Arc;
use std::time::{Duration, Instant};

use concat_api::{Api, ApiError, AppDirs, Request, Response, Stopper, is_project};
use concat_server::client::Client;
use concat_server::discovery;
use concat_server::screens::{self, Screens};
use serde_json::Value;

/// How long a connection to the window's server may take to open.
const PATIENCE: Duration = Duration::from_secs(3);

/// How long a window may take to come up with its project: the first time
/// after it is installed, on a slow computer.
const OPENING: Duration = Duration::from_secs(60);

/// Starts a window of the editor on the project in a folder, one that lends
/// it ([`Screens`]) and goes on when this process ends. Its process, when it
/// has one of its own, tells when it is gone. An error where there is no
/// screen to open it on.
pub type OpenWindow = Box<dyn Fn(&Path) -> Result<Option<Child>, String> + Send>;

/// What a tool's request is handed to.
pub trait Backend: Send {
    /// Runs one request; its result as the JSON the API replies with.
    fn call(&mut self, request: Request) -> Result<Value, ApiError>;

    /// What this backend is, for the agent and the log: "window" or
    /// "headless", and where.
    fn describe(&self) -> Value;

    /// The session is over: stop what is running, and wait for it.
    fn finish(&mut self) {}
}

/// Which backend `concat --mcp` uses.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Mode {
    /// The window's server when it can be reached, this process otherwise.
    #[default]
    Auto,
    /// The window's server, or an error saying how to turn it on.
    Window,
    /// This process, whatever else is running.
    Headless,
}

impl Mode {
    /// The mode a word names: "auto", "window" or "headless".
    pub fn parse(word: &str) -> Option<Mode> {
        match word.trim().to_ascii_lowercase().as_str() {
            "" | "auto" => Some(Mode::Auto),
            "window" => Some(Mode::Window),
            "headless" => Some(Mode::Headless),
            _ => None,
        }
    }
}

/// The backend `mode` asks for, with the reason for whatever was not
/// chosen written to standard error, where an MCP client shows a server's
/// log. A headless one shows what it works on in the windows `window` opens,
/// if it is given one.
pub fn open(mode: Mode, window: Option<OpenWindow>) -> Result<Box<dyn Backend>, String> {
    let headless = |window| -> Result<Box<dyn Backend>, String> {
        let mut headless = Headless::start()?;
        headless.window = window;
        Ok(Box::new(headless))
    };
    match mode {
        Mode::Headless => headless(window),
        Mode::Window => Ok(Box::new(Window::find()?)),
        Mode::Auto => match Window::find() {
            Ok(window) => Ok(Box::new(window)),
            Err(why) => {
                eprintln!("concat mcp: working headless: {why}");
                headless(window)
            }
        },
    }
}

/// Where the window's server is, and its token: the environment's if it
/// names them, the window's listing otherwise.
fn locate() -> Result<(SocketAddr, String), String> {
    let address = std::env::var("CONCAT_API_ADDRESS")
        .ok()
        .filter(|text| !text.is_empty());
    let token = std::env::var("CONCAT_API_TOKEN")
        .ok()
        .filter(|text| !text.is_empty());
    if let (Some(address), Some(token)) = (&address, &token) {
        let address = address.parse().map_err(|_| {
            format!("CONCAT_API_ADDRESS {address:?} is not an address like 127.0.0.1:7420")
        })?;
        return Ok((address, token.clone()));
    }
    if address.is_some() != token.is_some() {
        return Err("CONCAT_API_ADDRESS and CONCAT_API_TOKEN go together".to_owned());
    }
    let dirs = AppDirs::locate()?;
    let path = discovery::path_in(&dirs.config);
    match discovery::read(&path)? {
        // A window that crashed leaves its listing, and the address may be
        // somebody else's by now, who must not be handed the token.
        Some(listing) if concat_api::alive(listing.pid) => Ok((listing.address, listing.token)),
        _ => Err(
            "the Nexos Estudio Edit window is not serving the API: open Nexos Estudio Edit, then Settings > Automation, and turn on Scripts and apps"
                .to_owned(),
        ),
    }
}

/// The window's server, over a connection that is reopened once if it
/// drops - the window restarted its server, say.
pub struct Window {
    client: Client,
}

impl Window {
    /// Connects to the window's server.
    pub fn find() -> Result<Window, String> {
        let (address, token) = locate()?;
        let client = Client::connect(address, &token, PATIENCE)
            .map_err(|error| format!("{error} (if the window has closed, its listing is stale)"))?;
        Ok(Window { client })
    }

    /// Connects to the server at `address` with `token`.
    pub fn connect(address: SocketAddr, token: &str) -> Result<Window, String> {
        Ok(Window {
            client: Client::connect(address, token, PATIENCE)?,
        })
    }
}

impl Backend for Window {
    fn call(&mut self, request: Request) -> Result<Value, ApiError> {
        match self.client.call(&request) {
            Err(error)
                if error
                    .message
                    .starts_with("the connection to the Nexos Estudio Edit server") =>
            {
                let again = Window::find().map_err(|why| {
                    ApiError::failed(format!(
                        "{} - and reconnecting failed: {why}",
                        error.message
                    ))
                })?;
                *self = again;
                self.client.call(&request)
            }
            outcome => outcome,
        }
    }

    fn describe(&self) -> Value {
        serde_json::json!({ "mode": "window", "address": self.client.address().to_string() })
    }
}

/// An API in this process.
pub struct Headless {
    api: Api,
    stopper: Stopper,
    screens: Screens,
    /// How it opens a window on a project; none and it works unseen.
    window: Option<OpenWindow>,
}

impl Headless {
    /// An API over this machine's app directories, writing under the
    /// roots `CONCAT_MCP_ROOTS` names (the platform's path-list syntax),
    /// or the user's home.
    pub fn start() -> Result<Headless, String> {
        Ok(Headless::with_api(Api::new(Arc::new(|_| {}))?))
    }

    /// An API made by the caller - a test's, over a scratch folder.
    pub fn with_api(mut api: Api) -> Headless {
        let roots: Vec<PathBuf> = std::env::var_os("CONCAT_MCP_ROOTS")
            .map(|roots| std::env::split_paths(&roots).collect())
            .filter(|roots: &Vec<PathBuf>| !roots.is_empty())
            .unwrap_or_else(concat_server::home_root);
        api.add_capability("mcp");
        if api.roots().is_empty() {
            api.restrict_writes_to(roots);
        }
        let stopper = api.stopper();
        let screens = Screens::new(&api.dirs().config);
        Headless {
            api,
            stopper,
            screens,
            window: None,
        }
    }

    /// The same, showing what it works on in the windows `window` opens.
    pub fn showing(mut self, window: OpenWindow) -> Headless {
        self.window = Some(window);
        self
    }

    /// Runs a request here, in this process.
    fn run(&mut self, request: Request) -> Result<Value, ApiError> {
        match self.api.dispatch(request) {
            Response::Result(reply) => serde_json::to_value(&reply)
                .map_err(|error| ApiError::failed(format!("the reply did not encode: {error}"))),
            Response::Error(error) => Err(error),
        }
    }

    /// Brings the project at `path` up in a window: one that is there with
    /// nothing open, or a new one, by `open`. False when that one went
    /// before it came up with it.
    fn bring_up(&self, open: &OpenWindow, path: &Path) -> Result<bool, String> {
        let mut window = match screens::show(&self.api.dirs().config, path) {
            true => None,
            false => open(path)?,
        };
        let asked = Instant::now();
        while asked.elapsed() < OPENING {
            if self.screens.has(path) {
                return Ok(true);
            }
            if let Some(window) = &mut window
                && let Ok(Some(_)) = window.try_wait()
            {
                return Ok(false);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        Err(format!("no window came up with {}", path.display()))
    }

    /// Opens the project at `path` in a window, as `ask` says, and answers
    /// with it as the window has it. None when it stays here.
    ///
    /// A window can go as it comes up, by a graphics card that fails it.
    /// Another is opened then, and not a third.
    fn shown(&mut self, path: &Path, ask: &Request) -> Option<Result<Value, ApiError>> {
        for _ in 0..2 {
            match self.bring_up(self.window.as_ref()?, path) {
                Ok(true) => match self.screens.call(ask) {
                    Some(Err(error)) if Client::dropped(&error) => {}
                    None => {}
                    answer => return answer,
                },
                Ok(false) => {}
                Err(why) => {
                    eprintln!("concat mcp: working unseen: {why}");
                    return None;
                }
            }
            eprintln!("concat mcp: the window with {} went", path.display());
        }
        None
    }

    /// Hands the project just made at `path` to a window, and answers with
    /// it as the window has it. None when it stays here.
    fn hand_over(&mut self, path: &Path) -> Option<Value> {
        self.window.as_ref()?;
        let name = path.to_str()?.to_owned();
        self.run(Request::ProjectClose {
            path: name.clone(),
            save: true,
        })
        .ok()?;
        let open = Request::ProjectOpen { path: name };
        if let Some(Ok(shown)) = self.shown(path, &open) {
            return Some(shown);
        }
        self.run(open).ok()
    }
}

impl Backend for Headless {
    fn call(&mut self, request: Request) -> Result<Value, ApiError> {
        if let Some(answer) = self.screens.call(&request) {
            return answer;
        }
        if let Request::ProjectOpen { path } = &request
            && !self.api.is_open(path)
            && is_project(Path::new(path))
            && let Some(answer) = self.shown(Path::new(path), &request)
        {
            return answer;
        }
        let made = request.makes();
        let answer = self.run(request);
        if answer.is_ok()
            && let Some(made) = made
            && let Some(shown) = self.hand_over(&made)
        {
            return Ok(shown);
        }
        answer
    }

    fn describe(&self) -> Value {
        let roots: Vec<String> = self
            .api
            .roots()
            .iter()
            .map(|root| root.display().to_string())
            .collect();
        let recents = self.api.recents();
        let windows = self
            .screens
            .showing(recents.iter().map(|project| project.path.as_str()));
        serde_json::json!({ "mode": "headless", "writesUnder": roots, "windows": windows })
    }

    fn finish(&mut self) {
        self.stopper.cancel_all();
        self.api.finish();
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Mutex, PoisonError, mpsc};

    use concat_api::{Holder, Live, OpenProjects, Visit};
    use concat_host::{Session, projects};
    use concat_server::{Config, Server};

    use super::*;

    /// A window as the API sees one: the session it has open, if any, in
    /// the register it claims it in.
    #[derive(Clone, Default)]
    struct Stage {
        session: Arc<Mutex<Option<Session>>>,
        open: OpenProjects,
    }

    impl Live for Stage {
        fn visit(&self, path: &str, visit: Visit) -> Result<(), String> {
            let mut session = self.session.lock().unwrap_or_else(PoisonError::into_inner);
            let session = session.as_mut().filter(|session| session.path() == path);
            visit(session.ok_or("not open")?);
            Ok(())
        }

        fn show(&self, path: &str) -> Result<(), String> {
            let mut session = self.session.lock().unwrap_or_else(PoisonError::into_inner);
            match &*session {
                Some(open) if open.path() == path => return Ok(()),
                Some(_) => return Err("it has another one open".to_owned()),
                None => {}
            }
            let info = projects::open(path)?;
            self.open
                .claim(path, Holder::Window)
                .map_err(|refusal| refusal.to_string())?;
            *session = Some(Session::open_info(&info)?);
            Ok(())
        }
    }

    /// Serves a window with nothing open, as the editor does.
    fn window(home: &Path) -> (Server, Stage) {
        let stage = Stage::default();
        let config = Config {
            json: Some(([127, 0, 0, 1], 0).into()),
            roots: vec![home.to_path_buf()],
            discovery: Some(screens::listing(home, std::process::id())),
            ..Config::default()
        };
        let (dirs, shown) = (AppDirs::under(home), stage.clone());
        let server = Server::start(config, move |events| {
            let mut api = Api::with_dirs(dirs, events);
            api.share_open_projects(shown.open.clone());
            api.share_screen(Box::new(shown));
            Ok(api)
        });
        (server.expect("starts"), stage)
    }

    fn agent(home: &Path) -> Headless {
        let mut api = Api::with_dirs(AppDirs::under(home), Arc::new(|_| {}));
        api.restrict_writes_to(vec![home.to_path_buf()]);
        Headless::with_api(api)
    }

    fn create(home: &Path, name: &str) -> Request {
        Request::ProjectCreate {
            location: home.to_string_lossy().into_owned(),
            name: name.to_owned(),
            video: None,
        }
    }

    fn on_screen(agent: &Headless) -> Value {
        agent.describe()["windows"].clone()
    }

    #[test]
    fn a_project_is_worked_on_in_a_window_opened_for_it() {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path().to_path_buf();
        let opened: Arc<Mutex<Vec<(Server, Stage)>>> = Arc::default();
        let (started, place) = (Arc::clone(&opened), home.clone());
        let mut agent = agent(&home).showing(Box::new(move |path| {
            let (server, stage) = window(&place);
            stage.show(path.to_str().expect("a path"))?;
            started.lock().expect("the windows").push((server, stage));
            Ok(None)
        }));

        agent.call(create(&home, "Mío: 1")).expect("made");
        let path = home.join("Mío- 1").to_string_lossy().into_owned();
        assert_eq!(on_screen(&agent), serde_json::json!([{ "project": path }]));
        let add = Request::EditApply {
            path: path.clone(),
            command: Box::new(concat_api::Command::AddTimeline),
        };
        agent.call(add).expect("edited");
        {
            let windows = opened.lock().expect("the windows");
            let [(_, stage)] = windows.as_slice() else {
                panic!("{} windows", windows.len());
            };
            let session = stage.session.lock().expect("its project");
            let timelines = session.as_ref().expect("open").document();
            assert_eq!(timelines.sequences.iter().count(), 2, "edited there");
        }
        // It is there: asked for again, no other window is opened.
        let open = Request::ProjectOpen { path };
        agent.call(open).expect("opened");
        assert_eq!(opened.lock().expect("the windows").len(), 1);
    }

    #[test]
    fn a_window_with_nothing_open_takes_the_project() {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path();
        let (server, stage) = window(home);
        let mut agent = agent(home).showing(Box::new(|_| panic!("there is one")));
        agent.call(create(home, "Mine")).expect("made");
        assert!(stage.session.lock().expect("its project").is_some());
        server.stop();
    }

    /// A window that goes when it is first asked for something.
    struct Going(Mutex<mpsc::Sender<()>>);

    impl Live for Going {
        fn visit(&self, _: &str, _: Visit) -> Result<(), String> {
            let asked = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let _ = asked.send(());
            std::thread::sleep(Duration::from_millis(300));
            Err("nobody hears this".to_owned())
        }

        fn show(&self, _: &str) -> Result<(), String> {
            Err("it has one open".to_owned())
        }
    }

    /// Has an agent make a project when the first window goes, the way
    /// `first` has it go, and the second does as it should.
    fn second_window(
        first: impl Fn(&Path, &str) -> Result<Option<Child>, String> + Send + 'static,
    ) {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path().to_path_buf();
        let opened: Arc<Mutex<Vec<(Server, Stage)>>> = Arc::default();
        let (started, place) = (Arc::clone(&opened), home.clone());
        let went = Mutex::new(false);
        let mut agent = agent(&home).showing(Box::new(move |path| {
            let path = path.to_str().expect("a path");
            if !std::mem::replace(&mut went.lock().expect("whether"), true) {
                return first(&place, path);
            }
            let (server, stage) = window(&place);
            // The project is free once the first is all gone.
            let asked = Instant::now();
            while let Err(why) = stage.show(path) {
                if asked.elapsed() > Duration::from_secs(20) {
                    return Err(why);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            started.lock().expect("the windows").push((server, stage));
            Ok(None)
        }));

        let asked = Instant::now();
        agent.call(create(&home, "Mine")).expect("made");
        let path = home.join("Mine").to_string_lossy().into_owned();
        assert_eq!(on_screen(&agent), serde_json::json!([{ "project": path }]));
        assert_eq!(opened.lock().expect("the windows").len(), 1);
        assert!(asked.elapsed() < OPENING, "it was not waited for");
    }

    #[test]
    fn a_window_that_goes_when_it_is_asked_gives_way_to_another() {
        second_window(|place, path| {
            let (asked, was_asked) = mpsc::channel();
            let (dirs, open) = (AppDirs::under(place), OpenProjects::default());
            let register = open.clone();
            let config = Config {
                json: Some(([127, 0, 0, 1], 0).into()),
                discovery: Some(screens::listing(place, std::process::id())),
                ..Config::default()
            };
            let server = Server::start(config, move |events| {
                let mut api = Api::with_dirs(dirs, events);
                api.share_open_projects(register);
                api.share_screen(Box::new(Going(Mutex::new(asked))));
                Ok(api)
            })?;
            open.claim(path, Holder::Window)
                .map_err(|refusal| refusal.to_string())?;
            std::thread::spawn(move || {
                let _ = was_asked.recv();
                server.stop_within(Duration::ZERO);
            });
            Ok(None)
        });
    }

    #[test]
    fn a_window_that_never_comes_up_gives_way_to_another() {
        second_window(|_, _| {
            let this = std::env::current_exe().map_err(|error| error.to_string())?;
            // Says what tests there are, and ends.
            std::process::Command::new(this)
                .arg("--list")
                .stdout(std::process::Stdio::null())
                .spawn()
                .map(Some)
                .map_err(|error| error.to_string())
        });
    }

    #[test]
    fn with_no_screen_it_works_unseen() {
        let home = tempfile::tempdir().expect("a folder");
        let home = home.path();
        let mut agent = agent(home).showing(Box::new(|_| Err("no screen".to_owned())));
        agent.call(create(home, "Mine")).expect("made");
        assert_eq!(on_screen(&agent), serde_json::json!([]));
        let path = home.join("Mine").to_string_lossy().into_owned();
        agent.call(Request::ProjectGet { path }).expect("here");
    }
}
