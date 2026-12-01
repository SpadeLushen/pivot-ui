import { listChildren } from "@/lib/subagents/runs";
export const dynamic="force-dynamic";
export async function GET(req:Request) {
 const parent=new URL(req.url).searchParams.get("parentId");
 if(!parent)return Response.json({error:"parentId required"},{status:400});
 try{return Response.json({children:await listChildren(parent)});}catch(e){return Response.json({error:String(e)},{status:500});}
}
