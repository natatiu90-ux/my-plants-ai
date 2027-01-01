import {createHash} from "node:crypto"
import type {validateEvent} from "./contract"
type Event=NonNullable<ReturnType<typeof validateEvent>>
export const environment=()=>process.env.VERCEL_ENV==="production"?"production":"preview"
export const analyticsEnabled=()=>process.env.VERCEL_ENV==="production"||
  (process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_GIT_COMMIT_REF==="preview/analytics-p0")
export function destination(){
  const region=environment()==="production"?process.env.POSTHOG_PRODUCTION_REGION:process.env.POSTHOG_PREVIEW_REGION
  const key=environment()==="production"?process.env.POSTHOG_PRODUCTION_PROJECT_TOKEN:process.env.POSTHOG_PREVIEW_PROJECT_TOKEN
  if(!analyticsEnabled()||
    (region!=="eu"&&region!=="us")||!key||!/^phc_[a-zA-Z0-9_-]+$/.test(key))return null
  return {region,key,id:createHash("sha256").update(region+":"+key).digest("hex")}
}
export async function forward(e:Event,permission?:string){
  const d=destination()
  if(!d||d.id!==permission||e.environment!==environment()||!e.actorId||e.name==="ai_usage")return
  const body={api_key:d.key,distinct_id:e.actorId,uuid:e.eventId,event:e.name,timestamp:e.at,
    properties:{...e.props,platform:e.platform,flow_id:e.flowId,environment:e.environment,schema_version:1,
      $process_person_profile:false,$geoip_disable:true}}
  const r=await fetch("https://"+d.region+".i.posthog.com/i/v0/e/",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    signal:AbortSignal.timeout(2500),redirect:"error",cache:"no-store"})
  if(!r.ok)throw Error("Delivery failed")
}

export function funnel(rows:Event[]){
  const steps=["add_started","photos_selected","analysis_requested","analysis_viewed","plant_saved"]
  const groups=new Map<string,Event[]>()
  const counts=steps.map(()=>0)
  let sessions=0,homes=0,tasks=0,manual=0
  for(const e of rows){
    if(e.name==="home_viewed")homes++
    if(e.name==="session_started")sessions++
    if(e.name==="task_opened")tasks++
    if(e.name==="plant_saved"&&e.props.method==="manual"){manual++;continue}
    if(!steps.includes(e.name)||typeof e.flowId!=="string")continue
    const list=groups.get(e.flowId)??[]
    list.push(e)
    groups.set(e.flowId,list)
  }
  for(const list of Array.from(groups.values())){
    let step=0,start=0
    list.sort((a,b)=>a.at.localeCompare(b.at)||steps.indexOf(a.name)-steps.indexOf(b.name))
    for(const e of list){
      if(e.name!==steps[step])continue
      const t=Date.parse(e.at)
      if(!step)start=t
      if(t-start>=86400000)break
      counts[step++]++
    }
  }
  return {sessions,homes,tasks,manual,steps:counts}
}
