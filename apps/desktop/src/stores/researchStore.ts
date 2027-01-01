import * as commands from "@/lib/commands";
import type { EvidenceAnchor, ResolvedAnchor } from "@/lib/research";
// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { create } from "zustand";
import { useTabStore } from "./tabStore";
interface ResearchState {
	revision: number;
	expandedPaper: string | null;
	pending: ResolvedAnchor | null;
	agentContext: string;
	notice: string | null;
	changed: (paperId: string) => void;
	setNotice: (notice: string | null) => void;
	setPending: (pending: ResolvedAnchor | null) => void;
	setAgentContext: (agentContext: string) => void;
}
export const useResearchStore = create<ResearchState>((set) => ({
	revision: 0,
	expandedPaper: null,
	pending: null,
	agentContext: "",
	notice: null,
	changed: (paperId) =>
		set((s) => ({ revision: s.revision + 1, expandedPaper: paperId })),
	setNotice: (notice) => set({ notice }),
	setPending: (pending) => set({ pending }),
	setAgentContext: (agentContext) => set({ agentContext }),
}));
export async function openEvidence(anchor: EvidenceAnchor) {
	try {
		const resolved = await commands.evidenceResolve(anchor);
		const state = useResearchStore.getState();
		state.setNotice(resolved.reason);
		state.setPending(resolved);
		useTabStore.getState().openTab({
			type: "reader",
			paperId: anchor.paper_id,
			readerMode: "pdf",
			pdfFilename: resolved.filename,
			title: anchor.label || `PDF p.${anchor.page}`,
		});
	} catch (error) {
		useResearchStore.getState().setNotice(String(error));
	}
}
