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
    const result=await read<State>(path)
    if(result.plant.id!==base.plant.id)throw Error("Invalid snapshot")
    const photos=base.photos[0]?.mobile?result.photos:[...base.photos.slice(0,1),...result.photos,...base.photos.slice(1)]
    return {...result,photos,home:base.home,room:base.room,zone:base.zone}
  }
  async function read<T>(path:string):Promise<T>{
    const file=await store.download(path)
    if(file.error)throw Error("Read failed")
    const b=Buffer.from(await file.data.arrayBuffer())
    const cipher=createDecipheriv("aes-256-gcm",key,b.subarray(0,12))
    cipher.setAAD(Buffer.from(path))
    cipher.setAuthTag(b.subarray(12,28))
    return JSON.parse(Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString())
  }
  async function names(group:string,id?:string){
    const all:string[]=[]
    for(let offset=0;;offset+=100){
      const r=await store.list(folder(group),{search:id,limit:100,offset,sortBy:{column:"name",order:"asc"}})
      if(r.error)throw Error("List failed")
      for(const row of r.data)if(!id||row.name===id)all.push(row.name)
      if(r.data.length<100)return all
    }
  }
  async function get<T>(group:string,id:string){
    return (await names(group,id)).length?read<T>(folder(group)+"/"+id):null
  }
  async function put(group:string,id:string,value:unknown,replace=false){
    const path=folder(group)+"/"+id
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(path))
    const bytes=Buffer.concat([cipher.update(JSON.stringify(value)),cipher.final()])
    const r=await store.upload(path,Buffer.concat([iv,cipher.getAuthTag(),bytes]),{contentType:"application/octet-stream",upsert:replace})
    if(r.error){
      if(!replace&&(await names(group,id)).length)throw new Conflict("reload")
      throw Error("Commit failed")
    }
  }
  async function savePhoto(blob:Blob,id:string){
    const path=folder("images")+"/"+id+".jpg"
    const r=await store.upload(path,blob,{contentType:"image/jpeg",upsert:false})
    if(r.error)throw Error("Upload failed")
    return path
  }
  function image(path:string){
    if(!path.startsWith(folder("images")+"/"))throw Error("Invalid image")
    return {sign:()=>store.createSignedUrl(path,900),download:()=>store.download(path)}
  }
  // Only accept generated relative names from encrypted records for this owner.
  async function discardPhotos(paths:string[]){
    if(!paths.length)return
    const prefix=folder("images")+"/"
    if(!paths.every(p=>p.startsWith(prefix)&&/^[a-f0-9-]{36}\.jpg$/.test(p.slice(prefix.length))))throw Error("Invalid photo")
    if((await store.remove(paths)).error)throw Error("Cleanup failed")
  }
  async function commit(s:State){
    const snapshot:State={
      ...s,plant:{...s.plant,notes:undefined},photos:s.photos.filter(x=>x.mobile),room:undefined,home:undefined,
      analyses:s.analyses.slice(0,8),events:s.events.slice(0,Math.max(20,s.revision)),
      milestones:s.milestones.map(m=>({...m,note:undefined,customTitle:undefined,customDescription:undefined})),
      memory:s.memory&&Date.now()-s.memory.at<46*86400000?s.memory:undefined
    }
    const version=String(s.revision).padStart(12,"0")
    await put(s.plant.id,version,snapshot)
    // Never roll back a successful command on a maintenance error.
    if(s.revision>12&&s.revision%4===0){
      try{
        const dir=folder(s.plant.id)
        const r=await store.list(dir,{limit:100,sortBy:{column:"name",order:"asc"}})
        const old=(r.data??[]).filter(f=>/^\d{12}$/.test(f.name)&&Number(f.name)<=s.revision-12)
        if(old.length)await store.remove(old.map(f=>dir+"/"+f.name))
      }catch{ /* retry on a later revision */ }
    }
  }
  return {load,commit,names,get,put,savePhoto,image,discardPhotos}
}
export type Journal=Awaited<ReturnType<typeof journal>>
