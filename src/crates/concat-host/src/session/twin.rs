// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Nexos Estudio

//! Edits worked out apart from the session they are for.
//!
//! What an agent asks for takes a while to work out - a file to probe,
//! words to lay out - and the person goes on editing meanwhile. So it is
//! worked out on a twin: a session on the same document, which costs a
//! pointer to copy. What the twin was made to do is then done to the
//! project itself in one go, as one step of undo - unless the project has
//! moved on by then, and it is worked out again.

use concat_doc::commands::Command;
use concat_doc::model::Model;
use concat_doc::{Budget, Document, History};

use super::Session;

/// The gesture that makes one step of what a twin was made to do.
const GESTURE: &str = "twin";

impl Session {
    /// A session of its own on the document as it stands. Nothing done to
    /// it reaches this one, or the disk unless it is saved.
    pub fn twin(&self) -> Session {
        Session {
            path: self.path.clone(),
            settings: self.settings.clone(),
            history: History::new(self.document(), Budget::default()),
            notes: Vec::new(),
            imported: None,
            upgraded: Vec::new(),
            selection: Vec::new(),
            gesture: 0,
            made: Some(Vec::new()),
        }
    }

    /// What a twin was made to do, in order. Nothing for a session that is
    /// not one.
    pub fn made(&self) -> &[Command] {
        self.made.as_deref().unwrap_or_default()
    }

    /// Does here what a twin was `made` to do from the document `base`.
    /// False, with nothing done, when that is not this document any more.
    pub fn take_up(&mut self, base: &Document<Model>, made: &[Command]) -> Result<bool, String> {
        if !Document::ptr_eq(self.history.current(), base) {
            return Ok(false);
        }
        self.end_gesture();
        for command in made {
            self.apply_part(GESTURE, command)?;
        }
        self.end_gesture();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects;

    fn session(folder: &tempfile::TempDir) -> Session {
        let location = folder.path().to_string_lossy();
        let info = projects::create(&location, "Twin", 1920, 1080, 30, 1, [0, 0, 0, 255])
            .expect("a project");
        Session::open_info(&info).expect("opens")
    }

    #[test]
    fn what_a_twin_did_is_one_step_here_with_the_same_ids() {
        let folder = tempfile::tempdir().expect("a folder");
        let mut session = session(&folder);
        let base = session.document();

        let mut twin = session.twin();
        for _ in 0..3 {
            twin.apply(&Command::AddTimeline).expect("a timeline");
        }
        assert!(Document::ptr_eq(&session.document(), &base), "apart");
        assert_eq!(twin.made().len(), 3);
        assert!(session.made().is_empty(), "only a twin keeps them");

        assert_eq!(session.take_up(&base, twin.made()), Ok(true));
        let ids = |session: &Session| -> Vec<_> {
            session
                .document()
                .sequences
                .iter()
                .map(|(id, _)| id)
                .collect()
        };
        assert_eq!(ids(&session), ids(&twin));
        session.undo().expect("one step");
        assert_eq!(session.document().sequences.iter().count(), 1);
        assert!(!session.can_undo());
    }

    #[test]
    fn a_project_that_moved_on_takes_nothing() {
        let folder = tempfile::tempdir().expect("a folder");
        let mut session = session(&folder);
        let base = session.document();
        let mut twin = session.twin();
        twin.apply(&Command::AddTimeline).expect("a timeline");

        session.apply(&Command::AddTimeline).expect("the person's");
        let theirs = session.document();
        assert_eq!(session.take_up(&base, twin.made()), Ok(false));
        assert!(Document::ptr_eq(&session.document(), &theirs));
    }

    /// Two in a row, moments apart, are two steps.
    #[test]
    fn each_take_up_is_a_step_of_its_own() {
        let folder = tempfile::tempdir().expect("a folder");
        let mut session = session(&folder);
        for _ in 0..2 {
            let base = session.document();
            let mut twin = session.twin();
            twin.apply(&Command::AddTimeline).expect("a timeline");
            assert_eq!(session.take_up(&base, twin.made()), Ok(true));
        }
        session.undo().expect("the second");
        assert!(session.can_undo(), "the first is still there");
    }
}
