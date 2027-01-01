import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from "node:crypto"
import {createSupabaseAdminClient} from "@/lib/supabase/server"
import {validateEvent} from "./contract"
import type {analysisUsage} from "../ai-request-policy"

export const enabled=()=>process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_COMMIT_REF==="preview/analytics-p0"
type Consent={actorId:string;since:string}
type Usage=ReturnType<typeof analysisUsage>
export type Attempt={owner?:string;mode?:string;hit?:boolean;pending?:boolean;call?:{id:string;model:string;usage:Usage}}
type Event=NonNullable<ReturnType<typeof validateEvent>>
const bucket="my-plants-preview-ai-v1"
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export async function ledger(owner:string){
  if(!enabled()||!owner)throw Error("Disabled")
  const db=createSupabaseAdminClient()
  const info=await db.storage.getBucket(bucket)
  if(info.error||info.data?.public!==false)throw Error("Private storage required")
  const store=db.storage.from(bucket)
  const key=createHmac("sha256",process.env.SUPABASE_SERVICE_ROLE_KEY!).update("analytics-v1:"+owner).digest()
  const digest=(s:string)=>createHmac("sha256",key).update(s).digest("hex")
  const dir="analytics-v1/"+digest("owner")
  async function list(folder:string){
    const paths:string[]=[]
    for(let offset=0;;offset+=100){
      const res=await store.list(folder,{limit:100,offset,sortBy:{column:"name",order:"asc"}})
      if(res.error)throw Error("List failed")
      for(const row of res.data)paths.push(folder+"/"+row.name)
      if(res.data.length<100)return paths
    }
  }
  async function read<T>(path:string){
    const r=await store.download(path)
    if(r.error)throw Error("Read failed")
    const b=Buffer.from(await r.data.arrayBuffer())
    const cipher=createDecipheriv("aes-256-gcm",key,b.subarray(0,12))
    cipher.setAAD(Buffer.from(path))
    cipher.setAuthTag(b.subarray(12,28))
    return JSON.parse(Buffer.concat([cipher.update(b.subarray(28)),cipher.final()]).toString()) as T
  }
  async function save(path:string,data:unknown){
    const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv)
    cipher.setAAD(Buffer.from(path))
    const body=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()])
    const r=await store.upload(path,Buffer.concat([iv,cipher.getAuthTag(),body]),{upsert:false,contentType:"application/octet-stream"})
    if(r.error&&!(await list(path.slice(0,path.lastIndexOf("/")))).includes(path))throw Error("Upload failed")
  }
  const flag=dir+"/consent"
  const consent=async()=> (await list(dir)).includes(flag)?read<Consent>(flag):null
  const folder=(who:Consent)=>dir+"/"+digest(who.actorId)
  async function enable(){
    if(!await consent())await save(flag,{actorId:randomUUID(),since:new Date().toISOString()})
    return consent()
  }
  async function remove(paths:string[]){
    for(let i=0;i<paths.length;i+=100)if((await store.remove(paths.slice(i,i+100))).error)throw Error("Removal failed")
  }
  async function revoke(){
    await remove([flag])
    for(const f of await list(dir))if(/^[a-f0-9]{64}$/.test(f.split("/").pop()!))await remove(await list(f))
  }
  async function append(who:Consent,event:Event,identity:string){
    if(who.actorId!==event.actorId||event.environment!=="preview")throw Error("Scope mismatch")
    const path=folder(who)+"/"+digest(event.name+":"+identity)
    await save(path,event)
    if((await consent())?.actorId!==who.actorId)await remove([path])
  }
  async function report(who:Consent){
    const paths=await list(folder(who))
    const rows:Event[]=[]
    for(let i=0;i<paths.length;i+=6)rows.push(...await Promise.all(paths.slice(i,i+6).map(p=>read<Event>(p))))
    if((await consent())?.actorId!==who.actorId)throw Error("Consent changed")
    const modes=Array.from(new Set(rows.map(e=>String(e.props.mode))))
    return {...summarize(rows),byMode:Object.fromEntries(modes.map(mode=>[mode,summarize(rows.filter(e=>e.props.mode===mode))]))}
  }
  return {consent,enable,revoke,append,report}
}

export function summarize(rows:Event[]){
  let pending=0,requests=0,success=0,hits=0,calls=0,unknown=0,units=0,input=0,output=0,cachedInput=0
  const times:number[]=[]
  for(const e of rows){
    const p=e.props
    if(e.name==="analysis_finished"){
      requests++
      if(p.outcome==="ok")success++
      if(p.outcome==="pending")pending++
      if(p.cacheHit)hits++
      times.push(Number(p.durationMs))
    }else if(e.name==="ai_usage"){
      calls++
      input+=Number(p.inputTokens)
      output+=Number(p.outputTokens)
      cachedInput+=Number(p.cachedInputTokens)
      if(p.estimatedCostUsd===null)unknown++
      else units+=Math.round(Number(p.estimatedCostUsd)*1e8)
    }
  }
  times.sort((a,b)=>a-b)
  return {requests,success,pending,unsuccessful:requests-success-pending,cacheHits:hits,providerResponses:calls,unknownCost:unknown,
    knownCostUsd:unknown&&unknown===calls?null:units/1e8,knownInputTokens:input,knownOutputTokens:output,
    knownCachedInputTokens:cachedInput,p95Ms:times[Math.ceil(times.length*.95)-1]??null}
}

export async function record(a:Attempt,status:number,start:number,flow?:string|null){
  if(!enabled()||!a.owner||!a.mode)return
  const at=new Date().toISOString(),durationMs=Math.max(0,Date.now()-start)
  const store=await ledger(a.owner),who=await store.consent()
  if(!who||Date.parse(who.since)>start)return
  const flowId=flow&&uuid.test(flow)?flow:randomUUID()
  const emit=async(name:string,props:Record<string,unknown>,identity?:string)=>{
    const event=validateEvent({name,eventId:randomUUID(),at,platform:"web",flowId,props},
      {origin:"server",environment:"preview",actorId:who.actorId,consent:true,qa:false})
    if(!event)throw Error("Invalid event")
    await store.append(who,event,identity||event.eventId)
  }
  const mode=a.mode
  const outcome=a.pending?"pending":status===200?"ok":status===504?"timeout":status===429?"rate_limit":status===400||status===422?"invalid":"error"
  const jobs=[emit("analysis_finished",{mode,durationMs,outcome,cacheHit:!!a.hit})]
  if(a.call&&!a.hit){
    const {id,model,usage}=a.call
    const {inputTokens,outputTokens,cachedInputTokens,estimatedCostUsd}=usage
    jobs.push(emit("ai_usage",{mode,model:/^gpt-6\.1-terra(?:$|-)/.test(model)?"gpt-6.1-terra":"other",
      inputTokens,outputTokens,cachedInputTokens:inputTokens===null?null:cachedInputTokens,estimatedCostUsd},id))
  }
  await Promise.all(jobs)
}

export async function observe(request:Request,work:(attempt:Attempt)=>Promise<Response>){
  const a:Attempt={},start=Date.now()
  let status=500
  try{
    const response=await work(a)
    status=response.status
    return response
  }finally{
    if(enabled()&&a.owner&&a.mode){
      let timer:ReturnType<typeof setTimeout>|undefined
      try{
        await Promise.race([record(a,status,start,request.headers.get("x-analytics-flow")).catch(()=>console.warn("analytics_write_failed")),
          new Promise<void>(resolve=>{timer=setTimeout(resolve,900)})])
      }finally{clearTimeout(timer)}
    }
  }
}
