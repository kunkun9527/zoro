// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use std::path::PathBuf;

/// Resolve the Zoro data directory from CLI arg, env var, or default ~/.zoro.
pub fn resolve_data_dir(arg: Option<&str>) -> PathBuf {
    if let Some(dir) = arg {
        PathBuf::from(dir)
    } else if let Ok(dir) = std::env::var("ZORO_DATA_DIR") {
        PathBuf::from(dir)
    } else {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from)
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        from_default_home(&home)
    }
}

/// Match the desktop's redirected-library selection. Explicit CLI arguments
/// and ZORO_DATA_DIR still win; a stale redirection falls back to ~/.zoro.
fn from_default_home(home: &std::path::Path) -> PathBuf {
    let default = home.join(".zoro");
    if let Some(config) = std::fs::read_to_string(default.join("config.toml"))
        .ok()
        .and_then(|s| toml::from_str::<zoro_core::models::AppConfig>(&s).ok())
    {
        let path = config.general.data_dir;
        if !path.is_empty() && path != "~/.zoro" {
            let expanded = path
                .strip_prefix("~/")
                .map_or_else(|| PathBuf::from(&path), |s| home.join(s));
            if expanded.is_dir() {
                return expanded;
            }
        }
    }
    default
}

#[cfg(test)]
mod tests {
    #[test]
    fn test_new_library_config_persists_desktop_defaults() {
        let root =
            std::env::temp_dir().join(format!("zoro-desktop-defaults-{}", uuid::Uuid::new_v4()));
        zoro_storage::init_data_dir(&root).unwrap();
        let path = root.join("config.toml");
        let initial = std::fs::read_to_string(&path).unwrap();
        let config: zoro_core::models::AppConfig = toml::from_str(&initial).unwrap();
        assert!(config.general.log_to_file);
        assert!(!config.general.close_to_tray);
        assert_eq!(config.general.log_retention_days, 7);
        let old = initial.replace("log_to_file = true", "log_to_file = false");
        std::fs::write(&path, &old).unwrap();
        zoro_storage::init_data_dir(&root).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), old);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn test_default_library_matches_desktop_redirect() {
        let home = std::env::temp_dir().join(format!("zoro-cli-home-{}", uuid::Uuid::new_v4()));
        let default = home.join(".zoro");
        let moved = home.join("relocated");
        std::fs::create_dir_all(&default).unwrap();
        std::fs::create_dir(&moved).unwrap();
        let mut config = zoro_core::models::AppConfig::default();
        config.general.data_dir = "~/relocated".into();
        std::fs::write(
            default.join("config.toml"),
            toml::to_string(&config).unwrap(),
        )
        .unwrap();
        assert_eq!(super::from_default_home(&home), moved);
        std::fs::remove_dir(&moved).unwrap();
        assert_eq!(super::from_default_home(&home), default);
        assert_eq!(
            super::resolve_data_dir(Some("explicit")),
            std::path::PathBuf::from("explicit")
        );
        std::fs::remove_dir_all(home).unwrap();
    }
}
