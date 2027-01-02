// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
export function checkVersions(root, expectedVersion) {
const read=(file)=>readFileSync(path.join(root,file),"utf8").replaceAll("\r\n","\n");
const version=JSON.parse(read("package.json")).version;
if(expectedVersion) assert.equal(version,expectedVersion,"release version must be committed");
const manifests=["package.json","apps/desktop/package.json","apps/browser-extension/package.json","apps/browser-extension/manifest.json","apps/desktop/src-tauri/tauri.conf.json","packages/core/package.json","packages/plugin-sdk/package.json"];
for(const file of manifests) assert.equal(JSON.parse(read(file)).version,version,file);
assert.match(read("Cargo.toml"),new RegExp(`\\[workspace\\.package\\]\\s+version = "${version.replaceAll(".","\\.")}"`));
for(const file of ["apps/desktop/src-tauri/Cargo.toml",...readdirSync(path.join(root,"crates")).map((dir)=>`crates/${dir}/Cargo.toml`)]) {
  assert.match(read(file),/^version\.workspace = true$/m,file);
  const name=read(file).match(/^name = "([^"]+)"/m)[1];
  assert.ok(read("Cargo.lock").includes(`name = "${name}"\nversion = "${version}"`),name);
}
assert.deepEqual(JSON.parse(read(manifests[4])).plugins.updater.endpoints,["https://github.com/kunkun9527/zoro/releases/latest/download/latest.json"]);
return version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
  const version=checkVersions(root,process.argv[2]);
  console.log(`Version ${version}: all manifests, Rust lock, updater source agree`);
}
