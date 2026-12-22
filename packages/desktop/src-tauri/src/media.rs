//! Whether this computer can play video and sound at all. WebKitGTK leaves that to GStreamer, whose
//! plugins are packages of their own; without the "good" set there is no sound output, no MP4 and no
//! MKV, and the page's process does not refuse a video but crashes on it (tested 2026-12-22,
//! WebKitGTK 2.54.4). So nothing may play then, and the start page says which package is missing.

use std::path::{Path, PathBuf};

/// A plugin every GStreamer has, and one that only comes with the good set.
const ALWAYS: &str = "libgstcoreelements.so";
const GOOD: &str = "libgstautodetect.so";

fn folders() -> Vec<PathBuf> {
    let told = ["GST_PLUGIN_PATH_1_0", "GST_PLUGIN_PATH", "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_SYSTEM_PATH"];
    let mut folders: Vec<PathBuf> = told.iter().filter_map(std::env::var_os).flat_map(|v| std::env::split_paths(&v).collect::<Vec<_>>()).collect();
    let arch = std::env::consts::ARCH;
    folders.extend(["/usr/lib/gstreamer-1.0".into(), "/usr/lib64/gstreamer-1.0".into(), format!("/usr/lib/{arch}-linux-gnu/gstreamer-1.0").into()]);
    folders
}

fn missing_in(folders: &[PathBuf]) -> Option<&'static str> {
    let base = folders.iter().find(|f| f.join(ALWAYS).is_file());
    // Plugins in a place this does not know: nothing is said rather than something wrong.
    let base: &Path = base?;
    if folders.iter().any(|f| f.join(GOOD).is_file()) {
        return None;
    }
    Some(if base.to_string_lossy().contains("-linux-gnu") { "gstreamer1.0-plugins-good" } else { "gst-plugins-good" })
}

/// The package to install before anything plays, by the name the system gives it.
pub fn missing() -> Option<&'static str> {
    use std::sync::OnceLock;
    static MISSING: OnceLock<Option<&'static str>> = OnceLock::new();
    *MISSING.get_or_init(|| if cfg!(target_os = "linux") { missing_in(&folders()) } else { None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_missing_package_is_named_only_when_it_is_sure() {
        let root = std::env::temp_dir().join(format!("mitaii-media-{}", std::process::id()));
        let (arch, debian, more) = (root.join("lib"), root.join("x86_64-linux-gnu"), root.join("more"));
        for f in [&arch, &debian, &more] {
            std::fs::create_dir_all(f).unwrap();
        }
        assert_eq!(missing_in(&[arch.clone()]), None);
        std::fs::write(arch.join(ALWAYS), "").unwrap();
        std::fs::write(debian.join(ALWAYS), "").unwrap();
        assert_eq!(missing_in(&[arch.clone()]), Some("gst-plugins-good"));
        assert_eq!(missing_in(&[debian.clone()]), Some("gstreamer1.0-plugins-good"));
        std::fs::write(more.join(GOOD), "").unwrap();
        assert_eq!(missing_in(&[more, arch]), None);
        std::fs::remove_dir_all(root).unwrap();
    }
}
