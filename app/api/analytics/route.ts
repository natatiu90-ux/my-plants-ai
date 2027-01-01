import {destination,environment} from "@/lib/analytics/product"
import {createClient} from "@supabase/supabase-js"
import {getUserFromRequest} from "@/lib/supabase/server"
import {enabled,ledger} from "@/lib/analytics/preview"
import {legacyTest} from "@/lib/analytics/cohort"

export const runtime="nodejs"
export const dynamic="force-dynamic"
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}})

// Read only canonical records. Do not copy care history into the analytics store.
async function activity(owner:string,token:string,since:string){
  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
  const counts={plantsAdded:0,directWaterings:0,soilChecks:0,unsureChecks:0,photoChecks:0}
  for(const [table,columns] of [["plants","id"],["care_events","plant_id,type,source:metadata->>source,reading:metadata->>result"],
    ["plant_analyses","plant_id,mode:raw_result->>analysisMode"]]){
    for(let offset=0;;offset+=500){
      const r=await db.from(table).select(columns).eq("user_id",owner).gte("created_at",since)
        .order("created_at").order("id").range(offset,offset+499)
      if(r.error)throw Error("Read failed")
      for(const row of r.data as unknown as Record<string,string>[]){
        if(legacyTest(table==="plants"?row.id:row.plant_id))continue
        if(table==="plants")counts.plantsAdded++
        else if(table==="plant_analyses"&&row.mode==="plant_checkin")counts.photoChecks++
        else if(row.type==="watered"&&row.source==="direct_water")counts.directWaterings++
        else if(row.type==="soil_checked"){
          if(row.reading==="not_sure")counts.unsureChecks++
          else if(["dry","slightly_damp","very_wet"].includes(row.reading))counts.soilChecks++
        }
      }
      if(r.data.length<500)break
    }
  }
  return counts
}

async function handle(req:Request){
  if(!enabled())return reply({error:"disabled"},404)
  const token=req.headers.get("authorization")??""
  if(!/^Bearer \S+$/i.test(token))return reply({error:"unauthorized"},401)
  const user=await getUserFromRequest(req).catch(()=>null)
  if(!user)return reply({error:"unauthorized"},401)
  try{
    if(user.app_metadata?.qa===true&&req.method!=="DELETE")return reply({error:"excluded"},403)
    const store=await ledger(user.id)
    if(req.method==="DELETE"){
      await store.revoke()
      return reply({enabled:false})
    }
    if(req.method==="POST"){
      const body=await req.json().catch(()=>null)
      const product=body?.version===2&&typeof body.posthog==="boolean"&&Object.keys(body).length===3
      if(body?.consent!==true||(!product&&(body?.version!==1||Object.keys(body).length!==2)))return reply({error:"explicit_consent_required"},400)
      const target=product&&body.posthog?destination():null
      if(product&&body.posthog&&!target)return reply({error:"unconfigured"},409)
      const who=await store.enable(product,target?.id)
      if(who&&(!!who.product!==product||who.destination!==target?.id))return reply({error:"consent_conflict"},409)
      if(!who)throw Error("Unavailable")
      return reply({enabled:true,since:who.since})
    }
    const who=await store.consent()
    const region=destination()?.region
    if(!who)return reply({enabled:false,region})
    const [ai,care]=await Promise.all([store.report(who),activity(user.id,token,who.since)])
    if((await store.consent())?.actorId!==who.actorId)return reply({enabled:false,region})
    return reply({enabled:true,product:!!who.product,region,exporting:!!who.destination&&who.destination===destination()?.id,environment:environment(),since:who.since,ai,care})
  }catch{return reply({error:"unavailable"},503)}
}
export {handle as GET,handle as POST,handle as DELETE}
