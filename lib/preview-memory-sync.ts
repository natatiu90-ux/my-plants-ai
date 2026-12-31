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
export async function syncV4(owner:string,plant?:string):Promise<void>{
  if(process.env.NEXT_PUBLIC_CARE_V4!=="1")return
  try{
    const local=plant?localSnapshot(owner,plant):undefined
    if(plant&&!local?.turn.proof)return
    const rows=await request(owner,plant?{action:"save",plant,analysis:local?.analysis,turn:local?.turn,choice:local?.choice}:{action:"load"})
    for(const row of rows)mergeSnapshot(owner,row.plant,row.memory)
    // Retry signed offline changes on the next authenticated bootstrap.
    if(!plant){
      const prefix="plants.preview.v4."
      const pending:string[]=[]
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i)
        if(!key?.startsWith(prefix))continue
        const [account,id]=JSON.parse(key.slice(prefix.length))
        if(account!==owner||!id)continue
        const cached=localSnapshot(owner,id)
        if(!cached?.turn.proof)continue
        const saved=rows.find(row=>row.plant===id)?.memory
        if(!saved||cached.at>saved.at||(cached.analysis===saved.analysis&&cached.choice&&!saved.choice))pending.push(id)
      }
      await Promise.all(pending.slice(0,10).map(id=>syncV4(owner,id)))
    }
  }catch{console.warn("preview_memory_sync_pending")}
}