use std::path::{Path, PathBuf};
pub struct AppDirs { pub config: PathBuf, pub data: PathBuf }
impl AppDirs { pub fn under(root: &Path) -> AppDirs { AppDirs { config: root.into(), data: root.into() } } }
pub fn seen_from_outside(path: &Path) -> PathBuf { path.into() }
