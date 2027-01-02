import assert from "node:assert/strict";
import test from "node:test";
import { patchTool } from "../src/lib/conversationEvents.ts";

function state() {
	return {
		messageMap: {
			user: {
				id: "user",
				role: "user",
				text: "Correct user text",
				timestamp: 1,
				parentId: null,
				childrenIds: ["tool"],
			},
			tool: {
				id: "tool",
				role: "tool",
				text: "",
				toolCallId: "id",
				toolStatus: "running",
				timestamp: 2,
				parentId: "user",
				childrenIds: [],
			},
		},
		rootMessageIds: ["user"],
		activeLeafId: "tool",
		streaming: true,
	};
}
test("tool update with missing identity never writes into a user or assistant message", () => {
	const s = state();
	assert.deepEqual(
		patchTool(s, undefined, () => ({ text: "wrong" })),
		{},
	);
	assert.equal(s.messageMap.user.text, "Correct user text");
});
test("a tool result changes only the matching tool message", () => {
	const s = state();
	const patch = patchTool(s, "id", () => ({
		toolStatus: "completed",
		toolResult: "42",
	}));
	assert.equal(patch.messageMap.tool.toolResult, "42");
	assert.equal(patch.messageMap.tool.toolStatus, "completed");
	assert.equal(patch.messageMap.user, s.messageMap.user);
	assert.equal(s.messageMap.tool.toolStatus, "running");
});
test("ACP and built-in Chat chunks, tool result and terminal events share correct tree transitions", async () => {
	const { reduceAgentEvent, reduceChatEvent } = await import(
		"../src/lib/conversationEvents.ts"
	);
	let n = 0;
	const identity = () => ({ id: `new-${++n}`, timestamp: n + 2 });
	let s = state();
	const apply = (reducer, event) => {
		s = { ...s, ...reducer(s, event, identity) };
	};
	apply(reduceAgentEvent, {
		kind: "thought_chunk",
		session_id: "s",
		text: "think",
	});
	const thought = s.activeLeafId;
	apply(reduceAgentEvent, {
		kind: "thought_chunk",
		session_id: "s",
		text: " more",
	});
	assert.equal(s.messageMap[thought].text, "think more");
	apply(reduceChatEvent, { kind: "text_chunk", text: "answer" });
	const answer = s.activeLeafId;
	apply(reduceAgentEvent, {
		kind: "text_chunk",
		session_id: "s",
		text: " tail",
	});
	assert.equal(s.messageMap[answer].text, "answer tail");
	apply(reduceChatEvent, {
		kind: "tool_call",
		tool_call_id: "next",
		name: "lookup",
		arguments: "{}",
		needs_confirmation: true,
	});
	const tool = s.activeLeafId;
	assert.equal(s.messageMap[tool].toolStatus, "pending_confirmation");
	apply(reduceChatEvent, {
		kind: "tool_result",
		tool_call_id: "next",
		result: "42",
	});
	assert.equal(s.messageMap[tool].toolResult, "42");
	assert.equal(s.messageMap[tool].needsConfirmation, false);
	apply(reduceAgentEvent, { kind: "prompt_done", session_id: "s" });
	assert.equal(s.streaming, false);
	assert.equal(s.messageMap.tool.toolStatus, "completed");
	assert.equal(s.messageMap.user.text, "Correct user text");
});

test("a malformed non-tool node with a matching tool call ID is not a tool result target", () => {
	const s = state();
	s.messageMap.user.toolCallId = "wrong-role";
	assert.deepEqual(
		patchTool(s, "wrong-role", () => ({ text: "corrupted" })),
		{},
	);
});

test("ACP tool updates merge specified fields without losing earlier arguments or output", async () => {
	const { reduceAgentEvent } = await import("../src/lib/conversationEvents.ts");
	const s = state();
	s.messageMap.tool.toolArguments = "input";
	s.messageMap.tool.toolResult = "existing";
	let patch = reduceAgentEvent(
		s,
		{
			kind: "tool_call_update",
			session_id: "s",
			tool_call_id: "id",
			status: "completed",
			content_text: "new text",
			raw_input: "new input",
			raw_output: "new output",
		},
		() => ({ id: "x", timestamp: 3 }),
	);
	assert.deepEqual(
		[
			patch.messageMap.tool.toolStatus,
			patch.messageMap.tool.text,
			patch.messageMap.tool.toolArguments,
			patch.messageMap.tool.toolResult,
		],
		["completed", "new text", "new input", "new output"],
	);
	patch = reduceAgentEvent(
		s,
		{ kind: "tool_call_update", session_id: "s", tool_call_id: "id" },
		() => ({ id: "x", timestamp: 3 }),
	);
	assert.deepEqual(
		[
			patch.messageMap.tool.toolStatus,
			patch.messageMap.tool.text,
			patch.messageMap.tool.toolArguments,
			patch.messageMap.tool.toolResult,
		],
		["running", "", "input", "existing"],
	);
});

test("an anonymous tool node cannot be updated by an anonymous result", () => {
	const s = state();
	s.messageMap.tool.toolCallId = undefined;
	assert.deepEqual(
		patchTool(s, undefined, () => ({ toolResult: "wrong anonymous result" })),
		{},
	);
});
