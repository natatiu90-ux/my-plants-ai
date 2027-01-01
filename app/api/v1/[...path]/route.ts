import {historyPage} from "@/lib/mobile/history"
import {batch,observed} from "@/lib/mobile/reliability"
import {createPlant,drafts,locations,reply,type Entry} from "@/lib/mobile/add"
import {register,reminders,preferences} from "@/lib/mobile/reminders"
import {jpeg} from "@/lib/mobile/image"
import {createHash,randomUUID} from "node:crypto"
import {getUserFromRequest,createSupabaseAdminClient} from "@/lib/supabase/server"
import {authentic} from "@/lib/preview-memory-server"
import {reader,source} from "@/lib/mobile/source"
import {journal,preview} from "@/lib/mobile/journal"
import {context,detail,feed,Conflict,type Action,type State} from "@/lib/mobile/care"
import {execute,parseAction,validId} from "@/lib/mobile/commands"
import {loadHomeWeatherContext} from "@/lib/weather-context"
import {classifyPlantCheckinResult} from "@/lib/plant-follow-ups"
import {POST as analyze} from "../../analyze-plant/route"

export const runtime="nodejs"
export const dynamic="force-dynamic"
export const maxDuration=120
type Params={params:{path:string[]}}
async function handle(req:Request,args:Params){
  return observed(req,args.params.path,()=>dispatch(req,args))
}
async function dispatch(req:Request,{params}:Params){
  if(!preview())return reply({error:"disabled"},404)
  const [route,id,kind]=params.path
  const length=params.path.length,write=req.method==="POST"
  const listing=route==="home"||route==="notifications"
  const valid=length===1?(write?["analyses","plants","devices","preferences"]:["home","homes","notifications","preferences"]).includes(route):
    validId(id)&&(route==="analyses"&&(write?length===3&&kind==="cancel":length===2)||route==="plants"&&(write?
    length===3&&["water","soil-check","answers","check-ins"].includes(kind):length===2||length===3&&(kind==="photos"||kind==="history")))
  if(!valid)return reply({error:"unknown_route"},404)
  try{
    const token=req.headers.get("authorization")??""
    if(!/^Bearer \S+$/i.test(token))return reply({error:"unauthorized"},401)
    const user=await getUserFromRequest(req)
    if(!user)return reply({error:"unauthorized"},401)
    const db=reader(token)
    const storage=await journal(createSupabaseAdminClient(),user.id)
    const now=new Date()
    if(route==="analyses")return await drafts(req,id,user.id,storage,now,analyze)
    if(route==="preferences")return await preferences(req,db,user.id,storage)
    if(route==="devices")return await register(req,storage)
    if(route==="homes"){
      const loc=await locations(db,user.id)
      return reply({homes:loc.homes.map(h=>({id:h.id,name:h.name})),rooms:loc.rooms.map(r=>({id:r.id,name:r.name,homeId:r.homeId}))})
    }
    if(route==="plants"&&!id)return await createPlant(req,db,user.id,storage,now)
    const view=!write&&(kind==="history"||kind==="photos")?kind:undefined
    const bases=await source(db,user.id,id,view)
    const catalog=id?(bases.length?[]:[await storage.get<Entry>("catalog",id)]):
      await batch(await storage.names("catalog"),key=>storage.get<Entry>("catalog",key))
    for(const entry of catalog)if(entry&&!("cancelled" in entry))bases.push(entry)
    if(!listing&&!bases.length)return reply({error:"not_found"},404)
    const cover=async(s:State,photo=s.photos[0])=>{
      if(photo?.mobile)return (await storage.image(photo.path).sign()).data?.signedUrl??null
      const path=photo?.path
      if(!path?.startsWith(user.id+"/"+s.plant.id+"/"))return null
      return (await db.storage.from("plant-photos").createSignedUrl(path,900)).data?.signedUrl??null
    }
    if(listing){
      const states=await batch(bases,storage.load)
      const result=feed(states,now)
      if(route==="notifications")return await reminders(db,user.id,storage,now,result)
      const urls=new Map(await batch(states,async s=>[s.plant.id,await cover(s)] as const))
      return reply({...result,plants:result.plants.map(p=>({...p,coverUrl:urls.get(p.id)}))})
    }
    const s=await storage.load(bases[0])
    if(kind==="history"){
      const page=historyPage(bases[0],s,new URL(req.url).searchParams)
      return reply(page.body,page.status)
    }
    if(kind==="photos")return reply({coverId:s.photos[0]?.id,baselineId:s.baselineId??s.photos[0]?.id,
      photos:await batch(s.photos,async p=>({id:p.id,type:p.type,at:p.at,url:await cover(s,p)}))})
    if(!write)return reply({...detail(s,now),coverUrl:await cover(s)})
    const check=kind==="check-ins"
    const form=check?await req.formData().catch(()=>null):null
    const input=check?{actionId:form?.get("actionId"),revision:form?.get("revision")}:
      await req.json().catch(()=>null)
    if(!input||typeof input.actionId!=="string"||!validId(input.actionId)||
      !(check?typeof input.revision==="string"&&/^\d+$/.test(input.revision):Number.isSafeInteger(input.revision)))return reply({error:"invalid_command"},400)
    const action=parseAction(kind,input)
    const file=form?.get("photo")
    if(check?(!file||typeof file==="string"||!file.size||file.size>4000000):!action)return reply({error:"invalid_input"},400)
    const hash=createHash("sha256").update(JSON.stringify(action??{kind}))
    if(file&&typeof file!=="string")hash.update(Buffer.from(await file.arrayBuffer()))
    const prepare=async()=>{
      if(action)return {action,weather:action.kind==="answers"?undefined:await loadHomeWeatherContext(s.home,AbortSignal.timeout(2500))}
      if(!file||typeof file==="string")throw new Conflict("missing_photo")
      const current=await jpeg(file)
      if(!current)throw reply({error:"unsupported_photo"},415)
      const data=new FormData()
      const photo=s.photos.find(p=>p.id===s.baselineId)??s.photos[0]
      if(!photo||!photo.mobile&&!photo.path.startsWith(user.id+"/"+id+"/"))throw new Conflict("missing_baseline")
      const prior=photo.mobile?await storage.image(photo.path).download():await db.storage.from("plant-photos").download(photo.path)
      if(!prior.data)throw new Conflict("missing_baseline")
      data.append("photos",current,"current.jpg")
      data.append("photos",prior.data,photo.path.split("/").pop())
      data.append("photoSources","local")
      data.append("photoSources","comparison_baseline")
      data.append("photoTypes","overview")
      data.append("photoTypes","overview")
      const {recent:prev,phase,...ctx}=context(s,now.getTime())
      const weather=await loadHomeWeatherContext(s.home,AbortSignal.timeout(2500))
      const fields={environmentContext:JSON.stringify({position:ctx.position,light:ctx.light,heat:weather.heatLevel}),locale:"ru",analysisMode:"plant_checkin",currentCommonName:ctx.species,currentScientificName:ctx.scientific??"",
        currentLightCondition:ctx.light??"",comparisonTargetPhotoIds:JSON.stringify([photo.id]),
        previousAnalysis:JSON.stringify({...ctx,condition:prev?.condition??"unknown",plantStatus:prev?.rawResult?.plantStatus,
          visibleObservations:prev?.rawResult?.visibleObservations,summary:prev?.summary,createdAt:prev?.createdAt}),
        recentCareEvents:JSON.stringify(ctx.events),followUpReason:phase==="archived"?"new_photo_checkin":s.followUps.find(f=>["scheduled","due"].includes(f.status))?.reason??"new_photo_checkin"}
      for(const [k,v] of Object.entries(fields))data.set(k,v)
      const response=await analyze(new Request(req.url,{method:"POST",headers:{authorization:token},body:data}))
      if(!response.ok)throw reply({error:"analysis_failed"},response.status)
      const payload=await response.json()
      const {previewCare,...raw}=payload.analysis
      if(previewCare&&!authentic(user.id,previewCare))throw new Conflict("invalid_turn")
      const photoId=randomUUID()
      const a:Action={kind:"check-ins",photo:{id:photoId,path:await storage.savePhoto(current,photoId),mobile:true,type:"overview",at:now.toISOString()},turn:previewCare,analysis:{id:input.actionId,plantId:id,createdAt:now.toISOString(),
        condition:raw.condition??"unknown",recommendations:raw.recommendations??[],summary:raw.summary,
        rawResult:{...raw,analysisMode:"plant_checkin",checkinResult:classifyPlantCheckinResult(raw)}}}
      return {action:a}
    }
    const updated=await execute(s,input.actionId,Number(input.revision),hash.digest("hex"),now,prepare,storage.commit)
    return reply({...detail(updated,now),replayed:updated===s})
  }catch(e){
    if(e instanceof Response)return e
    if(e instanceof Conflict)return reply({error:e.message},409)
    return reply({error:"care_unavailable"},503)
  }
}
export {handle as GET,handle as POST}
