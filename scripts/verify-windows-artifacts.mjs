// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat, open, writeFile } from "node:fs/promises";
import path from "node:path";
export function expectedNames(version, arch) {
  if (!/^[0-9][0-9A-Za-z.+-]*$/.test(version) || !["x64","aarch64"].includes(arch)) throw new Error("Invalid package version / architecture");
  return [`Zoro_${version}_${arch}-setup.exe`,`Zoro_${version}_${arch}_en-US.msi`];
}
async function files(dir) {
  const result=[];
  for (const entry of await readdir(dir,{withFileTypes:true})) {
    const full=path.join(dir,entry.name);
    if(entry.isDirectory()) result.push(...await files(full));
    else if(entry.isFile()) result.push(full);
  }
  return result;
}
export async function verifyBundle(root,version,arch) {
  const list=await files(root);
  const manifest=[];
  for(const name of expectedNames(version,arch)) {
    const matches=list.filter((file)=>path.basename(file)===name);
    if(matches.length!==1)throw new Error(`Expected exactly one ${name}, found ${matches.length}`);
    const file=matches[0],st=await stat(file);
    const magic=Buffer.alloc(8);const handle=await open(file,"r");
    try{await handle.read(magic,0,8,0);}finally{await handle.close();}
    if(st.size<8||(name.endsWith(".exe")?magic.subarray(0,2).toString("ascii")!=="MZ":magic.toString("hex")!=="d0cf11e0a1b11ae1"))throw new Error(`Invalid installer header: ${name}`);
    const hash=createHash("sha256");for await(const chunk of createReadStream(file))hash.update(chunk);
    manifest.push({name,path:path.relative(root,file),bytes:st.size,sha256:hash.digest("hex")});
  }
  return {version,arch,installers:manifest};
}
if(process.argv[1]?.endsWith("verify-windows-artifacts.mjs")){
  const [root,version,arch,output]=process.argv.slice(2);
  if(!root||!version||!arch||!output)throw new Error("Usage: verify-windows-artifacts.mjs bundle-root version arch manifest.json");
  const manifest=await verifyBundle(root,version,arch);
  await writeFile(output,JSON.stringify(manifest,null,2)+"\n");
  console.log(JSON.stringify(manifest,null,2));
}
