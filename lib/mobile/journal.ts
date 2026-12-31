import {createCipheriv,createDecipheriv,createHmac,randomBytes} from "node:crypto"
import {Conflict,type State} from "./care"
import type {createSupabaseAdminClient} from "../supabase/server"
export function preview(){
  return process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_COMMIT_REF==="preview/mobile-care-p0"
}
// Only this isolated preview namespace is writable. Never update plant tables.
export async function journal(db:ReturnType<typeof createSupabaseAdminClient>,owner:string){
  if(!preview()||!owner)throw Error("Unavailable")
  const bucket="my-plants-preview-ai-v1"
  const info=await db.storage.getBucket(bucket)
  if(info.error||info.data?.public!==false)throw Error("Private bucket required")
  const store=db.storage.from(bucket)
  const key=createHmac("sha256",process.env.SUPABASE_SERVICE_ROLE_KEY!).update("mobile-p0:"+owner).digest()
  const folder=(id:string)=>"mobile-p0/"+createHmac("sha256",key).update(id).digest("hex")
  async function load(base:State){
    const dir=folder(base.plant.id)
    const r=await store.list(dir,{limit:1,sortBy:{column:"name",order:"desc"}})
    if(r.error)throw Error("Read failed")
    if(!r.data.length)return base
    const path=dir+"/"+r.data[0].name
    const file=await store.download(path)
    if(file.error)throw Error("Read failed")
    const b=Buffer.from(await file.data.arrayBuffer())
    const cipher=createDecipheriv("aes-256-gcm",key,b.subarray(0,12))
    cipher.setAAD(Buffer.from(path))
    cipher.setAuthTag(b.subarray(12,28))
    const result:State=JSON.parse(Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString())
    if(result.plant.id!==base.plant.id)throw Error("Invalid snapshot")
    return {...result,photos:base.photos,home:base.home,room:base.room,zone:base.zone}
  }
  async function commit(s:State){
    const path=folder(s.plant.id)+"/"+String(s.revision).padStart(12,"0")
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(path))
    // Keep only the care timeline. Never duplicate private notes, image paths,
    // house/room records or the account's full raw analysis archive in every version.
    const snapshot:State={
      ...s,plant:{...s.plant,notes:undefined},photos:[],room:undefined,home:undefined,
      analyses:s.analyses.slice(0,8),events:s.events.slice(0,20),
      milestones:s.milestones.map(m=>({...m,note:undefined,customTitle:undefined,customDescription:undefined})),
      memory:s.memory&&Date.now()-s.memory.at<46*86400000?s.memory:undefined
    }
    const bytes=Buffer.concat([cipher.update(JSON.stringify(snapshot)),cipher.final()])
    const r=await store.upload(path,Buffer.concat([iv,cipher.getAuthTag(),bytes]),{contentType:"application/octet-stream",upsert:false})
    if(r.error){
      if((await load({...s,revision:0})).revision>=s.revision)throw new Conflict("reload")
      throw Error("Commit failed")
    }
  }
  return {load,commit}
}
