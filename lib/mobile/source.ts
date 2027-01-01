import {createClient} from "@supabase/supabase-js"
import * as map from "../repositories/mappers"
import {legacyTest} from "./cohort"
import {type State} from "./care"

export function reader(token:string){
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
}
// These projections are only for read-only collection endpoints. Never use
// a partial state for decisions, AI context or journal commits.
const photoColumns="id,plant_id,storage_path,is_cover,photo_type,created_at"
const identity="id,status,species_name,scientific_name,next_action"
const projections:Record<"photos"|"history",Record<string,string>>={
  photos:{plants:identity,plant_photos:photoColumns},
  history:{
    plants:identity,plant_photos:"id,plant_id",
    plant_milestones:"id,plant_id,type,event_date,created_at,photo_id",
    plant_analyses:"id,plant_id,created_at,mode:raw_result->>analysisMode,outcome:raw_result->checkinResult",
    care_events:"id,plant_id,type,event_date,created_at,link:metadata->>milestoneId,reading:metadata->>result"
  }
}
export async function source(db:ReturnType<typeof reader>,owner:string,id?:string,view?:"history"|"photos"){
  if(view&&!id)throw Error("Plant required")
  const projection=view&&projections[view]
  async function rows<T>(table:string,_mapper:(row:T)=>unknown,column="plant_id"){
    const all:T[]=[]
    if(projection&&!projection[table])return all
    for(let offset=0;;offset+=500){
      const q=db.from(table).select(projection?.[table]??"*").eq("user_id",owner)
      if(view==="history"&&table==="plant_analyses")q.eq("raw_result->>analysisMode","plant_checkin")
      if(id&&column)q.eq(column,id)
      const result=await q.order("created_at",{ascending:false}).order("id").range(offset,offset+499)
      if(result.error)throw Error("Incomplete "+table)
      const page=result.data as unknown as T[]
      if(view==="history"&&table==="plant_analyses"){
        for(const row of page){
          const {mode,outcome}=row as {mode?:string;outcome?:unknown}
          all.push({...row,raw_result:{analysisMode:mode,checkinResult:outcome}})
        }
      }else if(view==="history"&&table==="care_events"){
        for(const row of page){
          const {link,reading}=row as {link?:string;reading?:string}
          all.push({...row,metadata:{milestoneId:link,result:reading}})
        }
      }else all.push(...page)
      if(result.data.length<500)return all
    }
  }
  const plants=(await rows("plants",map.mapPlant,"id")).map(map.mapPlant).filter(p=>id||!legacyTest(p.id))
  if(!plants.length)return []
  const [rooms,homes,photos,milestones,analyses,followUps,resolutions,events]=await Promise.all([
    rows("rooms",map.mapRoom,""),rows("homes",map.mapHome,""),rows("plant_photos",map.mapPhoto),
    rows("plant_milestones",map.mapMilestone),rows("plant_analyses",map.mapAnalysis),
    rows("plant_follow_ups",map.mapPlantFollowUp),rows("plant_hypothesis_resolutions",map.mapHypothesisResolution),
    rows("care_events",map.mapCareEvent)])
  const settings=projection?{data:null,error:null}:await db.from("user_settings").select("timezone").eq("user_id",owner).maybeSingle()
  if(settings.error)throw Error("Missing settings")
  return plants.map((plant):State=>{
    const belongs=(r:{plant_id:string})=>r.plant_id===plant.id
    const room=rooms.find(x=>x.id===plant.roomId),home=homes.find(x=>x.id===plant.homeId)
    return {plant,zone:(home as {timezone?:string}|undefined)?.timezone||settings.data?.timezone||"UTC",room:room&&map.mapRoom(room),home:home&&map.mapHome(home),revision:0,receipts:{},
      photos:photos.filter(belongs).sort((a,b)=>Number(b.is_cover)-Number(a.is_cover)).map(r=>({id:r.id,path:r.storage_path,type:r.photo_type??undefined,at:r.created_at??undefined})),
      analyses:analyses.filter(belongs).map(map.mapAnalysis),milestones:milestones.filter(belongs).map(map.mapMilestone),
      followUps:followUps.filter(belongs).map(map.mapPlantFollowUp),resolutions:resolutions.filter(belongs).map(map.mapHypothesisResolution),
      events:events.filter(belongs).map(r=>{
        const e=map.mapCareEvent(r)
        return {id:r.id,milestoneId:r.metadata?.milestoneId,recordedAt:r.created_at,type:e.type,date:e.createdAt,result:e.type==="soil_checked"?e.metadata?.result:undefined}
      }).sort((a,b)=>b.date.localeCompare(a.date))}
  })
}
