import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { retireChildProfiles } from "@/lib/rpc-manager";
import { checkedRole, readConfig, saveConfig } from "@/lib/subagents/config";
import { childResourceInventory } from "@/lib/subagents/extensions";
import { getAllowedFileRoots, isFilePathAllowed } from "@/lib/file-access";
export const dynamic="force-dynamic";
async function inventory(cwd:string|null) {
  if(cwd && !isFilePathAllowed(cwd,await getAllowedFileRoots()))throw Error("Unknown workspace");
  const { extensions } = await childResourceInventory(cwd || getAgentDir());
  return extensions.map(({id,label})=>({id,label}));
}
export async function GET(req:Request) {
  try {
    const q=new URL(req.url).searchParams;
    return Response.json({...readConfig(),extensions:q.has("cwd")?await inventory(q.get("cwd")):[]});
  } catch(e){return Response.json({error:String(e)},{status:400});}
}
export async function PUT(req:Request) {
  try {
    const {cwd,revision,config}=await req.json();
    const extensions=await inventory(cwd||null);
    const before=readConfig().config;
    const saved=saveConfig(config,revision,extensions.map(e=>e.id));
    if(JSON.stringify(before.childExtensions)!==JSON.stringify(saved.config.childExtensions)||before.enabled!==saved.config.enabled||JSON.stringify(before.agents.map(checkedRole))!==JSON.stringify(saved.config.agents.map(checkedRole)))retireChildProfiles();
    return Response.json({...saved,extensions});
  } catch(e){return Response.json({error:String(e)},{status:String(e).includes("Settings changed")?409:400});}
}
