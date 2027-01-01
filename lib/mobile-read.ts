import {createHash} from "node:crypto"
import {createClient} from "@supabase/supabase-js"

type Row={id:string;plant_id:string;created_at:string;event_date?:string;type:string;photo_id?:string;
  link?:string;reading?:string;outcome?:unknown;storage_path:string;is_cover:boolean;photo_type?:string}
type Item={id:string;type:string;date:string|null;recordedAt:string;result?:string;photoId?:string}

function day(value?:string){
  const key=value?.slice(0,10)
  if(!key||!/^\d{4}-\d{2}-\d{2}$/.test(key)||!Number.isFinite(Date.parse(key)))return null
  return new Date(key).toISOString().slice(0,10)===key?key:null
}

export async function collection(token:string,owner:string,id:string,kind:"photos"|"history",params:URLSearchParams){
  const size=params.get("limit")??"20",cursor=params.get("cursor")
  if(kind==="history"&&(!/^([1-9]|[1-4]\d|50)$/.test(size)||params.getAll("limit").length>1||params.getAll("cursor").length>1||
    (cursor!==null&&!/^[a-f0-9]{64}\.\d{1,9}$/.test(cursor))))return {status:400,body:{error:"invalid_page"}}

  const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:token}},auth:{persistSession:false,autoRefreshToken:false}})
  const plant=await db.from("plants").select("id").eq("user_id",owner).eq("id",id).maybeSingle()
  if(plant.error)throw Error("Read failed")
  if(plant.data?.id!==id)return {status:404,body:{error:"not_found"}}

  async function rows(table:string,columns:string){
    const all:Row[]=[]
    for(let offset=0;;offset+=500){
      const q=db.from(table).select(columns).eq("user_id",owner).eq("plant_id",id)
      if(table==="plant_analyses")q.eq("raw_result->>analysisMode","plant_checkin")
      const r=await q.order("created_at",{ascending:false}).order("id").range(offset,offset+499)
      if(r.error)throw Error("Read failed")
      all.push(...(r.data as unknown as Row[]).filter(row=>row.plant_id===id))
      if(r.data.length<500)return all
    }
  }

  if(kind==="photos"){
    const list=await rows("plant_photos","id,plant_id,storage_path,is_cover,photo_type,created_at")
    list.sort((a,b)=>Number(!!b.is_cover)-Number(!!a.is_cover))
    const photos=[]
    for(let i=0;i<list.length;i+=6){
      photos.push(...await Promise.all(list.slice(i,i+6).map(async p=>{
        const path=p.storage_path
        const safe=path?.startsWith(owner+"/"+id+"/")&&!path.split("/").some(part=>!part||part===".."||part===".")
        const url=safe?(await db.storage.from("plant-photos").createSignedUrl(path,900)).data?.signedUrl??null:null
        return {id:p.id,type:p.photo_type,at:p.created_at,url}
      })))
    }
    const coverId=list[0]?.id??null
    return {status:200,body:{coverId,baselineId:coverId,photos}}
  }

  const [pictures,marks,checks,events]=await Promise.all([
    rows("plant_photos","id,plant_id"),
    rows("plant_milestones","id,plant_id,type,event_date,created_at,photo_id"),
    rows("plant_analyses","id,plant_id,created_at,outcome:raw_result->checkinResult"),
    rows("care_events","id,plant_id,type,event_date,created_at,link:metadata->>milestoneId,reading:metadata->>result")
  ])
  const photos=new Set(pictures.map(p=>p.id))
  const milestones=new Map(marks.map(m=>[m.id,m]))
  const linked=new Set<string>()
  const items:Item[]=[]
  for(const e of events){
    const m=e.link?milestones.get(e.link):undefined
    const date=day(e.event_date??e.created_at)
    const match=m&&date&&m.type===e.type&&day(m.event_date)===date?m:undefined
    if(match)linked.add(match.id)
    items.push({photoId:match?.photo_id&&photos.has(match.photo_id)?match.photo_id:undefined,
      id:"care-"+e.id,type:e.type,date,recordedAt:e.created_at,result:e.type==="soil_checked"?e.reading??undefined:undefined})
  }
  for(const a of checks)items.push({id:"analysis-"+a.id,type:"photo_check",date:day(a.created_at),recordedAt:a.created_at,
    result:typeof a.outcome==="string"?a.outcome:undefined})
  for(const m of marks){
    if(!linked.has(m.id))items.push({id:"milestone-"+m.id,type:m.type,date:day(m.event_date),recordedAt:m.created_at,
      photoId:m.photo_id&&photos.has(m.photo_id)?m.photo_id:undefined})
  }
  items.sort((a,b)=>(b.date??"").localeCompare(a.date??"")||
    (Date.parse(b.recordedAt)||0)-(Date.parse(a.recordedAt)||0))
  const version=createHash("sha256").update(JSON.stringify([owner,id,items])).digest("hex")
  const offset=cursor?Number(cursor.split(".")[1]):0
  if(cursor&&(!cursor.startsWith(version+".")||offset<1||offset>=items.length))
    return {status:409,body:{error:"reload_history"}}
  const end=offset+Number(size)
  return {status:200,body:{items:items.slice(offset,end),total:items.length,incomplete:false,
    nextCursor:end<items.length?version+"."+end:null}}
}
