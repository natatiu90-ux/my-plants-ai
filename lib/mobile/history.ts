import {createHash} from "node:crypto"
import type {State} from "./care"

type Item={id:string;type:string;date:string|null;recordedAt?:string;result?:string;photoId?:string}
const hash=(value:string)=>createHash("sha256").update(value).digest("hex")
function day(value?:string|null){
  const key=value?.slice(0,10)
  if(!key||!/^\d{4}-\d{2}-\d{2}$/.test(key)||!Number.isFinite(Date.parse(key)))return null
  return new Date(key).toISOString().slice(0,10)===key?key:null
}

// Each successful Preview action prepends exactly one event per revision.
// Always read original records from the owner-scoped base, never a cached copy.
export function historyPage(base:State,s:State,params:URLSearchParams){
  const size=params.get("limit")??"20",cursor=params.get("cursor")
  if(!/^([1-9]|[1-4]\d|50)$/.test(size)||params.getAll("limit").length>1||params.getAll("cursor").length>1||
    (cursor!==null&&!/^[a-f0-9]{64}\.\d{1,9}$/.test(cursor)))return {status:400,body:{error:"invalid_page"}}
  const items:Item[]=[]
  const photos=new Set(s.photos.map(p=>p.id))
  const mobile=s.events.slice(0,s.revision)
  const missing=Math.max(0,s.revision-mobile.length)
  for(const [i,e] of Array.from(mobile.entries())){
    items.push({id:"preview-"+(s.revision-i),type:e.type,date:day(e.date),recordedAt:e.recordedAt,
      result:e.result,photoId:e.photoId&&photos.has(e.photoId)?e.photoId:undefined})
  }
  const linked=new Set<string>()
  const milestones=new Map(base.milestones.filter(m=>m.plantId===base.plant.id).map(m=>[m.id,m]))
  if(base.revision===0){
    for(const [i,e] of Array.from(base.events.entries())){
      const m=e.milestoneId?milestones.get(e.milestoneId):undefined
      const match=m&&String(m.type)===e.type&&day(m.eventDate)===day(e.date)?m:undefined
      if(match)linked.add(match.id)
      items.push({photoId:match?.photoId&&photos.has(match.photoId)?match.photoId:undefined,id:"care-"+(e.id??i),type:e.type,date:day(e.date),recordedAt:e.recordedAt,result:e.result})
    }
  }else if(missing&&base.events[0]?.type==="plant_added"){
    items.push({id:"preview-1",type:"plant_added",date:day(base.events[0].date),recordedAt:base.events[0].recordedAt})
  }
  for(const a of base.analyses){
    if(a.plantId!==base.plant.id||a.rawResult?.analysisMode!=="plant_checkin")continue
    items.push({id:"analysis-"+a.id,type:"photo_check",date:day(a.createdAt),recordedAt:a.recordedAt,
      result:typeof a.rawResult.checkinResult==="string"?a.rawResult.checkinResult:undefined})
  }
  for(const m of Array.from(milestones.values())){
    if(linked.has(m.id))continue
    items.push({id:"milestone-"+m.id,type:m.type,date:day(m.eventDate),recordedAt:m.createdAt,
      photoId:m.photoId&&photos.has(m.photoId)?m.photoId:undefined})
  }
  // Stable sort preserves newest-first order for legacy entries without a timestamp.
  items.sort((a,b)=>(b.date??"").localeCompare(a.date??"")||
    (Date.parse(b.recordedAt??"")||0)-(Date.parse(a.recordedAt??"")||0))
  const version=hash(JSON.stringify([s.plant.id,s.revision,items]))
  const offset=cursor?Number(cursor.split(".")[1]):0
  if(cursor&&(!cursor.startsWith(version+".")||offset<1||offset>=items.length))
    return {status:409,body:{error:"reload_history"}}
  const end=offset+Number(size)
  return {status:200,body:{items:items.slice(offset,end),total:items.length,
    incomplete:missing>(base.revision===1&&base.events[0]?.type==="plant_added"?1:0),
    nextCursor:end<items.length?version+"."+end:null}}
}
