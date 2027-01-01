import {createClient} from "@supabase/supabase-js"
import {getUserFromRequest} from "@/lib/supabase/server"
import {environment} from "@/lib/analytics/product"
import {enabled,ledger} from "@/lib/analytics/preview"
import {validateEvent} from "@/lib/analytics/contract"
import {legacyTest} from "@/lib/analytics/cohort"
import {createHmac} from "node:crypto"
export const runtime="nodejs"
const reply=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"private, no-store"}})
export async function POST(req:Request){
  if(!enabled())return reply(404)
  const token=req.headers.get("authorization")??""
  if(!/^Bearer \S+$/i.test(token))return reply(401)
  const user=await getUserFromRequest(req).catch(()=>null)
  if(!user)return reply(401)
  if(user.app_metadata?.qa===true)return reply(403)
  try{
    if(Number(req.headers.get("content-length"))>2048)return reply(413)
    const raw=await req.text()
    if(raw.length>2048)return reply(413)
    const payload=JSON.parse(raw) as Record<string,unknown>
    if(!payload||typeof payload!=="object")return reply(400)
    const {savedId,...body}=payload
    const store=await ledger(user.id),who=await store.consent()
    if(!who?.product)return reply(403)
    const saved=body.name==="plant_saved"
    const e=validateEvent(body,{actorId:who.actorId,environment:environment(),qa:false,consent:true,origin:saved?"server":"client"})
    if(!e||e.platform!=="web"||Date.parse(e.at)<Date.parse(who.since)||Math.abs(Date.now()-Date.parse(e.at))>300000)return reply(400)
    if(saved){
      if(typeof savedId!=="string"||!(/^[a-f0-9-]{36}$/.test(savedId))||legacyTest(savedId))return reply(400)
      const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
        global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
      const row=await db.from("plants").select("id,created_at").eq("user_id",user.id).eq("id",savedId).gte("created_at",who.since).maybeSingle()
      if(row.error)return reply(503)
      if(row.data?.id!==savedId)return reply(404)
      const hex=createHmac("sha256",who.actorId).update("saved:"+savedId).digest("hex")
      e.eventId=[hex.slice(0,8),hex.slice(8,12),"4"+hex.slice(13,16),"8"+hex.slice(17,20),hex.slice(20,32)].join("-")
    }else if(savedId!==undefined)return reply(400)
    await store.append(who,e,undefined,undefined,false)
    return reply(204)
  }catch(error){return reply(error instanceof SyntaxError?400:503)}
}
