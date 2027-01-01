import {createClient} from "@supabase/supabase-js"
import * as map from "../repositories/mappers"
import {legacyTest} from "./cohort"
import {type State} from "./care"

export function reader(token:string){
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
}
export async function source(db:ReturnType<typeof reader>,owner:string,id?:string){
  async function rows<T>(table:string,_mapper:(row:T)=>unknown,column="plant_id"){
    const all:T[]=[]
    for(let offset=0;;offset+=500){
    const q=db.from(table).select("*").eq("user_id",owner)
    if(id&&column)q.eq(column,id)
    const result=await q.order("created_at",{ascending:false}).order("id").range(offset,offset+499)
    if(result.error)throw Error("Incomplete "+table)
    all.push(...result.data as unknown as T[])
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
  const settings=await db.from("user_settings").select("timezone").eq("user_id",owner).maybeSingle()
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
