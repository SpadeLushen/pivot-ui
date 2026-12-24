import { createAgentSessionServices, getAgentDir, SettingsManager, type InlineExtension } from "@earendil-works/pi-coding-agent";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { enabledConfig, checkedRole, type Role } from "./config";
import { configuredModelRefs } from "../model-catalog";
import { roleModel } from "./role-model";
import { childResourceInventory } from "./extensions";
import { readBuiltinSettings } from "../builtin-extension-settings";
import { nativeMcpExtensions } from "../native-mcp-runtime";
import { llamaExtension } from "../llama-runtime";
import { createPivotModelRuntime } from "../model-runtime";
import { workspaceToolExtension } from "../workspace-tool-extension";
import type { AgentSessionLike } from "../pi-types";
import type { SessionManager } from "@earendil-works/pi-coding-agent";

export interface Snapshot {role:Role;childExtensions:string[]}
export function roleSnapshot(sm:SessionManager):Snapshot {
  const e=sm.getEntries().find(e=>e.type==="custom" && e.customType==="pivot-subagents.role");
  const s=(e?.type==="custom"?e.data:null) as Snapshot|null;
  if(!s || !Array.isArray(s.childExtensions)||!s.childExtensions.every(x=>typeof x==="string"))throw Error("Invalid child role snapshot");
  return {role:checkedRole(s.role),childExtensions:s.childExtensions};
}
const canonical=(s:string)=>existsSync(s)?realpathSync(s):s;
export async function childProfile(cwd:string,snapshot:Snapshot) {
  const c=enabledConfig();
  if(snapshot.childExtensions.some(x=>!c.childExtensions.includes(x)))throw Error("A required child extension was removed");
  const { extensions: inventory, skillPaths, settingsManager } = await childResourceInventory(cwd);
  const required=c.childExtensions.map(id=>{const entry=inventory.find(e=>e.id===id);if(!entry)throw Error("Required extension unavailable: "+id);return entry});
  const current=c.agents.find(r=>r.name===snapshot.role.name);
  if(!current)throw Error("Child role no longer configured: "+snapshot.role.name);
  return { required, role: snapshot.role, skillPaths, settingsManager };
}
export type Profile=Awaited<ReturnType<typeof childProfile>>;
export async function childServices(cwd:string,profile:Profile) {
  const dir = getAgentDir();
  const trusted = profile.settingsManager.isProjectTrusted();
  const modelsPath = join(dir, "models.json");
  const runtime=await createPivotModelRuntime({authPath:join(dir,"auth.json"),modelsPath});
  try {
    return await configureChildServices(cwd, profile, runtime, dir, trusted, modelsPath);
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}

async function configureChildServices(cwd: string, profile: Profile, runtime: Awaited<ReturnType<typeof createPivotModelRuntime>>,
  dir: string, trusted: boolean, modelsPath: string) {
  const { customChat } = await configuredModelRefs(modelsPath);
  // The SDK looks up the selected model again after extension registration.
  // Apply role defaults on each lookup, only on this child’s private runtime.
  const lookup = runtime.getModel.bind(runtime);
  runtime.getModel = (provider, id) => {
    const model = lookup(provider, id);
    return model && roleModel(model, customChat);
  };
  const { builtins } = await readBuiltinSettings(cwd);
  const paths = [...profile.required.map(x => x.path),
    ...builtins.filter(b => b.configured).map(b => `builtin:${b.name}`)];
  let autoPath:string|undefined;
  const guards = { ready: false, failure: "", autoStatus: false };
  const guard: InlineExtension = { name: "pivot-subagent-readiness", factory(pi) {
    pi.on("tool_call", () => {
      if (!guards.ready || guards.failure || (autoPath && !guards.autoStatus)) {
        return { block: true, reason: guards.failure || "Child extensions are not ready" };
      }
    });
  } };
  const services=await createAgentSessionServices({cwd,agentDir:dir,modelRuntime:runtime,
    settingsManager:SettingsManager.inMemory({}, {projectTrusted:trusted}),
    resourceLoaderOptions:{noExtensions:true,additionalExtensionPaths:paths,extensionFactories:[...nativeMcpExtensions(),workspaceToolExtension(),llamaExtension(runtime,dir),guard],
      // Only load skills resolved with workspace settings above. Default discovery
      // against the empty loader settings would ignore project and user exclusions.
      noSkills: true, additionalSkillPaths: profile.skillPaths,
      noPromptTemplates:true,noThemes:true,noContextFiles:!trusted,
      appendSystemPromptOverride:base=>[...base,profile.role.appendSystemPrompt,"Use subagent_inbox for the verbatim instructions your parent sent."]}});
  services.settingsManager = profile.settingsManager;
  const loaded=services.resourceLoader.getExtensions();
  if(loaded.errors.length || services.diagnostics.some(d=>d.type==="error"))throw Error("Child extension startup failed: "+(loaded.errors[0]?.error??services.diagnostics[0]?.message));
  for(const p of profile.required){
    const e=loaded.extensions.find(e=>canonical(e.resolvedPath)===p.path||canonical(e.path)===p.path);
    if(!e)throw Error("Required extension not loaded: "+p.label);
    if(e.tools.has("automode_request_authorization")||e.commands.has("automode")||/pi-automode/i.test(p.id)){
      if(!e.handlers.get("tool_call")?.length || !e.tools.has("automode_request_authorization"))throw Error("Classifier or authorization tool unavailable");
      if(!trusted)throw Error("pi-automode authorization requires a trusted workspace");
      autoPath=p.path;
    }
  }
  function check(inner:AgentSessionLike) {
    if(guards.failure || !inner.bindExtensions) throw Error(guards.failure||"Child extension UI unavailable");
    if (autoPath) {
      const name = "automode_request_authorization";
      const tool = inner.getAllTools().find(t => t.name === name);
      const active = new Set(inner.getActiveToolNames());
      const callable = inner.getCallableToolNames?.().includes(name);
      const reachable = active.has(name) || (callable && (active.has("codemode") ||
        (tool?.exposure === "deferred" && active.has("tool_search"))));
      if (!guards.autoStatus || !tool?.sourceInfo.path || canonical(tool.sourceInfo.path) !== autoPath || !reachable) {
        throw Error("Required pi-automode classifier or authorization channel is not enabled");
      }
    }
    guards.ready=true;
  }
  async function prepare(inner:AgentSessionLike,snapshot:Snapshot) {
    guards.ready = false;
    const next=await childProfile(cwd,snapshot);
    if(JSON.stringify(next.required)!==JSON.stringify(profile.required)||next.settingsManager.isProjectTrusted()!==trusted)throw Error("Child extension configuration changed; reopen the runtime before continuing");
    if(autoPath){
      // Ask the bound classifier about its own effective switches. Do not
      // infer interactive availability from a decorative status-bar label.
      const owner=loaded.extensions.find(e=>canonical(e.resolvedPath)===autoPath||canonical(e.path)===autoPath);
      const inspect=owner?.tools.get("automode_inspect")?.definition;
      const ctx=inner.extensionRunner.createToolContext?.("pivot-readiness",undefined);
      if(!inspect||!ctx?.hasUI)throw Error("Cannot confirm pi-automode readiness");
      const report=await inspect.execute("pivot-readiness",{action:"status"},undefined,undefined,ctx);
      const status=(report.details as {status?:string})?.status??"";
      if(!/^enabled: yes$/m.test(status)||!/^interactive confirm: on\b/m.test(status))throw Error("Enable pi-automode and interactive confirmation before running this child");
    }
    check(inner);
  }
  return {services,prepare,guards};
}
export type ChildServices=Awaited<ReturnType<typeof childServices>>;
