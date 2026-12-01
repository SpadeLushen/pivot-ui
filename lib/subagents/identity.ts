export const identityType="pivot-subagents.identity";
export interface Identity {version:1; kind:"subagent"; name:string; parentSessionId:string; sessionId:string}
export function childIdentity(entry:unknown,id:string):Identity|undefined {
  const e=entry as {type?:string;customType?:string;data?:Identity}|undefined;
  if(e?.type!=="custom"||e.customType!==identityType)return;
  const d=e.data;
  if(d?.sessionId!==id)return; // A regular fork may have copied an ancestor's marker.
  if(d.kind!=="subagent"||d.version!==1||typeof d.name!=="string"||!d.name||typeof d.parentSessionId!=="string"||!d.parentSessionId||d.parentSessionId===id)throw Error("Invalid child identity");
  return d;
}
