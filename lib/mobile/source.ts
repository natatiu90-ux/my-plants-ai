import {createClient} from "@supabase/supabase-js"
import * as map from "../repositories/mappers"
import type {State} from "./care"

export function reader(token:string){
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
}
export async function source(db:ReturnType<typeof reader>,owner:string,id?:string){
  async function rows<T>(table:string,mapper:(row:T)=>unknown,column="plant_id"){
    const q=db.from(table).select("*").eq("user_id",owner)
    if(id&&column)q.eq(column,id)
    const result=await q.order("created_at",{ascending:false}).order("id").limit(1000)
    if(result.error||result.data.length>=1000)throw Error("Incomplete "+table)
    return result.data as unknown as T[]
  }
  const plants=(await rows("plants",map.mapPlant,"id")).map(map.mapPlant)
  if(!plants.length)return []
  const [rooms,homes,photos,milestones,analyses,followUps,resolutions,events]=await Promise.all([
    rows("rooms",map.mapRoom,""),rows("homes",map.mapHome,""),rows("plant_photos",map.mapPhoto),
    rows("plant_milestones",map.mapMilestone),rows("plant_analyses",map.mapAnalysis),
    rows("plant_follow_ups",map.mapPlantFollowUp),rows("plant_hypothesis_resolutions",map.mapHypothesisResolution),
    rows("care_events",map.mapCareEvent)])
  return plants.map((plant):State=>{
    const belongs=(r:{plant_id:string})=>r.plant_id===plant.id
    const room=rooms.find(x=>x.id===plant.roomId),home=homes.find(x=>x.id===plant.homeId)
    return {plant,room:room&&map.mapRoom(room),home:home&&map.mapHome(home),revision:0,receipts:{},
      photos:photos.filter(belongs).sort((a,b)=>Number(b.is_cover)-Number(a.is_cover)).map(r=>({id:r.id,path:r.storage_path})),
      analyses:analyses.filter(belongs).map(map.mapAnalysis),milestones:milestones.filter(belongs).map(map.mapMilestone),
      followUps:followUps.filter(belongs).map(map.mapPlantFollowUp),resolutions:resolutions.filter(belongs).map(map.mapHypothesisResolution),
      events:events.filter(belongs).map(map.mapCareEvent).map(e=>({type:e.type,date:e.createdAt,result:e.metadata?.result}))}
  })
}
