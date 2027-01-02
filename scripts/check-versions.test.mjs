// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { checkVersions } from "./check-versions.mjs";

test("version gate accepts actual manifests and lock with Windows CRLF", () => {
  const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const root = mkdtempSync(path.join(tmpdir(), "zoro-version-"));
  try {
    const files = [
      "package.json", "Cargo.toml", "Cargo.lock",
      "apps/desktop/package.json", "apps/browser-extension/package.json",
      "apps/browser-extension/manifest.json", "apps/desktop/src-tauri/tauri.conf.json",
      "apps/desktop/src-tauri/Cargo.toml", "packages/core/package.json",
      "packages/plugin-sdk/package.json",
      ...readdirSync(path.join(source, "crates")).map((dir) => `crates/${dir}/Cargo.toml`),
    ];
    for (const file of files) {
      const dest = path.join(root, file);
      mkdirSync(path.dirname(dest), {recursive:true});
      writeFileSync(dest, readFileSync(path.join(source,file),"utf8").replace(/\r?\n/g,"\r\n"));
    }
    const version=JSON.parse(readFileSync(path.join(source,"package.json"),"utf8")).version;
    assert.equal(checkVersions(root, version), version);
    const lock = path.join(root,"Cargo.lock");
    const before=readFileSync(lock,"utf8");
    const mismatched=before.replace(`name = "zoro-desktop"\r\nversion = "${version}"`, `name = "zoro-desktop"\r\nversion = "${version}-mismatch"`);
    assert.notEqual(mismatched,before);
    writeFileSync(lock,mismatched);
    assert.throws(() => checkVersions(root), /zoro-desktop/);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});
