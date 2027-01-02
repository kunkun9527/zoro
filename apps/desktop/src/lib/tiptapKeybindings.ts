// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import { toProseMirrorKey } from "@/lib/keybindings";
import { useKeybindingStore } from "@/stores/keybindingStore";
import { type Editor, Extension } from "@tiptap/react";

/**
 * Tiptap extension that bridges the keybinding registry into ProseMirror keymaps.
 *
 * For bindings that need to interact with React state (insertLink, insertImage),
 * we dispatch CustomEvents on the editor's DOM element which NoteEditor listens for.
 */
export const ZoroKeymap = Extension.create({
	name: "zoroKeymap",

	addKeyboardShortcuts() {
		const bindings = useKeybindingStore.getState().bindings;

		const shortcuts: Record<string, (props: { editor: Editor }) => boolean> =
			{};

		for (const binding of bindings) {
			if (binding.scope !== "editor" || binding.key === null) continue;
			const pmKey = toProseMirrorKey(binding.key);
			const actionId = binding.id;

			const headingMatch = actionId.match(/^editor\.heading(\d)$/);
			if (headingMatch) {
				const level = Number.parseInt(headingMatch[1], 10) as
					| 1
					| 2
					| 3
					| 4
					| 5
					| 6;
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) =>
					editor.chain().focus().toggleHeading({ level }).run();
			} else if (actionId === "editor.paragraph") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) =>
					editor.chain().focus().setParagraph().run();
			} else if (actionId === "editor.codeBlock") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) =>
					editor.chain().focus().toggleCodeBlock().run();
			} else if (actionId === "editor.blockquote") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) =>
					editor.chain().focus().toggleBlockquote().run();
			} else if (actionId === "editor.horizontalRule") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) =>
					editor.chain().focus().setHorizontalRule().run();
			} else if (actionId === "editor.insertLink") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) => {
					editor.view.dom.dispatchEvent(
						new CustomEvent("zoro-insert-link", { bubbles: true }),
					);
					return true;
				};
			} else if (actionId === "editor.insertImage") {
				shortcuts[pmKey] = ({ editor }: { editor: Editor }) => {
					editor.view.dom.dispatchEvent(
						new CustomEvent("zoro-insert-image", { bubbles: true }),
					);
					return true;
				};
			}
		}

		return shortcuts;
	},
});
