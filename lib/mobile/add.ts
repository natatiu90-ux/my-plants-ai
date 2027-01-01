import {once} from "./reliability"
import {randomUUID,createHash} from "node:crypto"
import {authentic} from "../preview-memory-server"
import {mapHome,mapRoom} from "../repositories/mappers"
import {toDateKey} from "../date-format"
import {jpeg} from "@/lib/mobile/image"
import {calendar,Conflict,detail,type State} from "./care"
import {validId} from "./commands"
import type {Journal} from "./journal"
import type {reader} from "./source"

export const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store"}})
type DB=ReturnType<typeof reader>
type Draft={hash:string;at:number;state:State;cancelled?:false}
type Cancelled={cancelled:true}
export type Entry=State|Cancelled
// Confirmation and cancellation compete for the same immutable catalog key.
async function cancel(j:Journal,d:Draft){
  const key=d.state.plant.id
  const existing=await j.get<Entry>("catalog",key)
  if(existing&&!("cancelled" in existing))throw new Conflict("already_added")
  if(!existing)await j.put("catalog",key,{cancelled:true})
  await j.discardPhotos(d.state.photos.map(p=>p.path))
  await j.put("drafts",d.state.analyses[0].id,{cancelled:true},true)
  return reply({cancelled:true})
}
export async function locations(db:DB,owner:string){
  const [homes,rooms,settings]=await Promise.all([
    db.from("homes").select("*").eq("user_id",owner).order("id").range(0,499),
    db.from("rooms").select("*").eq("user_id",owner).order("id").range(0,499),
    db.from("user_settings").select("timezone").eq("user_id",owner).maybeSingle()])
  if(homes.error||rooms.error||settings.error)throw Error("Read failed")
  return {homes:homes.data.map(mapHome),rooms:rooms.data.map(mapRoom),zone:String(settings.data?.timezone||"UTC")}
}
export async function drafts(req:Request,id:string|undefined,owner:string,j:Journal,now:Date,analyze:(req:Request)=>Promise<Response>){
  const show=async(d:Draft|Cancelled)=>{
    if(d.cancelled)return reply({error:"cancelled"},410)
    const entry=await j.get<Entry>("catalog",d.state.plant.id)
    if(entry&&"cancelled" in entry)return reply({error:"cancelled"},410)
    if(+now-d.at>=86400000)return reply({error:"expired"},410)
    const s=d.state
    return reply({analysisId:s.analyses[0].id,species:s.plant.speciesName,scientificName:s.plant.scientificName,
      condition:s.plant.status,summary:s.analyses[0].summary,expiresAt:new Date(d.at+86400000).toISOString(),
      coverUrl:(await j.image(s.photos[0].path).sign()).data?.signedUrl??null})
  }
  if(id){
    const d=await j.get<Draft|Cancelled>("drafts",id)
    if(req.method==="POST"&&d)return d.cancelled?reply({cancelled:true}):cancel(j,d)
    return d?show(d):reply({error:"not_found"},404)
  }
  const f=await req.formData().catch(()=>null)
  const key=f?.get("actionId"),files=f?.getAll("photos")??[],types=f?.getAll("photoTypes")??[]
  const cover=Number(f?.get("coverIndex")??0)
  if(typeof key!=="string"||!validId(key)||!files.length||files.length>3||!Number.isInteger(cover)||cover<0||cover>=files.length||
    types.length&&types.length!==files.length||types.some(t=>typeof t!=="string"||!["overview","leaf","pot","roots","problem","other"].includes(t)))
    return reply({error:"invalid_input"},400)
  const hash=createHash("sha256").update(JSON.stringify([types,cover]))
  let total=0
  for(const file of files){
    if(typeof file==="string"||!file.size||(total+=file.size)>4000000)return reply({error:"invalid_size"},400)
    hash.update(JSON.stringify([file.size,file.type])).update(Buffer.from(await file.arrayBuffer()))
  }
  const digest=hash.digest("hex")
  return once([owner,key,digest].join(":"),async()=>{
  const old=await j.get<Draft|Cancelled>("drafts",key)
  if(old){
    if(old.cancelled)return reply({error:"cancelled"},410)
    if(old.hash!==digest)throw new Conflict("action_id_reused")
    return show(old)
  }
  const data=new FormData(),images:Blob[]=[]
  data.set("locale","ru")
  data.set("analysisMode","initial_add_fast")
  for(const [i,file] of Array.from(files.entries())){
    const b=await jpeg(file as File)
    if(!b)return reply({error:"unsupported_photo"},415)
    images.push(b)
    data.append("photos",b,i+".jpg")
    data.append("photoTypes",String(types[i]??"overview"))
    data.append("photoSources","local")
  }
  const response=await analyze(new Request(req.url,{method:"POST",headers:{authorization:req.headers.get("authorization")!},body:data}))
  if(!response.ok)return reply({error:"analysis_failed"},response.status)
  const {previewCare,...raw}=(await response.json()).analysis
  if(previewCare&&!authentic(owner,previewCare))throw new Conflict("invalid_turn")
  const photos:State["photos"]=[]
  for(const [i,b] of Array.from(images.entries())){
    const photoId=randomUUID()
    photos.push({id:photoId,path:await j.savePhoto(b,photoId),mobile:true,type:String(types[i]??"overview"),at:now.toISOString()})
  }
  photos.unshift(...photos.splice(cover,1))
  const plantId=randomUUID(),condition=raw.condition??"unknown"
  const state:State={plant:{id:plantId,speciesName:raw.commonName?.ru||raw.detectedSpecies||raw.commonName?.en||"Неизвестное растение",
    scientificName:raw.scientificName||undefined,status:condition,statusLabelKey:"status.doingGreat",messageKey:"plants.new.message",
    notificationEnabled:false,careScheduleStatus:"needs_first_check",nextAction:"check_soil"},
    analyses:[{id:key,plantId,condition,createdAt:toDateKey(now),recordedAt:now.toISOString(),summary:raw.summary,
      recommendations:raw.recommendations??[],rawResult:{...raw,analysisMode:"initial_add_fast"}}],
    memory:previewCare?{analysis:key,turn:previewCare,at:+now,facts:[]}:undefined,
    photos,baselineId:photos.find(p=>p.type==="overview")?.id,revision:1,receipts:{},milestones:[],events:[],followUps:[],resolutions:[]}
  const draft={state,at:+now,hash:digest}
  await j.put("drafts",key,draft)
  return show(draft)
  })
}
export async function createPlant(req:Request,db:DB,owner:string,j:Journal,now:Date){
  const b=await req.json().catch(()=>null)
  if(!b||![b.actionId,b.analysisId].every(v=>typeof v==="string"&&validId(v))||typeof b.name!=="string"||!b.name.trim()||b.name.length>80||
    (b.position!=null&&(!b.roomId||!["window_sill","near_window","shelf","table","floor","hanging","other"].includes(b.position)))||
    [b.roomId,b.homeId].some(v=>v!=null&&(typeof v!=="string"||!validId(v))))return reply({error:"invalid_input"},400)
  const draft=await j.get<Draft|Cancelled>("drafts",b.analysisId)
  if(!draft)return reply({error:"not_found"},404)
  if(draft.cancelled)return reply({error:"cancelled"},410)
  const s=draft.state,p=s.plant
  const hash=createHash("sha256").update(JSON.stringify(["add",b.analysisId,b.name.trim(),b.homeId,b.roomId,b.position])).digest("hex")
  const existing=await j.get<Entry>("catalog",p.id)
  if(existing){
    if("cancelled" in existing)return reply({error:"cancelled"},410)
    if(existing.receipts[b.actionId]!==hash)throw new Conflict("already_added")
    return reply({...detail(await j.load(existing),now),replayed:true})
  }
  if(+now-draft.at>=86400000)return reply({error:"expired"},410)
  const loc=await locations(db,owner)
  const home=loc.homes.find(h=>h.id===b.homeId),room=loc.rooms.find(r=>r.id===b.roomId)
  if(b.homeId&&!home||b.roomId&&(!room||room.homeId!==home?.id))return reply({error:"invalid_location"},400)
  s.zone=loc.zone
  if(room)s.room={...room,notes:undefined}
  if(home)s.home={...home,notes:undefined}
  const day=toDateKey(calendar(now,s.zone))
  Object.assign(p,{homeName:b.name.trim(),homeId:home?.id,roomId:room?.id,positionInRoom:b.position??undefined,nextCheckAt:day})
  s.analyses[0].createdAt=toDateKey(calendar(new Date(draft.at),s.zone))
  s.events.push({type:"plant_added",date:day,recordedAt:now.toISOString()})
  s.receipts[b.actionId]=hash
  await j.put("catalog",p.id,s)
  return reply({...detail(s,now),replayed:false},201)
}
