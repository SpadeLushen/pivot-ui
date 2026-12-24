import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getPivotUiConfigDir } from "../attachment-config";
import { isThinkingLevelOption, type ThinkingLevelOption } from "../thinking-levels";

export interface Role { name: string; description: string; appendSystemPrompt: string; model: string; thinkingLevel: ThinkingLevelOption }
export interface ConfiguredRole extends Role { enabled: boolean }
export interface Config { enabled: boolean; maxConcurrent: number; showInList: boolean; showRunningOnly: boolean; listLayout: "flat"|"branch"; openTarget: "main"|"right"; childExtensions: string[]; agents: ConfiguredRole[] }
const defaults: Config = { enabled:false, maxConcurrent:1, showInList:true, showRunningOnly:false, listLayout:"branch", openTarget:"main", childExtensions:[], agents:[] };
export function checkedRole(r: Role): Role {
  if (!r || typeof r.name !== "string" || !/^[\w-]{1,64}$/.test(r.name) || typeof r.description !== "string" || !r.description.trim() ||
    typeof r.appendSystemPrompt !== "string" || typeof r.model !== "string" || !/^[^/\s]+\/\S+$/.test(r.model) || !isThinkingLevelOption(r.thinkingLevel)) throw Error("Invalid agent role: name, description, model or thinking level");
  return {name:r.name, description:r.description, appendSystemPrompt:r.appendSystemPrompt, model:r.model, thinkingLevel:r.thinkingLevel};
}
function checked(c:Config):Config {
  if (!c || typeof c.enabled!=="boolean" || typeof c.showInList!=="boolean" || !Number.isSafeInteger(c.maxConcurrent) || c.maxConcurrent<1 || c.maxConcurrent>16 ||
    !["branch","flat"].includes(c.listLayout) || !["main","right"].includes(c.openTarget) || !Array.isArray(c.agents) || !Array.isArray(c.childExtensions) || !c.childExtensions.every(x=>typeof x==="string" && x.length>0)) throw Error("Invalid Subagents configuration");
  if (c.showRunningOnly !== undefined && typeof c.showRunningOnly !== "boolean") throw Error("Invalid showRunningOnly flag");
  const agents=c.agents.map(r => {
    const role = checkedRole(r);
    if (r.enabled !== undefined && typeof r.enabled !== "boolean") throw Error("Invalid role enabled flag: " + role.name);
    return { ...role, enabled: r.enabled ?? true };
  });
  if(new Set(agents.map(r=>r.name.toLowerCase())).size!==agents.length) throw Error("Duplicate agent name");
  return {enabled:c.enabled,maxConcurrent:c.maxConcurrent,showInList:c.showInList,showRunningOnly:c.showRunningOnly ?? false,listLayout:c.listLayout,openTarget:c.openTarget,agents,childExtensions:[...new Set(c.childExtensions)]};
}
const file=()=>join(getPivotUiConfigDir(),"subagents.json");
export function readConfig():{config:Config;revision:string} {
  if(!existsSync(file())) return {config:defaults,revision:"0"};
  const d=JSON.parse(readFileSync(file(),"utf8"));
  if(d.version!==1 || typeof d.revision!=="string") throw Error("Invalid subagents.json");
  return {revision:d.revision, config:checked(d.config)};
}
export function saveConfig(value:Config, expected:string, available:string[]) {
  const current=readConfig();
  if(expected!==current.revision) throw Error("Settings changed; reopen settings before saving");
  const config=checked(value);
  if(config.childExtensions.some(x=>!current.config.childExtensions.includes(x) && !available.includes(x))) throw Error("Extension is not installed or not trusted here");
  const revision=randomUUID(), tmp=file()+"."+revision+".tmp";
  mkdirSync(getPivotUiConfigDir(),{recursive:true});
  try {writeFileSync(tmp,JSON.stringify({version:1,revision,config},null,2)+"\n",{flag:"wx",mode:0o600}); renameSync(tmp,file());}
  finally { if(existsSync(tmp))unlinkSync(tmp); }
  return {config,revision};
}
export function enabledConfig() {const {config}=readConfig(); if(!config.enabled) throw Error("Native Subagents are disabled");return config;}
