// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::error::PluginsError;
use crate::manifest::PluginManifest;

/// Runtime information about a loaded plugin.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginInfo {
    pub manifest: PluginManifest,
    pub mode: PluginMode,
    pub path: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PluginMode {
    Installed,
    Dev,
}

/// Persistent plugin entry stored in plugins.toml
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginEntry {
    pub id: String,
    pub enabled: bool,
    pub mode: PluginMode,
    pub path: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PluginsConfig {
    #[serde(default)]
    pub plugins: Vec<PluginEntry>,
}

/// The plugin registry manages all installed and dev plugins.
pub struct PluginRegistry {
    data_dir: PathBuf,
    config: PluginsConfig,
}

impl PluginRegistry {
    /// Create a new registry. `data_dir` is typically `~/.zoro`.
    pub fn new(data_dir: PathBuf) -> Self {
        let config = Self::load_config(&data_dir).unwrap_or_default();
        Self { data_dir, config }
    }

    /// Path to the plugins.toml config file.
    fn config_path(data_dir: &Path) -> PathBuf {
        data_dir.join("plugins").join("plugins.toml")
    }

    /// Path to the installed plugins directory.
    fn installed_dir(data_dir: &Path) -> PathBuf {
        data_dir.join("plugins").join("installed")
    }

    /// Load config from disk.
    fn load_config(data_dir: &Path) -> Result<PluginsConfig, PluginsError> {
        let path = Self::config_path(data_dir);
        if !path.exists() {
            return Ok(PluginsConfig::default());
        }
        let content = std::fs::read_to_string(&path)?;
        let config: PluginsConfig = toml::from_str(&content)?;
        Ok(config)
    }

    /// Save config to disk.
    fn save_config(&self) -> Result<(), PluginsError> {
        let path = Self::config_path(&self.data_dir);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let content = toml::to_string_pretty(&self.config)?;
        let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| -> std::io::Result<()> {
            use std::io::Write;
            let mut file = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&temp)?;
            if let Ok(metadata) = std::fs::metadata(&path) {
                file.set_permissions(metadata.permissions())?;
            }
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
            drop(file);
            std::fs::rename(&temp, &path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&temp);
        }
        result?;
        Ok(())
    }

    /// List all registered plugins with their manifests.
    pub fn list_plugins(&self) -> Vec<PluginInfo> {
        self.config
            .plugins
            .iter()
            .filter_map(|entry| {
                let plugin_path = PathBuf::from(&entry.path);
                let manifest_path = plugin_path.join("manifest.json");
                let manifest = PluginManifest::from_file(&manifest_path).ok()?;
                Some(PluginInfo {
                    manifest,
                    mode: entry.mode.clone(),
                    path: entry.path.clone(),
                    enabled: entry.enabled,
                })
            })
            .collect()
    }

    /// Validate and extract into an isolated sibling directory before touching
    /// any installed version or registration.
    pub fn install_from_zcx(&mut self, zcx_path: &str) -> Result<PluginInfo, PluginsError> {
        let root = Self::installed_dir(&self.data_dir);
        std::fs::create_dir_all(&root)?;
        let stage = StagedPlugin::new(&root)?;
        let manifest = stage.extract(Path::new(zcx_path))?;
        self.publish_install(stage, manifest, &root)
    }

    fn publish_install(
        &mut self,
        stage: StagedPlugin,
        manifest: PluginManifest,
        root: &Path,
    ) -> Result<PluginInfo, PluginsError> {
        let install_dir = root.join(&manifest.id);
        let backup = backup_install(&install_dir, root)?;
        if let Err(error) = std::fs::rename(&stage.path, &install_dir) {
            restore_install(&install_dir, backup.as_deref(), false)?;
            return Err(error.into());
        }
        let old_config = self.config.clone();
        let path = install_dir.to_string_lossy().to_string();
        self.config.plugins.retain(|p| p.id != manifest.id);
        self.config.plugins.push(PluginEntry {
            id: manifest.id.clone(),
            enabled: true,
            mode: PluginMode::Installed,
            path: path.clone(),
        });
        if let Err(error) = self.save_config() {
            self.config = old_config;
            restore_install(&install_dir, backup.as_deref(), true)?;
            return Err(error);
        }
        if let Some(backup) = backup {
            if let Err(error) = remove_owned_path(&backup) {
                tracing::warn!(%error,path=%backup.display(),"Installed plugin, but old version backup could not be removed");
            }
        }
        Ok(PluginInfo {
            manifest,
            mode: PluginMode::Installed,
            path,
            enabled: true,
        })
    }

    /// Uninstall a plugin by ID.
    pub fn uninstall(&mut self, plugin_id: &str) -> Result<(), PluginsError> {
        let entry = self
            .config
            .plugins
            .iter()
            .find(|p| p.id == plugin_id)
            .ok_or_else(|| PluginsError::NotFound(plugin_id.to_string()))?
            .clone();

        // Never trust an arbitrary persisted path as permission to delete.
        let previous = self.config.clone();
        let backup = if matches!(entry.mode, PluginMode::Installed) {
            validate_install_id(&entry.id)?;
            let root = Self::installed_dir(&self.data_dir);
            let expected = root.join(&entry.id);
            let stored = PathBuf::from(&entry.path);
            if stored != expected {
                match (stored.canonicalize(),expected.canonicalize()){
                    (Ok(a),Ok(b)) if a==b=>{},
                    (Err(a),Err(b)) if a.kind()==std::io::ErrorKind::NotFound && b.kind()==std::io::ErrorKind::NotFound=>{},
                    _=>return Err(PluginsError::InvalidManifest("Installed plugin path does not match its registered directory; files left untouched".into())),
                }
            }
            backup_install(&expected, &root)?.map(|backup| (expected, backup))
        } else {
            None
        };
        self.config.plugins.retain(|p| p.id != plugin_id);
        if let Err(error) = self.save_config() {
            self.config = previous;
            if let Some((install, backup)) = &backup {
                restore_install(install, Some(backup), false)?;
            }
            return Err(error);
        }
        if let Some((_, backup)) = backup {
            if let Err(error) = remove_owned_path(&backup) {
                tracing::warn!(%error,path=%backup.display(),"Plugin unregistered; old files retained in backup");
            }
        }
        Ok(())
    }

    /// Toggle a plugin's enabled state.
    pub fn toggle_plugin(&mut self, plugin_id: &str, enabled: bool) -> Result<(), PluginsError> {
        let entry = self
            .config
            .plugins
            .iter_mut()
            .find(|p| p.id == plugin_id)
            .ok_or_else(|| PluginsError::NotFound(plugin_id.to_string()))?;
        entry.enabled = enabled;
        self.save_config()?;
        Ok(())
    }

    /// Load a dev plugin from a folder path.
    pub fn load_dev_plugin(&mut self, folder_path: &str) -> Result<PluginInfo, PluginsError> {
        let plugin_dir = PathBuf::from(folder_path);
        let manifest_path = plugin_dir.join("manifest.json");

        if !manifest_path.exists() {
            return Err(PluginsError::InvalidManifest(format!(
                "manifest.json not found in {}",
                folder_path
            )));
        }

        let manifest = PluginManifest::from_file(&manifest_path)?;
        manifest.validate()?;

        // Remove existing entry with same ID if any
        self.config.plugins.retain(|p| p.id != manifest.id);

        let entry = PluginEntry {
            id: manifest.id.clone(),
            enabled: true,
            mode: PluginMode::Dev,
            path: folder_path.to_string(),
        };
        self.config.plugins.push(entry);
        self.save_config()?;

        Ok(PluginInfo {
            manifest,
            mode: PluginMode::Dev,
            path: folder_path.to_string(),
            enabled: true,
        })
    }

    /// Unload a dev plugin (remove from registry but don't delete files).
    pub fn unload_dev_plugin(&mut self, plugin_id: &str) -> Result<(), PluginsError> {
        let exists = self.config.plugins.iter().any(|p| p.id == plugin_id);
        if !exists {
            return Err(PluginsError::NotFound(plugin_id.to_string()));
        }
        self.config.plugins.retain(|p| p.id != plugin_id);
        self.save_config()?;
        Ok(())
    }

    /// Reload a dev plugin (re-read manifest from disk).
    pub fn reload_dev_plugin(&self, plugin_id: &str) -> Result<PluginInfo, PluginsError> {
        let entry = self
            .config
            .plugins
            .iter()
            .find(|p| p.id == plugin_id)
            .ok_or_else(|| PluginsError::NotFound(plugin_id.to_string()))?;

        let plugin_path = PathBuf::from(&entry.path);
        let manifest_path = plugin_path.join("manifest.json");
        let manifest = PluginManifest::from_file(&manifest_path)?;

        Ok(PluginInfo {
            manifest,
            mode: entry.mode.clone(),
            path: entry.path.clone(),
            enabled: entry.enabled,
        })
    }
}

/// A ZIP member is interpreted as a portable relative path. Normalization of
/// separators occurs before validation, so a Windows traversal cannot pass
/// validation merely because the package is inspected on Linux (or vice versa).
fn archive_entry_path(raw: &str) -> Result<PathBuf, PluginsError> {
    let invalid = || PluginsError::InvalidManifest(format!("Unsafe .zcx path: {raw:?}"));
    if raw.starts_with(['/', '\\']) || raw.contains(['\0', ':']) {
        return Err(invalid());
    }
    let mut path = PathBuf::new();
    for part in raw.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                if !path.pop() {
                    return Err(invalid());
                }
            }
            _ if portable_component(part) => path.push(part),
            _ => return Err(invalid()),
        }
    }
    if path.as_os_str().is_empty() {
        return Err(invalid());
    }
    Ok(path)
}
fn portable_component(part: &str) -> bool {
    let normalized = part.trim_end_matches(['.', ' ']);
    if normalized.is_empty() || part.contains(['/', '\\', ':', '\0']) {
        return false;
    }
    let name = normalized
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    if matches!(name.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return false;
    }
    !["COM", "LPT"].iter().any(|prefix| {
        name.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(suffix, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9")
        })
    })
}
fn validate_install_id(id: &str) -> Result<(), PluginsError> {
    if !portable_component(id) {
        return Err(PluginsError::InvalidManifest(
            "Plugin id must be one portable directory component".into(),
        ));
    }
    Ok(())
}

struct StagedPlugin {
    path: PathBuf,
}
impl StagedPlugin {
    fn new(root: &Path) -> std::io::Result<Self> {
        let path = root.join(format!(".zoro-stage-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&path)?;
        Ok(Self { path })
    }
    fn extract(&self, archive_path: &Path) -> Result<PluginManifest, PluginsError> {
        let mut archive = zip::ZipArchive::new(std::fs::File::open(archive_path)?)
            .map_err(|e| PluginsError::InvalidManifest(format!("Invalid .zcx archive: {e}")))?;
        for index in 0..archive.len() {
            let mut entry = archive
                .by_index(index)
                .map_err(|e| PluginsError::Io(std::io::Error::other(e)))?;
            let target = self.path.join(archive_entry_path(entry.name())?);
            if entry.is_dir() {
                std::fs::create_dir_all(&target)?;
            } else {
                if let Some(parent) = target.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                let mut output = std::fs::File::create(target)?;
                std::io::copy(&mut entry, &mut output)?;
            }
        }
        let manifest_path = self.path.join("manifest.json");
        if !manifest_path.is_file() {
            return Err(PluginsError::InvalidManifest(
                "manifest.json not found in .zcx archive".into(),
            ));
        }
        // The manifest used for registration is exactly the staged file, not
        // another ZIP entry with a shadowed or normalized path.
        let manifest = PluginManifest::from_file(&manifest_path)?;
        manifest.validate()?;
        validate_install_id(&manifest.id)?;
        Ok(manifest)
    }
}
impl Drop for StagedPlugin {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}
fn backup_install(install: &Path, root: &Path) -> std::io::Result<Option<PathBuf>> {
    match std::fs::symlink_metadata(install) {
        Ok(_) => {
            let path = root.join(format!(".zoro-backup-{}", uuid::Uuid::new_v4()));
            std::fs::rename(install, &path)?;
            Ok(Some(path))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}
fn remove_owned_path(path: &Path) -> std::io::Result<()> {
    let info = std::fs::symlink_metadata(path)?;
    if info.file_type().is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}
fn restore_install(
    install: &Path,
    backup: Option<&Path>,
    new_installed: bool,
) -> std::io::Result<()> {
    if new_installed {
        remove_owned_path(install)?;
    }
    if let Some(backup) = backup {
        std::fs::rename(backup, install).map_err(|error| {
            std::io::Error::other(format!(
                "Could not restore previous plugin from {}: {error}",
                backup.display()
            ))
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod archive_boundary_tests {
    use super::*;
    use std::io::Write;
    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    fn root() -> Temp {
        let dir = std::env::temp_dir().join(format!("zoro-plugin-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        Temp(dir)
    }
    fn package(path: &Path, id: &str, entries: &[(&str, &[u8])]) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        let opt = zip::write::SimpleFileOptions::default();
        zip.start_file("manifest.json", opt).unwrap();
        zip.write_all(serde_json::json!({"id":id,"name":"Test","version":"1","description":"test","main":"dist/index.js"}).to_string().as_bytes()).unwrap();
        for (name, bytes) in entries {
            zip.start_file(*name, opt).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
    }
    #[test]
    fn test_invalid_replacement_cannot_escape_or_remove_previous_plugin() {
        let root = root();
        let good = root.0.join("good.zcx");
        let bad = root.0.join("bad.zcx");
        package(&good, "com.example.test", &[("dist/index.js", b"previous")]);
        let mut registry = PluginRegistry::new(root.0.clone());
        let old = registry.install_from_zcx(good.to_str().unwrap()).unwrap();
        package(
            &bad,
            "com.example.test",
            &[("dist/index.js", b"new"), ("../escape.txt", b"outside")],
        );
        assert!(registry.install_from_zcx(bad.to_str().unwrap()).is_err());
        assert!(!root.0.join("plugins/installed/escape.txt").exists());
        assert_eq!(
            std::fs::read(Path::new(&old.path).join("dist/index.js")).unwrap(),
            b"previous"
        );
        assert_eq!(PluginRegistry::new(root.0.clone()).list_plugins().len(), 1);
    }
    #[test]
    fn test_uninstall_rejects_forged_installed_path_and_keeps_external_file() {
        let root = root();
        let external = root.0.join("unrelated");
        std::fs::create_dir(&external).unwrap();
        std::fs::write(external.join("keep.txt"), b"keep").unwrap();
        let mut registry = PluginRegistry::new(root.0.clone());
        registry.config.plugins.push(PluginEntry {
            id: "com.example.test".into(),
            enabled: true,
            mode: PluginMode::Installed,
            path: external.to_string_lossy().into_owned(),
        });
        registry.save_config().unwrap();
        assert!(registry.uninstall("com.example.test").is_err());
        assert_eq!(std::fs::read(external.join("keep.txt")).unwrap(), b"keep");
        assert_eq!(registry.config.plugins.len(), 1);
    }

    #[test]
    fn test_portable_archive_paths_and_successful_replacement() {
        for name in [
            r"..\escape",
            "/absolute",
            r"C:\absolute",
            "nested/.. /escape",
            "nested/CON.txt",
            "file:alternate",
        ] {
            assert!(archive_entry_path(name).is_err(), "{name}");
        }
        assert_eq!(
            archive_entry_path(r"dist\index.js").unwrap(),
            PathBuf::from("dist").join("index.js")
        );
        let root = root();
        let good = root.0.join("good.zcx");
        let updated = root.0.join("updated.zcx");
        package(&good, "com.example.test", &[("dist/index.js", b"previous")]);
        package(
            &updated,
            "com.example.test",
            &[("dist/index.js", b"updated")],
        );
        let mut registry = PluginRegistry::new(root.0.clone());
        registry.install_from_zcx(good.to_str().unwrap()).unwrap();
        let info = registry
            .install_from_zcx(updated.to_str().unwrap())
            .unwrap();
        assert_eq!(
            std::fs::read(Path::new(&info.path).join("dist/index.js")).unwrap(),
            b"updated"
        );
        assert_eq!(
            std::fs::read_dir(PluginRegistry::installed_dir(&root.0))
                .unwrap()
                .count(),
            1
        );
        registry.uninstall("com.example.test").unwrap();
        assert!(!Path::new(&info.path).exists());
        assert!(registry.list_plugins().is_empty());
    }

    #[test]
    fn test_archive_manifest_id_cannot_be_a_parent_path() {
        let root = root();
        let archive = root.0.join("bad.zcx");
        package(&archive, "../escape", &[("dist/index.js", b"outside")]);
        let mut registry = PluginRegistry::new(root.0.clone());
        assert!(registry
            .install_from_zcx(archive.to_str().unwrap())
            .is_err());
        assert!(!root.0.join("plugins/escape").exists());
    }
}
