import {forward,funnel,environment,analyticsEnabled} from "./product"
import {waitUntil} from "@vercel/functions"
import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from "node:crypto"
import {createSupabaseAdminClient} from "@/lib/supabase/server"
import {validateEvent} from "./contract"
import type {analysisUsage} from "../ai-request-policy"

export const enabled=analyticsEnabled
type Consent={actorId:string;since:string;product?:boolean;destination?:string}
type Usage=ReturnType<typeof analysisUsage>
export type Attempt={owner?:string;mode?:string;hit?:boolean;pending?:boolean;providerStarted?:boolean;call?:{id:string;model:string;usage:Usage}}
type Event=NonNullable<ReturnType<typeof validateEvent>>
type Receipt={format:2;finished:Event;usage?:Event;usageKey?:string;unconfirmed:boolean}
type Recorded=Event&{unconfirmed?:boolean;legacy?:boolean}

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export async function ledger(owner:string){
  if(!enabled()||!owner)throw Error("Disabled")
  const bucket=environment()==="production"?"my-plants-production-ai-v1":"my-plants-preview-ai-v1"
  const db=createSupabaseAdminClient()
  const info=await db.storage.getBucket(bucket)
  if(info.error||info.data?.public!==false)throw Error("Private storage required")
  const store=db.storage.from(bucket)
  const key=createHmac("sha256",process.env.SUPABASE_SERVICE_ROLE_KEY!).update((environment()==="production"?"production-analytics-v1:":"analytics-v1:")+owner).digest()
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
  async function enable(product=false,destination?:string){
    if(!await consent())await save(flag,{actorId:randomUUID(),since:new Date().toISOString(),product,destination})
    return consent()
  }
  async function remove(paths:string[]){
    for(let i=0;i<paths.length;i+=100)if((await store.remove(paths.slice(i,i+100))).error)throw Error("Removal failed")
  }
  async function revoke(){
    await remove([flag])
    for(const f of await list(dir))if(/^[a-f0-9]{64}$/.test(f.split("/").pop()!))await remove(await list(f))
  }
  async function append(who:Consent,finished:Event,usage:Event|undefined,providerId:string|undefined,unconfirmed:boolean){
    for(const event of [finished,usage]){
      if(event&&(who.actorId!==event.actorId||event.environment!==environment()))throw Error("Scope mismatch")
    }
    const path=folder(who)+"/"+digest(finished.name+":"+finished.eventId)
    // Match old single-event filenames without persisting the provider identifier.
    const usageKey=usage?digest("ai_usage:"+(providerId||usage.eventId)):undefined
    const receipt:Receipt={format:2,finished,usage,usageKey,unconfirmed}
    try{
      await save(path,receipt)
    }catch{
      // Retry the same immutable object, even if only the acknowledgement was lost.
      await new Promise(resolve=>setTimeout(resolve,150))
      if((await consent())?.actorId!==who.actorId)return
      await save(path,receipt)
    }
    if((await consent())?.actorId!==who.actorId){await remove([path]);return}
    if(who.product&&who.destination)await forward(finished,who.destination).catch(()=>console.warn("analytics_export_failed"))
  }
  async function report(who:Consent){
    const paths=await list(folder(who))
    const rows:Recorded[]=[]
    const costs=new Map<string,Event>()
    for(let i=0;i<paths.length;i+=6){
      const batch=await Promise.all(paths.slice(i,i+6).map(async path=>({path,value:await read<Event|Receipt>(path)})))
      for(const {path,value} of batch){
        if("format" in value){
          rows.push({...value.finished,unconfirmed:value.unconfirmed})
          if(value.usage&&value.usageKey)costs.set(value.usageKey,value.usage)
        }else if(value.name==="ai_usage"){
          costs.set(path.split("/").pop()!,{...value})
        }else rows.push({...value,legacy:true})
      }
    }
    for(const cost of Array.from(costs.values()))rows.push(cost)
    if((await consent())?.actorId!==who.actorId)throw Error("Consent changed")
    const modes=Array.from(new Set(rows.filter(e=>e.name==="analysis_finished"||e.name==="ai_usage").map(e=>String(e.props.mode))))
    return {...summarize(rows),product:funnel(rows),byMode:Object.fromEntries(modes.map(mode=>[mode,summarize(rows.filter(e=>e.props.mode===mode))]))}
  }
  return {consent,enable,revoke,append,report}
}

export function summarize(rows:Recorded[]){
  let unconfirmedCalls=0,legacyUnverified=0
  const outcomes:Record<string,number>={ok:0,invalid:0,timeout:0,rate_limit:0,error:0,cancelled:0,pending:0}
  let pending=0,requests=0,success=0,hits=0,calls=0,unknown=0,units=0,input=0,output=0,cachedInput=0
  const times:number[]=[]
  for(const e of rows){
    const p=e.props
    if(e.name==="analysis_finished"){
      requests++
      const outcome=String(p.outcome)
      if(Object.prototype.hasOwnProperty.call(outcomes,outcome))outcomes[outcome]++
      if(e.unconfirmed)unconfirmedCalls++
      if(e.legacy&&!p.cacheHit&&p.outcome!=="pending")legacyUnverified++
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
  const estimatedTotalUsd=unknown||unconfirmedCalls||legacyUnverified?null:units/1e8
  return {requests,success,pending,outcomes,unconfirmedCalls,legacyUnverified,estimatedTotalUsd,unsuccessful:requests-success-pending,cacheHits:hits,providerResponses:calls,unknownCost:unknown,
    knownCostUsd:unknown&&unknown===calls?null:units/1e8,knownInputTokens:input,knownOutputTokens:output,
    knownCachedInputTokens:cachedInput,p95Ms:times[Math.ceil(times.length*.95)-1]??null}
}

export async function record(a:Attempt,status:number,start:number,flow?:string|null){
  if(!enabled()||!a.owner||!a.mode)return
  const at=new Date().toISOString(),durationMs=Math.max(0,Date.now()-start)
  const store=await ledger(a.owner),who=await store.consent()
  if(!who||Date.parse(who.since)>start)return
  const flowId=flow&&uuid.test(flow)?flow:randomUUID()
  const build=(name:string,props:Record<string,unknown>)=>{
    const event=validateEvent({name,eventId:randomUUID(),at,platform:"web",flowId,props},
      {origin:"server",environment:environment(),actorId:who.actorId,consent:true,qa:false})
    if(!event)throw Error("Invalid event")
    return event
  }
  const mode=a.mode
  const outcome=a.pending?"pending":status===200?"ok":status===504?"timeout":status===429?"rate_limit":status===400||status===422?"invalid":"error"
  const finished=build("analysis_finished",{mode,durationMs,outcome,cacheHit:!!a.hit})
  let cost:Event|undefined
  if(a.call&&!a.hit){
    const {model,usage}=a.call
    const {inputTokens,outputTokens,cachedInputTokens,estimatedCostUsd}=usage
    cost=build("ai_usage",{mode,model:/^gpt-6\.1-terra(?:$|-)/.test(model)?"gpt-6.1-terra":"other",
      inputTokens,outputTokens,cachedInputTokens:inputTokens===null?null:cachedInputTokens,estimatedCostUsd})
  }
  await store.append(who,finished,cost,a.call?.id,!!a.providerStarted&&!a.hit&&!cost)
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
      try{
        const job=record(a,status,start,request.headers.get("x-analytics-flow"))
          .catch(()=>console.warn("analytics_write_failed"))
        waitUntil(job)
      }catch{console.warn("analytics_schedule_failed")}
    }
  }
}
