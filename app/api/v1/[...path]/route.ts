import {createHash} from "node:crypto"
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
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}})
type Params={params:{path:string[]}}
async function handle(req:Request,{params}:Params){
  if(!preview())return reply({error:"disabled"},404)
  const [route,id,kind]=params.path
  const listing=route==="home"&&params.path.length===1
  const write=req.method==="POST"
  if(!listing&&(route!=="plants"||!validId(id)||params.path.length!==(write?3:2))||listing&&write)return reply({error:"unknown_route"},404)
  try{
    const token=req.headers.get("authorization")??""
    if(!/^Bearer \S+$/i.test(token))return reply({error:"unauthorized"},401)
    const user=await getUserFromRequest(req)
    if(!user)return reply({error:"unauthorized"},401)
    const db=reader(token)
    const bases=await source(db,user.id,id)
    if(!listing&&!bases.length)return reply({error:"not_found"},404)
    const storage=await journal(createSupabaseAdminClient(),user.id)
    const now=new Date()
    const cover=async(s:State)=>{
      const path=s.photos[0]?.path
      if(!path?.startsWith(user.id+"/"+s.plant.id+"/"))return null
      return (await db.storage.from("plant-photos").createSignedUrl(path,900)).data?.signedUrl??null
    }
    if(listing){
      const states=await Promise.all(bases.map(storage.load))
      const result=feed(states,now)
      const urls=new Map(await Promise.all(states.map(async s=>[s.plant.id,await cover(s)] as const)))
      return reply({...result,plants:result.plants.map(p=>({...p,coverUrl:urls.get(p.id)}))})
    }
    const s=await storage.load(bases[0])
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
      if(!["image/jpeg","image/png","image/webp","image/heic","image/heif"].includes(file.type))throw reply({error:"unsupported_photo"},415)
      const data=new FormData()
      const photo=s.photos[0]
      if(!photo?.path.startsWith(user.id+"/"+id+"/"))throw new Conflict("missing_baseline")
      const prior=await db.storage.from("plant-photos").download(photo.path)
      if(!prior.data)throw new Conflict("missing_baseline")
      data.append("photos",file,"current."+file.type.split("/")[1])
      data.append("photos",prior.data,photo.path.split("/").pop())
      data.append("photoSources","local")
      data.append("photoSources","comparison_baseline")
      data.append("photoTypes","overview")
      data.append("photoTypes","overview")
      const ctx=context(s,now.getTime())
      const prev=s.analyses[0]
      const weather=await loadHomeWeatherContext(s.home,AbortSignal.timeout(2500))
      const fields={environmentContext:JSON.stringify({position:ctx.position,light:ctx.light,heat:weather.heatLevel}),locale:"ru",analysisMode:"plant_checkin",currentCommonName:ctx.species,currentScientificName:ctx.scientific??"",
        currentLightCondition:ctx.light??"",comparisonTargetPhotoIds:JSON.stringify([photo.id]),
        previousAnalysis:JSON.stringify({...ctx,condition:prev?.condition??s.plant.status,plantStatus:prev?.rawResult?.plantStatus,
          visibleObservations:prev?.rawResult?.visibleObservations,summary:prev?.summary,createdAt:prev?.createdAt}),
        recentCareEvents:JSON.stringify(ctx.events),followUpReason:s.followUps.find(f=>["scheduled","due"].includes(f.status))?.reason??"new_photo_checkin"}
      for(const [k,v] of Object.entries(fields))data.set(k,v)
      const response=await analyze(new Request(req.url,{method:"POST",headers:{authorization:token},body:data}))
      if(!response.ok)throw reply({error:"analysis_failed"},response.status)
      const payload=await response.json()
      const {previewCare,...raw}=payload.analysis
      if(previewCare&&!authentic(user.id,previewCare))throw new Conflict("invalid_turn")
      const a:Action={kind:"check-ins",turn:previewCare,analysis:{id:input.actionId,plantId:id,createdAt:now.toISOString(),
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
