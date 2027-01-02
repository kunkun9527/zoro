import assert from "node:assert/strict";
import test from "node:test";
import {
	addMessageToTree,
	getActiveBranchFromRoots,
	restoreConversation,
	treeToFlat,
} from "../src/lib/conversationTree.ts";

const msg = (id, parentId, childrenIds = [], role = "user") => ({
	id,
	parentId,
	childrenIds,
	role,
	text: id,
	timestamp: 1,
});

test("explicit separate conversation roots survive persisted roundtrip", () => {
	const input = [msg("a", null), msg("b", null)];
	const tree = restoreConversation(input);
	assert.deepEqual(tree.rootMessageIds, ["a", "b"]);
	assert.equal(tree.messageMap.b.parentId, null);
	assert.deepEqual(
		getActiveBranchFromRoots(
			tree.messageMap,
			tree.rootMessageIds,
			tree.activeLeafId,
		).map((x) => x.id),
		["b"],
	);
});
test("restored branches keep children in original order even if records arrive out of order", () => {
	const input = [
		msg("new", "root", [], "agent"),
		msg("root", null, ["old", "new"]),
		msg("old", "root", [], "agent"),
	];
	const tree = restoreConversation(input);
	assert.deepEqual(tree.messageMap.root.childrenIds, ["old", "new"]);
	assert.equal(tree.activeLeafId, "new");
	assert.deepEqual(
		getActiveBranchFromRoots(
			tree.messageMap,
			tree.rootMessageIds,
			tree.activeLeafId,
		).map((x) => x.id),
		["root", "new"],
	);
});
test("legacy messages without tree metadata still form a linear history", () => {
	const tree = restoreConversation([
		{ id: "a", role: "user", text: "a", timestamp: 1 },
		{ id: "b", role: "agent", text: "b", timestamp: 2 },
	]);
	assert.deepEqual(tree.rootMessageIds, ["a"]);
	assert.equal(tree.messageMap.b.parentId, "a");
	assert.deepEqual(tree.messageMap.a.childrenIds, ["b"]);
	const flat = treeToFlat(
		tree.messageMap,
		tree.rootMessageIds,
		tree.activeLeafId,
	);
	assert.deepEqual(
		flat.map((x) => x.id),
		["a", "b"],
	);
});
test("replaying root insertion keeps a unique root identity", () => {
	const first = addMessageToTree({}, [], msg("a", null));
	const second = addMessageToTree(
		first.messageMap,
		first.rootMessageIds,
		msg("a", null),
	);
	assert.deepEqual(second.rootMessageIds, ["a"]);
});
test("damaged parent cycles, stale child links and orphaned messages are recovered without erasing healthy roots", () => {
	const input = [
		msg("healthy", null, ["healthy-child", "gone"]),
		msg("healthy-child", "healthy", [], "agent"),
		msg("a", "b", ["b"]),
		msg("b", "a", ["a"]),
		msg("orphan", "missing"),
	];
	const tree = restoreConversation(input);
	assert.equal(Object.keys(tree.messageMap).length, 5);
	assert.ok(tree.repairs >= 3);
	assert.deepEqual(tree.messageMap.healthy.childrenIds, ["healthy-child"]);
	assert.equal(tree.messageMap.orphan.parentId, null);
	assert.ok(
		tree.rootMessageIds.includes("healthy") &&
			tree.rootMessageIds.includes("orphan"),
	);
	for (const node of Object.values(tree.messageMap)) {
		const branch = getActiveBranchFromRoots(
			tree.messageMap,
			tree.rootMessageIds,
			node.id,
		);
		assert.ok(branch.length <= 5);
		assert.equal(branch.at(-1).id, node.id);
		assert.equal(branch[0].parentId, null);
	}
});
