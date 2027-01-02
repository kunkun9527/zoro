import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
	expectedNames,
	verifyBundle,
} from "../../../scripts/verify-windows-artifacts.mjs";
test("installer manifest verifies both expected names and real headers", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "zoro-release-"));
	try {
		const [exe, msi] = expectedNames("0.2.0", "x64");
		await mkdir(path.join(root, "nsis"));
		await mkdir(path.join(root, "msi"));
		await writeFile(path.join(root, "nsis", exe), Buffer.from("MZfixture"));
		await assert.rejects(verifyBundle(root, "0.2.0", "x64"), /msi/);
		await writeFile(
			path.join(root, "msi", msi),
			Buffer.from("d0cf11e0a1b11ae100", "hex"),
		);
		const manifest = await verifyBundle(root, "0.2.0", "x64");
		assert.equal(manifest.installers.length, 2);
		assert.ok(
			manifest.installers.every((i) => i.sha256.length === 64 && i.bytes >= 8),
		);
		await writeFile(path.join(root, "msi", msi), "wrong magic");
		await assert.rejects(verifyBundle(root, "0.2.0", "x64"), /header/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
