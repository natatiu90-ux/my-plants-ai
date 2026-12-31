import {batch} from "./reliability"
import {calendar,type feed} from "./care"
import {toDateKey} from "../date-format"
import {validId} from "./commands"
import {reply} from "./add"
import type {Journal} from "./journal"
import type {reader} from "./source"

type Device={deviceId:string;enabled:boolean;platform?:"ios"|"android";token?:string}
export async function register(req:Request,j:Journal){
  const b=await req.json().catch(()=>null)
  if(typeof b?.deviceId!=="string"||!validId(b.deviceId)||typeof b.enabled!=="boolean")return reply({error:"invalid_device"},400)
  const d:Device={deviceId:b.deviceId,enabled:b.enabled}
  if(b.enabled){
    if(typeof b.token!=="string"||!(b.platform==="ios"?/^[0-9a-f]{64,256}$/i.test(b.token):
      b.platform==="android"&&/^[\w:.-]{20,4096}$/.test(b.token)))return reply({error:"invalid_token"},400)
    d.platform=b.platform
    d.token=b.token
  }
  await j.put("devices",b.deviceId,d,true)
  return reply({deviceId:d.deviceId,enabled:d.enabled})
}
export function timeWindow(now:Date,zone:string,preferred:string,start:string,end:string){
  const local=calendar(now,zone)
  const clock=local.toTimeString().slice(0,5)
  const quiet=start>end?clock>=start||clock<end:clock>=start&&clock<end
  return {day:toDateKey(local),quiet,ready:clock>=preferred&&!quiet}
}
export async function reminders(db:ReturnType<typeof reader>,owner:string,j:Journal,now:Date,result:ReturnType<typeof feed>){
  const {enabled,zone,locale,preferred,quietStart,quietEnd}=await settings(db,owner,j)
  const time=timeWindow(now,zone,preferred,quietStart,quietEnd)
  const devices=await batch(await j.names("devices"),id=>j.get<Device>("devices",id))
  const targets=new Set(devices.filter(d=>d?.enabled).map(d=>d?.token)).size
  const items=result.plants.filter(card=>card.tasks.length).map(card=>({plantId:card.id,path:"/plants/"+card.id,tasks:card.tasks}))
  return reply({dryRun:true,enabled,targets,zone,locale,...time,
    ready:enabled&&targets>0&&time.ready&&items.length>0,cycle:"care:"+time.day,items:enabled?items:[]})
}

type Preferences={enabled:boolean;preferred:string;quietStart:string;quietEnd:string;zone:string;locale:"ru"|"en"}
export async function settings(db:ReturnType<typeof reader>,owner:string,j:Journal):Promise<Preferences>{
  const saved=await j.get<Preferences>("preferences","care")
  if(saved)return saved
  const {data:p,error}=await db.from("user_settings").select("care_notifications_enabled,preferred_notification_time,quiet_hours_start,quiet_hours_end,timezone,notification_locale").eq("user_id",owner).maybeSingle()
  if(error)throw Error("Settings failed")
  return {enabled:p?.care_notifications_enabled===true,zone:p?.timezone||"UTC",locale:p?.notification_locale==="en"?"en":"ru",
    preferred:(p?.preferred_notification_time||"09:00").slice(0,5),quietStart:(p?.quiet_hours_start||"22:00").slice(0,5),quietEnd:(p?.quiet_hours_end||"08:00").slice(0,5)}
}
export async function preferences(req:Request,db:ReturnType<typeof reader>,owner:string,j:Journal){
  if(req.method==="GET")return reply(await settings(db,owner,j))
  const b=await req.json().catch(()=>null)
  if(typeof b?.enabled!=="boolean"||typeof b.zone!=="string"||!b.zone||b.zone.length>80||!["ru","en"].includes(b.locale)||
     ![b.preferred,b.quietStart,b.quietEnd].every(v=>typeof v==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)))
    return reply({error:"invalid_preferences"},400)
  try{new Intl.DateTimeFormat("en",{timeZone:b.zone})}catch{return reply({error:"invalid_zone"},400)}
  const {enabled,zone,locale,preferred,quietStart,quietEnd}=b
  if(enabled&&timeWindow(new Date("2026-01-01T"+preferred+":00Z"),"UTC",preferred,quietStart,quietEnd).quiet)
    return reply({error:"time_in_quiet_hours"},409)
  const value={enabled,zone,locale,preferred,quietStart,quietEnd}
  await j.put("preferences","care",value,true)
  return reply(value)
}
