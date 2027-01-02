// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { invoke } from "@tauri-apps/api/core";

export interface CliStatusResponse {
	installed: boolean;
	path: string | null;
	sidecar_found: boolean;
}

export const checkCliInstalled = () =>
	invoke<CliStatusResponse>("check_cli_installed");

export const installCli = () => invoke<CliStatusResponse>("install_cli");

export const uninstallCli = () => invoke<CliStatusResponse>("uninstall_cli");

export const spawnTerminal = (paperId: string) =>
	invoke<string>("spawn_terminal", { paperId });

export const writeTerminal = (terminalId: string, data: string) =>
	invoke<void>("write_terminal", { terminalId, data });

export const resizeTerminal = (
	terminalId: string,
	cols: number,
	rows: number,
) => invoke<void>("resize_terminal", { terminalId, cols, rows });

export const closeTerminal = (terminalId: string) =>
	invoke<void>("close_terminal", { terminalId });

export const getTerminalHistory = (terminalId: string) =>
	invoke<string>("get_terminal_history", { terminalId });
