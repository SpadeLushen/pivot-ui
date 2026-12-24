import { DefaultPackageManager, SettingsManager, getAgentDir } from "@earendil-works/pi-coding-agent";
import { basename, dirname, join } from "node:path";
import { existsSync, statSync, realpathSync } from "node:fs";
import { nativeProjectTrusted } from "../native-mcp-runtime";

export async function childResourceInventory(cwd:string) {
  const agentDir=getAgentDir(), settingsManager=SettingsManager.create(cwd,agentDir);
  const trusted=nativeProjectTrusted(cwd,agentDir,settingsManager);
  settingsManager.setProjectTrusted(trusted);
  const manager=new DefaultPackageManager({cwd,agentDir,settingsManager});
  const resolved=await manager.resolve(async()=>"skip");
  const entries=new Map<string,{id:string;label:string;path:string}>();
  for(const item of resolved.extensions) {
    if(!item.enabled || (item.metadata.scope==="project" && !trusted) || !existsSync(item.path))continue;
    // Never pass a directory to the loader: it can discover multiple entrypoints.
    const path=statSync(item.path).isDirectory()?["index.ts","index.js"].map(n=>join(item.path,n)).find(f=>existsSync(f)):item.path;
    if(!path || !/\.[cm]?[jt]s$/.test(path))continue;
    const canonical=realpathSync(path);
    const id=JSON.stringify([item.metadata.scope,item.metadata.source,canonical]);
    const name=basename(path).startsWith("index.")?basename(dirname(path)):basename(path);
    entries.set(id,{id,label:name+" · "+item.metadata.source,path:canonical});
  }
  const skillPaths = resolved.skills
    .filter(item => item.enabled && (trusted || item.metadata.scope !== "project"))
    .map(item => item.path);
  return { extensions: [...entries.values()], skillPaths, settingsManager };
}
