// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

mod backend;
mod commands;
mod config;
mod output;

use std::process;

use backend::Backend;
use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;

#[derive(Parser)]
#[command(
    name = "zoro",
    about = "Zoro CLI — AI-native literature management from the command line",
    version
)]
struct Cli {
    /// Output JSON instead of human-friendly tables (for agent/script use)
    #[arg(long, global = true)]
    json: bool,

    /// Custom data directory (default: ~/.zoro, or ZORO_DATA_DIR env)
    #[arg(long, global = true)]
    data_dir: Option<String>,

    /// Skip optional desktop refresh notification (data is always local)
    #[arg(long, global = true)]
    local: bool,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Search papers (full-text search)
    Search {
        /// Search query
        query: String,
        /// Maximum results
        #[arg(long, default_value = "20")]
        limit: i64,
    },

    /// List papers with optional filters
    List {
        /// Filter by collection name or ID
        #[arg(long)]
        collection: Option<String>,
        /// Filter by tag name
        #[arg(long)]
        tag: Option<String>,
        /// Filter by read status (unread, reading, read)
        #[arg(long)]
        status: Option<String>,
        /// Maximum results
        #[arg(long, default_value = "50")]
        limit: i64,
    },

    /// Get paper details by ID or slug
    Get {
        /// Paper ID or slug
        paper: String,
    },

    /// Add a paper (by PDF path, URL, DOI, or arXiv ID)
    Add {
        /// PDF file path, URL, DOI, or arXiv ID
        source: String,
    },

    /// Open a paper in the desktop app
    Open {
        /// Paper ID or slug
        paper: String,
    },

    /// Delete a paper
    Delete {
        /// Paper ID or slug
        paper: String,
    },

    /// Manage collections
    Collections {
        #[command(subcommand)]
        action: CollectionCommands,
    },

    /// Manage tags
    Tags {
        #[command(subcommand)]
        action: TagCommands,
    },

    /// Manage notes
    Notes {
        #[command(subcommand)]
        action: NoteCommands,
    },

    /// Export paper citations
    Export {
        /// Paper ID or slug
        paper: String,
        /// Export format
        #[arg(long, default_value = "bibtex")]
        format: String,
    },

    /// Find verifiable original-PDF page evidence
    Evidence {
        paper: String,
        #[arg(default_value = "")]
        query: String,
        #[arg(long)]
        page: Option<u32>,
        #[arg(long)]
        attachment: Option<String>,
        #[arg(long, default_value = "10")]
        limit: usize,
    },
    /// Read or save cross-paper comparison notes with explicit evidence
    Compare {
        #[command(subcommand)]
        action: CompareCommands,
    },
    /// Show connection status and library statistics
    Status,

    /// Install the zoro CLI command to system PATH
    InstallCli,

    /// Uninstall the zoro CLI command from system PATH
    UninstallCli,
}

#[derive(Subcommand)]
enum CompareCommands {
    /// List stored evidence comparisons
    List,
    /// Save a comparison JSON file; anchors are checked against the original PDF
    Save { file: std::path::PathBuf },
}

#[derive(Subcommand)]
enum CollectionCommands {
    /// List all collections
    List,
    /// Create a new collection
    Create {
        /// Collection name
        name: String,
        /// Optional description
        #[arg(long)]
        description: Option<String>,
    },
    /// Add a paper to a collection
    Add {
        /// Paper ID or slug
        paper: String,
        /// Collection name or ID
        collection: String,
    },
    /// Remove a paper from a collection
    Remove {
        /// Paper ID or slug
        paper: String,
        /// Collection name or ID
        collection: String,
    },
}

#[derive(Subcommand)]
enum TagCommands {
    /// List all tags
    List,
    /// Add a tag to a paper
    Add {
        /// Paper ID or slug
        paper: String,
        /// Tag name
        tag: String,
    },
    /// Remove a tag from a paper
    Remove {
        /// Paper ID or slug
        paper: String,
        /// Tag name
        tag: String,
    },
}

#[derive(Subcommand)]
enum NoteCommands {
    /// List notes for a paper
    List {
        /// Paper ID or slug
        paper: String,
    },
    /// Add a note to a paper
    Add {
        /// Paper ID or slug
        paper: String,
        /// Note content
        content: String,
    },
    /// Delete a note
    Delete {
        /// Note ID
        note_id: String,
    },
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env().add_directive("zoro=warn".parse().unwrap()))
        .with_writer(std::io::stderr)
        .init();

    let cli = Cli::parse();
    let data_dir = config::resolve_data_dir(cli.data_dir.as_deref());

    let result = run(cli, data_dir).await;
    if let Err(e) = result {
        eprintln!("Error: {}", e);
        process::exit(1);
    }
}

type CommandResult = Result<Effect, Box<dyn std::error::Error>>;

/// Successful commands declare their observable effect. The caller is the sole
/// writer of optional desktop refresh notifications; reads and failures never
/// wake the desktop, and explicit navigation remains distinct.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Effect {
    ReadOnly,
    LibraryChanged,
}

async fn run(cli: Cli, data_dir: std::path::PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    // Installation is independent of the library's availability.
    match &cli.command {
        Commands::InstallCli => return commands::install_cli::install_cli(),
        Commands::UninstallCli => return commands::install_cli::uninstall_cli(),
        _ => {}
    }
    let backend = backend::connect(&data_dir)?;
    let effect = dispatch(cli.command, &backend, &data_dir, cli.json).await?;
    if effect == Effect::LibraryChanged && !cli.local {
        let _ = backend::notify_desktop(&data_dir, None).await;
    }
    Ok(())
}

async fn dispatch(
    command: Commands,
    backend: &backend::local::LocalBackend,
    data_dir: &std::path::Path,
    json: bool,
) -> CommandResult {
    use Effect::{LibraryChanged, ReadOnly};
    match command {
        Commands::Search { query, limit } => {
            commands::papers::search(backend, &query, limit, json).map(|()| ReadOnly)
        }
        Commands::List {
            collection,
            tag,
            status,
            limit,
        } => commands::papers::list(
            backend,
            collection.as_deref(),
            tag.as_deref(),
            status.as_deref(),
            limit,
            json,
        )
        .map(|()| ReadOnly),
        Commands::Get { paper } => commands::papers::get(backend, &paper, json).map(|()| ReadOnly),
        Commands::Add { source } => {
            commands::papers::add(backend, &source, json).map(|()| LibraryChanged)
        }
        Commands::Open { paper } => open_paper(backend, data_dir, &paper, json).await,
        Commands::Delete { paper } => {
            commands::papers::delete(backend, &paper, json).map(|()| LibraryChanged)
        }
        Commands::Collections { action } => execute_collection(action, backend, json),
        Commands::Tags { action } => execute_tag(action, backend, json),
        Commands::Notes { action } => execute_note(action, backend, json),
        Commands::Export { paper, format } => {
            commands::export::export(backend, &paper, &format).map(|()| ReadOnly)
        }
        Commands::Evidence {
            paper,
            query,
            page,
            attachment,
            limit,
        } => {
            let report = backend.evidence(&paper, attachment.as_deref(), &query, page, limit)?;
            println!("{}", serde_json::to_string_pretty(&report)?);
            Ok(ReadOnly)
        }
        Commands::Compare { action } => execute_comparison(action, backend, json),
        Commands::Status => commands::status::status(backend, json).map(|()| ReadOnly),
        Commands::InstallCli => commands::install_cli::install_cli().map(|()| ReadOnly),
        Commands::UninstallCli => commands::install_cli::uninstall_cli().map(|()| ReadOnly),
    }
}

async fn open_paper(
    backend: &dyn Backend,
    data_dir: &std::path::Path,
    paper: &str,
    json: bool,
) -> CommandResult {
    let paper = backend.get_paper(paper)?;
    if !backend::notify_desktop(data_dir, Some(&paper.id)).await {
        return Err(
            "Zoro desktop is not available for this library; start it and retry open.".into(),
        );
    }
    output::print_success_msg(&format!("Opened {}", paper.title), json);
    Ok(Effect::ReadOnly)
}

fn execute_collection(
    action: CollectionCommands,
    backend: &dyn Backend,
    json: bool,
) -> CommandResult {
    use Effect::{LibraryChanged, ReadOnly};
    match action {
        CollectionCommands::List => commands::collections::list(backend, json).map(|()| ReadOnly),
        CollectionCommands::Create { name, description } => {
            commands::collections::create(backend, &name, description.as_deref(), json)
                .map(|()| LibraryChanged)
        }
        CollectionCommands::Add { paper, collection } => {
            commands::collections::add_paper(backend, &paper, &collection, json)
                .map(|()| LibraryChanged)
        }
        CollectionCommands::Remove { paper, collection } => {
            commands::collections::remove_paper(backend, &paper, &collection, json)
                .map(|()| LibraryChanged)
        }
    }
}

fn execute_tag(action: TagCommands, backend: &dyn Backend, json: bool) -> CommandResult {
    use Effect::{LibraryChanged, ReadOnly};
    match action {
        TagCommands::List => commands::tags::list(backend, json).map(|()| ReadOnly),
        TagCommands::Add { paper, tag } => {
            commands::tags::add(backend, &paper, &tag, json).map(|()| LibraryChanged)
        }
        TagCommands::Remove { paper, tag } => {
            commands::tags::remove(backend, &paper, &tag, json).map(|()| LibraryChanged)
        }
    }
}

fn execute_note(action: NoteCommands, backend: &dyn Backend, json: bool) -> CommandResult {
    use Effect::{LibraryChanged, ReadOnly};
    match action {
        NoteCommands::List { paper } => {
            commands::notes::list(backend, &paper, json).map(|()| ReadOnly)
        }
        NoteCommands::Add { paper, content } => {
            commands::notes::add(backend, &paper, &content, json).map(|()| LibraryChanged)
        }
        NoteCommands::Delete { note_id } => {
            commands::notes::delete(backend, &note_id, json).map(|()| LibraryChanged)
        }
    }
}

fn execute_comparison(
    action: CompareCommands,
    backend: &backend::local::LocalBackend,
    json: bool,
) -> CommandResult {
    match action {
        CompareCommands::List => {
            println!("{}", serde_json::to_string_pretty(&backend.comparisons()?)?);
            Ok(Effect::ReadOnly)
        }
        CompareCommands::Save { file } => {
            let comparison: zoro_core::evidence::Comparison =
                serde_json::from_str(&std::fs::read_to_string(file)?)?;
            backend.save_comparison(&comparison)?;
            output::print_success_msg(&format!("Saved comparison {}", comparison.id), json);
            Ok(Effect::LibraryChanged)
        }
    }
}
