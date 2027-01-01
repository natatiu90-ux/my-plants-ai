import type {State} from "./care"
import {currentSoil} from "../current-soil"
import {toDateKey} from "../date-format"
import {effectivePhotoFollowUps,isRecoveryFollowUpReason,reasonForMilestone} from "../plant-follow-ups"


const age=(day:string,iso:string)=>Math.round((Date.parse(day)-Date.parse(iso.slice(0,10)))/86400000)
export function soilView(s:State,day:string){
  const events=s.events.filter(e=>e.type==="watered"||e.type==="soil_checked").map(e=>({
    type:e.type==="watered"?"watered" as const:"soil_checked" as const,id:"",plantId:s.plant.id,createdAt:e.date}))
  // Events are newest first for ties. A backdated entry must not hide a later day.
  const latest=(type:string)=>s.events.filter(e=>e.type===type&&e.date.slice(0,10)<=day)
    .sort((a,b)=>b.date.slice(0,10).localeCompare(a.date.slice(0,10)))[0]
  const watered=latest("watered")?.date.slice(0,10)
  const reading=latest("soil_checked")
  const snapshot={...s.plant}
  if(watered&&watered>(snapshot.lastWateredAt??""))snapshot.lastWateredAt=watered
  const checked=snapshot.lastSoilCheckedAt
  const fromLog=reading&&(!checked||reading.date.slice(0,10)>=checked)
  const lastSoilCheck=fromLog&&reading.result?{date:reading.date.slice(0,10),result:reading.result}:
    checked?{date:checked,result:snapshot.lastSoilResult}:reading??null
  if(fromLog&&reading.result&&reading.result!==snapshot.lastSoilResult){
    snapshot.lastSoilResult=undefined
    snapshot.lastSoilCheckedAt=undefined
  }
  const result=currentSoil(snapshot,events,s.resolutions)
  const plant={...result.plant!}
  const adviceCurrent=plant.lastSoilCheckedAt===day&&Boolean(plant.lastSoilResult)
  const known=plant.lastSoilCheckedAt===day&&plant.lastSoilResult&&plant.lastSoilResult!=="not_sure"
  const resolutions=result.resolutions.filter(r=>r.hypothesis!=="soil_condition"||
    (known&&r.userResult===plant.lastSoilResult))
  if(!known){
    plant.lastSoilCheckedAt=undefined
    plant.lastSoilResult=undefined
  }
  if(plant.nextAction==="water"&&(!known||plant.lastSoilResult!=="dry"||plant.lastWateredAt===day)){
    plant.nextAction=plant.lastWateredAt===day?null:"check_soil"
  }
  return {plant,resolutions,lastSoilCheck,adviceCurrent}
}

export function evidence(s:State,now:Date){
  const day=toDateKey(now)
  const followUps=effectivePhotoFollowUps(s.plant,s.followUps,s.analyses,s.milestones)
  const recovery=followUps.filter(f=>f.taskType==="add_photo"&&isRecoveryFollowUpReason(f.reason)&&
    (f.status==="scheduled"||f.status==="due"))
  // A new task, soil check or inconclusive image cannot extend an old diagnosis.
  const reliable=s.analyses.filter(a=>a.plantId===s.plant.id&&a.rawResult?.checkinResult!=="unclear"&&
    a.rawResult?.photoComparison?.reliableComparison!==false)
  const observations=[...reliable.map(a=>a.createdAt),...s.milestones.filter(m=>m.plantId===s.plant.id&&
    reasonForMilestone(m.type)).map(m=>m.eventDate||m.createdAt)]
  const dates=(observations.length?observations:recovery.map(f=>f.createdAt)).map(d=>age(day,d)).filter(n=>Number.isFinite(n)&&n>=0)
  const days=dates.length?Math.min(...dates):Infinity
  const phase=!recovery.length?"none":days<=14?"active":days<=30?"check":days<=60?"uncertain":"archived"
  const latest=s.analyses[0]
  const older=latest?age(day,latest.createdAt):Infinity
  const recovering=recovery.length>0||s.plant.status==="needs_attention"
  const freshness=older<0||!Number.isFinite(older)||older>=90?"history":
    older>=(recovering?14:30)?"stale":older>=(recovering?8:15)?"dated":"fresh"
  const recent=latest&&age(day,latest.createdAt)>=0&&freshness!=="history"&&freshness!=="stale"&&reliable.includes(latest)?latest:undefined
  return {phase,recent,followUps,recovery,freshness}
}
