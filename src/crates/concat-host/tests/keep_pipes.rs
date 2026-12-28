// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! What `--mcp` starts must not hold its pipes: the program that reads from
//! it knows it has ended when they close. Three processes, all this test: the
//! reader, the one it reads from, and the window that one opens and leaves
//! behind.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const ROLE: &str = "CONCAT_KEEP_PIPES_ROLE";

fn myself(role: &str) -> Command {
    let mut command = Command::new(std::env::current_exe().expect("this test"));
    command
        .args([
            "--exact",
            "a_window_does_not_hold_the_pipes_of_what_opened_it",
        ])
        .arg("--nocapture")
        .env(ROLE, role)
        .stdin(Stdio::null());
    command
}

#[test]
fn a_window_does_not_hold_the_pipes_of_what_opened_it() {
    match std::env::var(ROLE).as_deref() {
        Ok("window") => return std::thread::sleep(Duration::from_secs(20)),
        Ok("agent") => {
            concat_host::claude::keep_pipes();
            let mut window = myself("window");
            window.stdout(Stdio::null()).stderr(Stdio::null());
            // Left behind, as the real one is.
            window.spawn().map(drop).expect("the window");
            return;
        }
        _ => {}
    }
    let mut agent = myself("agent");
    let mut agent = agent.stdout(Stdio::piped()).spawn().expect("the agent");
    let started = Instant::now();
    let mut said = String::new();
    let mut pipe = agent.stdout.take().expect("its output");
    pipe.read_to_string(&mut said).expect("read to its end");
    assert!(agent.wait().expect("it ended").success());
    assert!(
        started.elapsed() < Duration::from_secs(10),
        "the window kept the pipe open"
    );
}
