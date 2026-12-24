import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { SessionManager, parseSessionEntries, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { startRpcSession, getRpcSession, notifyRunningChange, clearRpcSessionError, markRpcSessionError, type AgentSessionWrapper } from "../rpc-manager";
import { listAllSessions, cacheSessionPath, invalidateSessionListCache, resolveSessionPath } from "../session-reader";
import { setUnreadSession } from "../session-unread";
import { persistEmptySession } from "../session-persistence";
import { childIdentity, identityType, type Identity } from "./identity";
import { resolveChildCommand, runChildCommand } from "./commands";
import { checkedRole, enabledConfig } from "./config";

export const key=(suffix:string)=>"pivot-subagents."+suffix;
type State="starting"|"running"|"stopping"|"completed"|"failed"|"stopped"|"truncated"|"interrupted";
interface Run {childId:string;parentSessionId:string;name:string;runId:string;state:State;stopReason?:string;messageId?:string;error?:string}
type Images=Array<{type:"image";mimeType:string;data:string}>;
type Acceptance = "started" | "handled";
interface Input {seq:number;text:string;parent:boolean;images?:Images;requestId?:string;slash?:{expected?:string}}
interface Active {run:Run;queue:Input[];seq:number;sm:SessionManager;accepted:ReturnType<typeof Promise.withResolvers<Acceptance>>;done:ReturnType<typeof Promise.withResolvers<void>>;waiters:Set<()=>void>}
const g=globalThis as typeof globalThis & {__pivotChildRounds?:Map<string,Active>};
// Only FIFO and round promises live here. There is no AgentSession outside the RPC registry.
const rounds=g.__pivotChildRounds??=new Map<string,Active>();
const activeState=(s:State)=>["starting","running","stopping"].includes(s);
export const activeChildIds = () => rounds.keys();
export const busyChild=(id:string)=>rounds.has(id);
export const queuedChild=(id:string)=>rounds.get(id)?.queue.map(i=>i.text)??[];
const journal=(sm:SessionManager,suffix:string,row:unknown)=>sm.appendCustomEntry(key(suffix),row);
export function rows<T>(entries:readonly {type:string}[],suffix:string):T[] {
  return entries.flatMap(raw=>{const e=raw as {type:string;customType?:string;data?:T};return e.type==="custom"&&e.customType===key(suffix)?[e.data as T]:[]});
}
function capacity(parent:string,max:number) {
  if([...rounds.values()].filter(a=>a.run.parentSessionId===parent).length>=max)throw Error("capacity_exceeded");
}
type Submission = Omit<Input, "seq">;
function enqueue(a:Active,input:Submission) {
  const {text,parent,requestId}=input;
  if(a.run.state==="stopping")throw Error("child_stopping");
  const seq=++a.seq;
  journal(a.sm,"input",{runId:a.run.runId,seq,parent,requestId,...(parent?{text}:{})});
  a.queue.push({seq,...input});getRpcSession(a.run.childId)?.notifyChildQueue();
  return seq;
}
export function priorChildReceipt(sm: SessionManager, requestId: string) {
  const entries = sm.getEntries(), childId = sm.getSessionId();
  const previous = rows<{runId:string;seq:number;requestId?:string}>(entries, "input").findLast(i => i.requestId === requestId);
  if (!previous) return;
  const {runId, seq} = previous;
  const delivery = rows<{seq:number;status:string}>(entries, "delivery").findLast(d => d.seq === seq);
  if (delivery?.status === "cancelled" || (!delivery && rounds.get(childId)?.run.runId !== runId)) {
    throw Error("Previous submission was cancelled or interrupted");
  }
  const disposition = !delivery ? "queued" : delivery.status === "handled" ? "handled" : "started";
  return {childId, runId, seq, disposition};
}

export function submitChild(sm:SessionManager,input:Submission,fresh=false) {
  const {text,images}=input;
  if(typeof text!=="string"||(!text.trim()&&!images?.length))throw Error("empty_prompt");
  const id=sm.getSessionId(),old=rounds.get(id);
  if(old) {
    const seq=enqueue(old,input);
    return Promise.resolve({...old.run,seq,disposition:"queued" as const});
  }
  const identity=childIdentity(sm.getEntries()[0],id);
  if(!identity)throw Error("not_a_child");
  capacity(identity.parentSessionId,enabledConfig().maxConcurrent);
  const run:Run={childId:id,parentSessionId:identity.parentSessionId,name:identity.name,runId:randomUUID(),state:"starting"};
  const a:Active={run,sm,queue:[],seq:rows<{seq:number}>(sm.getEntries(),"input").at(-1)?.seq??0,accepted:Promise.withResolvers<Acceptance>(),done:Promise.withResolvers<void>(),waiters:new Set()};
  journal(sm,"run",{...run});
  const seq=enqueue(a,input);
  rounds.set(id,a);
  notifyRunningChange();
  void drive(a,fresh);
  return a.accepted.promise.then(disposition=>({...run,seq,disposition}));
}
async function drive(a:Active,fresh:boolean) {
  const {sm,run}=a,id=run.childId;
  let item:Input|undefined,delivered=false;
  let wrapper:AgentSessionWrapper|undefined;
  const delivery=(i:Input,status:string)=>journal(sm,"delivery",{seq:i.seq,runId:run.runId,status});
  try {
    wrapper=(await startRpcSession(id,sm.getSessionFile()!,sm.getCwd(),undefined,undefined,undefined,fresh?sm:undefined)).session;
    if(wrapper.inner.sessionManager!==sm)throw Error("child_writer_mismatch");
    if(run.stopReason){wrapper.abortChildInput();throw Error(run.stopReason);}
    await wrapper.prepareChildRun();
    let recheckAfterCommand = false;
    for(;;){
      if(run.stopReason)throw Error(run.stopReason);
      item=a.queue.shift(); if(!item)break;
      wrapper.notifyChildQueue();
      delivered=false;
      if (recheckAfterCommand) {
        // Commands can change extension state; don't reuse the readiness
        // decision from before the command for another input in this round.
        await wrapper.prepareChildRun();
        if (run.stopReason) throw Error(run.stopReason);
        recheckAfterCommand = false;
      }
      const start=sm.getEntries().length, current=item;
      const extension = !current.parent && current.slash
        ? resolveChildCommand(current.text, wrapper.inner, current.slash.expected) : undefined;
      if (!extension) delete run.messageId;
      let handled = false;
      const off=wrapper.inner.subscribe(e=>{
        if(e.type==="agent_start" && run.state==="stopping")void wrapper!.inner.abort();
        if(!extension && e.type==="message_end" && e.message.role==="user"&&!delivered) queueMicrotask(()=>{
          // SDK 1.7 emits message_end immediately before its synchronous append.
          if(!sm.getEntries().slice(start).some(e=>e.type==="message"&&e.message.role==="user"))return;
          try {delivery(current,"delivered");delivered=true;if(run.state!=="stopping")run.state="running";a.accepted.resolve("started");}
          catch(e){a.accepted.reject(e);wrapper?.abortChildInput();}
        });
      });
      try {
        if (extension) {
          run.state = "running";
          await runChildCommand(wrapper.inner, extension, current.text);
          if (wrapper.child?.guards.failure) throw Error(wrapper.child.guards.failure);
          handled = true;
          recheckAfterCommand = true;
        } else {
          await wrapper.inner.prompt(current.text, {source:"rpc",images:current.images,expandPromptTemplates:false,
            preflightResult: disposition => { handled = !current.parent && disposition === "handled"; },
          });
        }
      } finally {off();}
      if(run.stopReason)throw Error(run.stopReason);
      const last=sm.getEntries().slice(start).findLast(e=>e.type==="message"&&e.message.role==="assistant");
      if (handled && !delivered) {
        delivery(current, "handled");
        delivered = true;
        a.accepted.resolve("handled");
        // A dialog-only command neither needs a reply nor replaces the last
        // assistant result from an earlier FIFO item in this round.
        if (!last) { item = undefined; continue; }
      }
      if(!delivered||last?.type!=="message"||last.message.role!=="assistant")throw Error("No finalized reply for this input");
      run.messageId=last.id;
      if(last.message.stopReason==="length"){run.state="truncated";run.stopReason="length";break;}
      if(last.message.stopReason!=="stop")throw Error(last.message.errorMessage||last.message.stopReason);
      item=undefined;
    }
    if(!run.stopReason){run.state="completed";run.stopReason="natural";}
  } catch(e){
    if(run.stopReason==="user_stop"||run.stopReason==="parent_stop"){run.state="stopped";delete run.messageId;}
    else if(run.stopReason==="shutdown")run.state="interrupted";
    else {run.state="failed";run.error=String(e);run.stopReason="error";}
  } finally {
    try {
      if(item&&!delivered)delivery(item,"cancelled");
      for(const i of a.queue.splice(0))delivery(i,"cancelled");
      journal(sm,"run",{...run});
    } catch(e){run.state="failed";run.error=String(e);}
    // A round can fail before a wrapper exists, or finish without an agent_end
    // (a handled command). Publish its final outcome before dropping the running badge.
    const failed = run.state === "failed";
    try { setUnreadSession(id, failed ? "error" : null); }
    catch (error) { console.error("[pivot-ui] failed to save child unread state:", error); }
    if (failed) markRpcSessionError(id);
    else clearRpcSessionError(id);
    rounds.delete(id);a.accepted.reject(Error(run.error??run.stopReason??"child_failed"));a.done.resolve();for(const wake of a.waiters)wake();a.waiters.clear();
    if (wrapper) wrapper.childSettled(run.error);
    else notifyRunningChange();
    invalidateSessionListCache();
  }
}
export function spawnChild(parent:SessionManager,name:string,title:string,text:string) {
  const initialTitle = typeof title === "string" ? title.trim() : "";
  if (!initialTitle) throw Error("A nonempty child session title is required");
  const c=enabledConfig(),role=c.agents.find(r=>r.name===name),file=parent.getSessionFile();
  if(role && !role.enabled) throw Error("Subagent role is disabled: " + name);
  if(!role||!file||!text.trim()||childIdentity(parent.getEntries()[0],parent.getSessionId()))throw Error("Unknown role, invalid task or parent");
  capacity(parent.getSessionId(),c.maxConcurrent);
  const sm=SessionManager.create(parent.getCwd(),parent.getSessionDir(),{parentSession:file});
  const d:Identity={version:1,kind:"subagent",name,parentSessionId:parent.getSessionId(),sessionId:sm.getSessionId()};
  sm.appendCustomEntry(identityType,d);journal(sm,"role",{role:checkedRole(role),childExtensions:c.childExtensions});
  sm.appendSessionInfo(initialTitle);
  persistEmptySession(sm);
  cacheSessionPath(d.sessionId,sm.getSessionFile()!);invalidateSessionListCache(true);
  return submitChild(sm,{text,parent:true},true)
    .then(receipt => ({...receipt, title: sm.getSessionName()}));
}
async function childEntries(parent:string,id:string) {
  const live=getRpcSession(id)?.inner.sessionManager ?? rounds.get(id)?.sm;
  const path=live?.getSessionFile()??await resolveSessionPath(id);
  if(!path)throw Error("unknown_child");
  const entries=live?.getEntries()??parseSessionEntries(readFileSync(path,"utf8")).filter((e):e is SessionEntry=>e.type!=="session");
  const d=childIdentity(entries[0],id);
  if(!d || d.parentSessionId!==parent)throw Error("unknown_child");
  return {entries,path,d,cwd:live?.getCwd()};
}
export async function sendChild(parent:string,id:string,text:string,title?:string) {
  const {path,cwd}=await childEntries(parent,id);
  const a=rounds.get(id);
  const sm=a?.sm??(await startRpcSession(id,path,cwd??SessionManager.open(path).getCwd())).session.inner.sessionManager;
  const receipt=submitChild(sm,{text,parent:true});
  const newTitle=title?.trim();
  // Apply titles in submission order, without waiting for a starting run's receipt.
  if(newTitle && newTitle!==sm.getSessionName()) {
    sm.appendSessionInfo(newTitle);
    invalidateSessionListCache(true);
  }
  return receipt;
}
export async function childStatus(parent:string,id:string,runId?:string,result=false) {
  const active=rounds.get(id);
  if(active && active.run.parentSessionId!==parent)throw Error("unknown_child");
  const {entries}=active?{entries:active.sm.getEntries()}:await childEntries(parent,id);
  const live=active&&(!runId||active.run.runId===runId)?active:undefined;
  const r=live?.run??rows<Run>(entries,"run").findLast(r=>r.childId===id&&(!runId||r.runId===runId));
  if(!r)throw Error("unknown_run");
  const run=!live&&activeState(r.state)?{...r,state:"interrupted" as const,stopReason:"restart"}:{...r};
  const reply=result&&run.messageId?entries.find(e=>e.id===run.messageId):undefined;
  const latestInfo = entries.findLast(entry => entry.type === "session_info");
  return {...run,title:latestInfo?.type === "session_info" ? latestInfo.name : undefined,
    pending:live?.queue.length??0,waitingForApproval:!!live&&!!getRpcSession(id)?.hasPendingInteraction(),
    ...(result?(activeState(run.state)?{result:"not_ready"}:{text:reply?.type==="message"&&reply.message.role==="assistant"?reply.message.content.flatMap(x=>x.type==="text"?[x.text]:[]).join("\n"):""}):{})};
}
export async function listChildren(parent:string) {
  const members=(await listAllSessions()).filter(s=>s.subagent?.parentSessionId===parent);
  return Promise.all(members.map(async info => {
    const status = await childStatus(parent, info.id);
    // The session index is cached; use the same current title as the parent tools.
    return {info: {...info, name: status.title}, ...status};
  }));
}
export async function stopChild(id:string,reason:"user_stop"|"parent_stop"|"shutdown") {
  const a=rounds.get(id);if(!a)return;
  if(a.run.state!=="stopping"){a.run.state="stopping";a.run.stopReason=reason;getRpcSession(id)?.abortChildInput();}
  await a.done.promise;
}
export async function waitChild(parent:string,id:string,runId:string|undefined,timeout:number|undefined,signal?:AbortSignal){
  const before=await childStatus(parent,id,runId),a=rounds.get(id);
  if(!a||a.run.runId!==before.runId)return childStatus(parent,id,before.runId);
  signal?.throwIfAborted();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const gate=Promise.withResolvers<boolean>(),wake=()=>gate.resolve(false),abort=()=>gate.reject(Error("wait_cancelled"));
  a.waiters.add(wake);
  signal?.addEventListener("abort",abort,{once:true});
  if(timeout!==undefined)timer=setTimeout(()=>gate.resolve(true),Math.min(timeout,2147483647));
  try {const timedOut=await gate.promise;return {...await childStatus(parent,id,before.runId),timedOut};}
  finally {a.waiters.delete(wake);clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}
