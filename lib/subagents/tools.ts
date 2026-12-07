import { defineTool, type SessionManager } from "@earendil-works/pi-coding-agent";
import { Type, type Static, type TSchema } from "typebox";
import { busyChild, childStatus, listChildren, rows, sendChild, spawnChild, stopChild, waitChild } from "./runs";
import { enabledConfig } from "./config";
const id=Type.String({minLength:1}),target=Type.Object({childId:id}),round={childId:id,runId:Type.Optional(id)};
function listRoles() {
  return enabledConfig().agents.filter(role => role.enabled).map(({name, description}) => ({role: name, description}));
}
function tool<P extends TSchema>(n:string,description:string,parameters:P,act:(p:Static<P>,s?:AbortSignal)=>unknown) {
  const name="subagent_"+n;
  return defineTool({name,label:"Subagent "+n,description,parameters,
    async execute(_id,args,signal){signal?.throwIfAborted();const value=await act(args,signal);return {content:[{type:"text",text:JSON.stringify(value)}],details:value};}});
}
export function parentTools(sm:SessionManager){
  const parent=sm.getSessionId();
  return [
    tool("list_roles", "List enabled Pivot subagent roles and their descriptions.", Type.Object({}), listRoles),
    tool("spawn", "Start a persistent Pivot child with a task-specific title and full task context. Before each spawn, call subagent_list_roles to choose an enabled role.", Type.Object({
      role: Type.String({minLength: 1, description: "Exact role returned by subagent_list_roles."}),
      title: Type.String({minLength: 1, pattern: "\\S", description: "Short user-facing title for this task, not the role name or full instructions."}),
      prompt: Type.String({minLength: 1, description: "Complete instructions and relevant context for the child."}),
    }), ({role, title, prompt}) => spawnChild(sm, role, title, prompt)),
    tool("list","List this parent's children and latest runs.",Type.Object({}),async()=>(await listChildren(parent)).map(({info,...r})=>r)),
    tool("status","Inspect a child without waiting.",Type.Object(round),p=>childStatus(parent,p.childId,p.runId)),
    tool("wait","Wait for this run. Timeout or caller cancellation leaves the child running.",Type.Object({...round,timeoutMs:Type.Optional(Type.Integer({minimum:0,maximum:2147483647}))}),(p,s)=>waitChild(parent,p.childId,p.runId,p.timeoutMs,s)),
    tool("result","Read final text for this run, or not_ready.",Type.Object(round),p=>childStatus(parent,p.childId,p.runId,true)),
    tool("send","Queue verbatim instructions or start a new round in the same child.",Type.Object({
      childId:id, prompt:id,
      title:Type.Optional(Type.String({description:"New child session title. Omit or leave blank to keep the current title."})),
    }),({childId,prompt,title})=>sendChild(parent,childId,prompt,title)),
    tool("stop","Stop the child and cancel its pending inputs.",target,async p=>{await childStatus(parent,p.childId);await stopChild(p.childId,"parent_stop");return childStatus(parent,p.childId);}),
  ];
}
export function inbox(sm:SessionManager) {
  const cursor=Type.Optional(Type.Integer({minimum:0}));
  return tool("inbox","Recover verbatim parent instructions. Pass next as the next cursor.",Type.Object({afterSeq:cursor,offset:cursor,limit:Type.Optional(Type.Integer({minimum:1,maximum:50}))}),({afterSeq=0,offset=0,limit=10})=>{
    const entries=sm.getEntries(),items=rows<{seq:number;runId:string;parent:boolean;text:string}>(entries,"input").filter(x=>x.parent&&x.seq>afterSeq);
    const deliveries=new Map(rows<{seq:number;status:string}>(entries,"delivery").map(d=>[d.seq,d.status]));
    const current=rows<{runId:string}>(entries,"run").at(-1)?.runId;
    const messages=[];let budget=16000;
    for(const i of items.slice(0,limit)){
      const text=i.text.slice(offset,offset+budget);messages.push({seq:i.seq,runId:i.runId,text,delivery:deliveries.get(i.seq)??(busyChild(sm.getSessionId())&&i.runId===current?"queued":"interrupted")});
      if(offset+text.length<i.text.length)return {messages,next:{afterSeq:i.seq-1,offset:offset+text.length}};
      offset=0;budget-=text.length;if(!budget)break;
    }
    return {messages,next:messages.length<items.length?{afterSeq:messages.at(-1)?.seq}:null};
  });
}
