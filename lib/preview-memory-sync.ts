import {supabase} from "./supabase/client"
import {localSnapshot,mergeSnapshot,type Memory} from "./preview-memory"

async function request(owner:string,body:object){
  const session=(await supabase?.auth.getSession())?.data.session
  if(!session||session.user.id!==owner)throw Error("identity unavailable")
  const response=await fetch("/api/preview-memory",{method:"POST",cache:"no-store",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+session.access_token},
    body:JSON.stringify(body),signal:AbortSignal.timeout(10000)})
  if(!response.ok)throw Error("memory unavailable")
  return await response.json() as {plant:string;memory:Memory}[]
}
export async function syncV4(owner:string,plant?:string){
  if(process.env.NEXT_PUBLIC_CARE_V4!=="1")return
  try{
    const local=plant?localSnapshot(owner,plant):undefined
    if(plant&&!local?.turn.proof)return
    const rows=await request(owner,plant?{action:"save",plant,analysis:local?.analysis,turn:local?.turn,choice:local?.choice}:{action:"load"})
    for(const row of rows)mergeSnapshot(owner,row.plant,row.memory)
  }catch{console.warn("preview_memory_sync_pending")}
}