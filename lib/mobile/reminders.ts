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
  const {data:p,error}=await db.from("user_settings").select("care_notifications_enabled,preferred_notification_time,quiet_hours_start,quiet_hours_end,timezone,notification_locale").eq("user_id",owner).maybeSingle()
  if(error)throw Error("Settings failed")
  const zone=p?.timezone||"UTC"
  const time=timeWindow(now,zone,(p?.preferred_notification_time||"09:00").slice(0,5),(p?.quiet_hours_start||"22:00").slice(0,5),(p?.quiet_hours_end||"08:00").slice(0,5))
  const devices=await Promise.all((await j.names("devices")).map(id=>j.get<Device>("devices",id)))
  const targets=new Set(devices.filter(d=>d?.enabled).map(d=>d?.token)).size
  const enabled=p?.care_notifications_enabled===true
  const items=result.plants.filter(card=>card.tasks.length).map(card=>({plantId:card.id,path:"/plants/"+card.id,tasks:card.tasks}))
  return reply({dryRun:true,enabled,targets,zone,locale:p?.notification_locale??"ru",...time,
    ready:enabled&&targets>0&&time.ready&&items.length>0,cycle:"care:"+time.day,items:enabled?items:[]})
}
