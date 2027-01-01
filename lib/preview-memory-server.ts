import {createHmac,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from "node:crypto"
import type {Memory,Turn} from "./preview-memory"
import type {createSupabaseAdminClient} from "./supabase/server"
type DB=ReturnType<typeof createSupabaseAdminClient>
type RecordV4={plant:string;memory:Memory}
const production=()=>process.env.VERCEL_ENV==="production"
const day=86400000
export function memoryEnabled(){
  if(production())return true
  return process.env.VERCEL_ENV==="preview" && ["preview/deepseek-comparison","preview/shared-detail-advice"].includes(process.env.VERCEL_GIT_COMMIT_REF ?? "")
}
function derive(owner:string,use:string){
  if(!memoryEnabled()||!owner)throw Error("memory disabled")
  return createHmac("sha256",process.env.SUPABASE_SERVICE_ROLE_KEY!).update(JSON.stringify([production()?"production-memory-v4":process.env.VERCEL_GIT_COMMIT_REF==="preview/shared-detail-advice"?"advice-preview-v4":"memory-v4",owner,use])).digest()
}
function canonical(value:unknown):string{
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]"
  if(value&&typeof value==="object")return "{"+Object.entries(value).filter(([,v])=>v!==undefined)
    .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+":"+canonical(v)).join(",")+"}"
  return JSON.stringify(value)
}
export function signTurn(owner:string,t?:Turn){
  if(!t)return
  const {proof,...data}=t
  return {...data,proof:createHmac("sha256",derive(owner,"turn")).update(canonical(data)).digest("hex")}
}
export function authentic(owner:string,t?:Turn){
  if(!t||typeof t.proof!=="string"||!/^[a-f0-9]{64}$/.test(t.proof))return false
  return timingSafeEqual(Buffer.from(t.proof),Buffer.from(signTurn(owner,t)!.proof))
}
async function vault(db:DB,owner:string){
  const folder="memory-v4/"+derive(owner,"folder").toString("hex")
  const key=derive(owner,"data")
  const bucket=production()?"my-plants-production-ai-v1":"my-plants-preview-ai-v1"
  const info=await db.storage.getBucket(bucket)
  if(info.error||info.data?.public!==false)throw Error("private storage unavailable")
  const store=db.storage.from(bucket)
  async function get(name:string):Promise<RecordV4>{
    const path=folder+"/"+name
    const r=await store.download(path)
    if(!r.data||r.error)throw Error("memory read")
    const b=Buffer.from(await r.data.arrayBuffer())
    const cipher=createDecipheriv("aes-256-gcm",key,b.subarray(0,12))
    cipher.setAAD(Buffer.from(path))
    cipher.setAuthTag(b.subarray(12,28))
    return JSON.parse(Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString())
  }
  async function put(record:RecordV4){
    const {plant,memory:m}=record
    const name=derive(owner,plant).toString("hex")+"."+m.at+"."+derive(owner,m.analysis).toString("hex")+"."+(m.choice?"1":"0")
    const path=folder+"/"+name,iv=randomBytes(12)
    const cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(path))
    const b=Buffer.concat([cipher.update(JSON.stringify(record)),cipher.final()])
    const r=await store.upload(path,Buffer.concat([iv,cipher.getAuthTag(),b]),{upsert:false,contentType:"application/octet-stream"})
    if(r.error){
      const existing=await get(name)
      if(existing.memory.choice!==m.choice)throw Error("answer already recorded")
      return existing
    }
    return record
  }
  async function list(plant?:string){
    const names:string[]=[]
    for(let offset=0;;offset+=100){
      const r=await store.list(folder,{offset,limit:100,...(plant?{search:derive(owner,plant).toString("hex")}:{ }),sortBy:{column:"name",order:"desc"}})
      if(r.error||!r.data)throw Error("memory listing")
      names.push(...r.data.map(x=>x.name).filter(n=>/^[a-f0-9]{64}\.\d{13}\.[a-f0-9]{64}\.[01]$/.test(n)))
      if(r.data.length<100)break
    }
    const latest=new Map<string,string>(),expired:string[]=[]
    for(const n of names){
      const [id,time]=n.split(".")
      if(Date.now()-Number(time)>=46*day)expired.push(folder+"/"+n)
      else if(!latest.has(id))latest.set(id,n)
    }
    if(expired.length)await store.remove(expired.slice(0,100))
    return Promise.all(Array.from(latest.values()).map(get))
  }
  return {list,put}
}
export async function snapshots(db:DB,owner:string){
  const rows=await (await vault(db,owner)).list()
  const now=Date.now()
  for(const {memory:m} of rows)m.facts=m.facts.filter(x=>now-x.at<14*day)
  return rows
}
export async function saveSnapshot(db:DB,owner:string,source:{plant_id:string;id:string;created_at:string},turn:Turn,choice?:string){
  const at=Date.parse(source.created_at),now=Date.now()
  if(!authentic(owner,turn)||!Number.isFinite(at)||at>now+60000||now-at>=46*day)throw Error("invalid record")
  const store=await vault(db,owner)
  const prior=(await store.list(source.plant_id)).find(r=>r.plant===source.plant_id)?.memory
  if(prior&&prior.at>at)throw Error("stale")
  if(prior?.analysis===source.id){
    if(prior.turn.proof!==turn.proof)throw Error("different turn")
    if(prior.choice||!choice)return {plant:source.plant_id,memory:prior}
  }
  const facts=(prior?.facts??[]).filter(f=>now-f.at<14*day)
  const item=turn.items.find(x=>x.code===choice)
  if(choice!==undefined&&(!turn.q||(!item&&!["other","skip","unsure"].includes(choice))||now-at>=14*day))throw Error("invalid choice")
  if(item&&turn.q)facts.push({question:turn.q,answer:item.label,at:now,follow:item.follow})
  return store.put({plant:source.plant_id,memory:{analysis:source.id,at,turn,choice,answeredAt:choice?now:undefined,facts:facts.slice(-4)}})
}