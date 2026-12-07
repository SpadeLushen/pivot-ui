import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { SessionManager, parseSessionEntries, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { startRpcSession, getRpcSession, type AgentSessionWrapper } from "../rpc-manager";
import { listAllSessions, cacheSessionPath, invalidateSessionListCache, resolveSessionPath } from "../session-reader";
import { persistEmptySession } from "../session-persistence";
import { childIdentity, identityType, type Identity } from "./identity";
import { checkedRole, enabledConfig } from "./config";

export const key=(suffix:string)=>"pivot-subagents."+suffix;
type State="starting"|"running"|"stopping"|"completed"|"failed"|"stopped"|"truncated"|"interrupted";
interface Run {childId:string;parentSessionId:string;name:string;runId:string;state:State;stopReason?:string;messageId?:string;error?:string}
type Images=Array<{type:"image";mimeType:string;data:string}>;
interface Input {seq:number;text:string;parent:boolean;images?:Images;requestId?:string}
interface Active {run:Run;queue:Input[];seq:number;sm:SessionManager;accepted:ReturnType<typeof Promise.withResolvers<void>>;done:ReturnType<typeof Promise.withResolvers<void>>;waiters:Set<()=>void>}
const g=globalThis as typeof globalThis & {__pivotChildRounds?:Map<string,Active>};
// Only FIFO and round promises live here. There is no AgentSession outside the RPC registry.
const rounds=g.__pivotChildRounds??=new Map<string,Active>();
const activeState=(s:State)=>["starting","running","stopping"].includes(s);
export const busyChild=(id:string)=>rounds.has(id);
export const queuedChild=(id:string)=>rounds.get(id)?.queue.map(i=>i.text)??[];
const journal=(sm:SessionManager,suffix:string,row:unknown)=>sm.appendCustomEntry(key(suffix),row);
export function rows<T>(entries:readonly {type:string}[],suffix:string):T[] {
  return entries.flatMap(raw=>{const e=raw as {type:string;customType?:string;data?:T};return e.type==="custom"&&e.customType===key(suffix)?[e.data as T]:[]});
}
function capacity(parent:string,max:number) {
  if([...rounds.values()].filter(a=>a.run.parentSessionId===parent).length>=max)throw Error("capacity_exceeded");
}
function enqueue(a:Active,text:string,parent:boolean,images?:Images,requestId?:string) {
  if(a.run.state==="stopping")throw Error("child_stopping");
  const seq=++a.seq;
  journal(a.sm,"input",{runId:a.run.runId,seq,parent,requestId,...(parent?{text}:{})});
  a.queue.push({seq,text,parent,images,requestId});getRpcSession(a.run.childId)?.notifyChildQueue();
  return seq;
}
export function submitChild(sm:SessionManager,text:string,parent:boolean,images?:Images,requestId?:string,fresh=false) {
  if(typeof text!=="string"||(!text.trim()&&!images?.length))throw Error("empty_prompt");
  const id=sm.getSessionId(),old=rounds.get(id);
  if(requestId) {
    const entries=sm.getEntries();
    const previous=rows<{runId:string;seq:number;requestId?:string}>(entries,"input").findLast(i=>i.requestId===requestId);
    if(previous){
      const delivery=rows<{seq:number;status:string}>(entries,"delivery").findLast(d=>d.seq===previous.seq);
      if(delivery?.status==="cancelled"||(!delivery && old?.run.runId!==previous.runId))throw Error("Previous submission was cancelled or interrupted");
      return Promise.resolve({childId:id,runId:previous.runId,seq:previous.seq,disposition:delivery?"started" as const:"queued" as const});
    }
  }
  if(old) {
    const seq=enqueue(old,text,parent,images,requestId);
    return Promise.resolve({...old.run,seq,disposition:"queued" as const});
  }
  const identity=childIdentity(sm.getEntries()[0],id);
  if(!identity)throw Error("not_a_child");
  capacity(identity.parentSessionId,enabledConfig().maxConcurrent);
  const run:Run={childId:id,parentSessionId:identity.parentSessionId,name:identity.name,runId:randomUUID(),state:"starting"};
  const a:Active={run,sm,queue:[],seq:rows<{seq:number}>(sm.getEntries(),"input").at(-1)?.seq??0,accepted:Promise.withResolvers<void>(),done:Promise.withResolvers<void>(),waiters:new Set()};
  journal(sm,"run",{...run});
  const seq=enqueue(a,text,parent,images,requestId);
  rounds.set(id,a);
  void drive(a,fresh);
  return a.accepted.promise.then(()=>({...run,seq,disposition:"started" as const}));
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
    for(;;){
      if(run.stopReason)throw Error(run.stopReason);
      item=a.queue.shift(); if(!item)break;
      wrapper.notifyChildQueue();
      delivered=false;delete run.messageId;
      const start=sm.getEntries().length, current=item;
      const off=wrapper.inner.subscribe(e=>{
        if(e.type==="agent_start" && run.state==="stopping")void wrapper!.inner.abort();
        if(e.type==="message_end" && e.message.role==="user"&&!delivered) queueMicrotask(()=>{
          // SDK 1.7 emits message_end immediately before its synchronous append.
          if(!sm.getEntries().slice(start).some(e=>e.type==="message"&&e.message.role==="user"))return;
          try {delivery(current,"delivered");delivered=true;if(run.state!=="stopping")run.state="running";a.accepted.resolve();}
          catch(e){a.accepted.reject(e);wrapper?.abortChildInput();}
        });
      });
      try {
        await wrapper.inner.prompt(item.text,{source:"rpc",images:item.images,expandPromptTemplates:false});
      } finally {off();}
      if(run.stopReason)throw Error(run.stopReason);
      const last=sm.getEntries().slice(start).findLast(e=>e.type==="message"&&e.message.role==="assistant");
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
    rounds.delete(id);a.accepted.reject(Error(run.error??run.stopReason??"child_failed"));a.done.resolve();for(const wake of a.waiters)wake();a.waiters.clear();
    wrapper?.childSettled(run.error);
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
  return submitChild(sm,text,true,undefined,undefined,true)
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
  const receipt=submitChild(sm,text,true);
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
