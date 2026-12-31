import {getUserFromRequest,createSupabaseAdminClient} from "@/lib/supabase/server"
import {authentic,memoryEnabled,saveSnapshot,snapshots} from "@/lib/preview-memory-server"
import {NextResponse} from "next/server"
export const dynamic="force-dynamic"
export async function POST(request:Request){
  const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}})
  if(!memoryEnabled())return reply({},404)
  const user=await getUserFromRequest(request).catch(()=>null)
  if(!user)return reply({},401)
  const text=await request.text()
  if(text.length>24000)return reply({},413)
  try{
    const body=JSON.parse(text)
    const db=createSupabaseAdminClient()
    if(body.action==="load"){
      const rows=await snapshots(db,user.id)
      if(!rows.length)return reply([])
      const plants=await db.from("plants").select("id").eq("user_id",user.id).in("id",rows.map(r=>r.plant))
      if(plants.error)throw Error()
      const allowed=new Set(plants.data.map(p=>p.id))
      return reply(rows.filter(r=>allowed.has(r.plant)))
    }
    if(body.action!=="save"||!authentic(user.id,body.turn))return reply({},400)
    const {data,error}=await db.from("plant_analyses").select("id,plant_id,created_at").eq("user_id",user.id)
      .eq("plant_id",body.plant).eq("id",body.analysis).maybeSingle()
    if(error||!data)return reply({},404)
    return reply([await saveSnapshot(db,user.id,data,body.turn,body.choice)])
  }catch{return reply({},409)}
}