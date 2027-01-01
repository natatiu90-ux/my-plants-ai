import type {Plant, PlantMilestone, PlantAnalysisRecord, PlantFollowUp, PlantHypothesisResolution, Room, HomeContext, SoilCheckResult} from "@/types/plant"
import {soilView,evidence} from "./policy"

import {homeFeed,homeRow,detailAction} from "../home-feed"
import {plantDisplayName} from "../plant-display"
import {addDays,toDateKey} from "../date-format"
import {projectMemory,chooseAnswer,conversationV4,type Memory,type Turn} from "../preview-memory"
import {calculateSoilCheckCareResolution,nextSoilCheckAfterWatering} from "../soil-care"
import type {HomeWeatherContext} from "../weather-context"
import {deriveRepeatedPhotoStatus} from "../plant-status-transition"
import {classifyPlantCheckinResult,nextFollowUpDate,nextReasonAfterPhotoCheck,hasActiveRecoveryFollowUp} from "../plant-follow-ups"
import {selectPlantDetailAnalysisContext} from "../plant-analysis-context"

export type State={
  advice?:{ru:string;en:string}; zone?:string; plant:Plant; room?:Room; home?:HomeContext; baselineId?:string; photos:{id:string;path:string;mobile?:boolean;type?:string;at?:string}[]
  analyses:PlantAnalysisRecord[]; milestones:PlantMilestone[]; resolutions:PlantHypothesisResolution[]
  followUps:PlantFollowUp[]; events:{type:string;date:string;result?:string;id?:string;milestoneId?:string;recordedAt?:string;photoId?:string}[]
  memory?:Memory; revision:number; receipts:Record<string,string>
}
const compactEvent=({type,date,result}:State["events"][number])=>({type,date,result})
export class Conflict extends Error {}
export function facts(s:State,at:number){
  return (s.memory?.facts??[]).filter(f=>f.at<=at&&at-f.at<14*86400000).slice(-4)
}
export function context(s:State,at:number){
  const now=calendar(new Date(at),s.zone),day=toDateKey(now)
  const {plant:p}=soilView(s,day)
  const {phase,recent}=evidence(s,now)
  const cutoff=toDateKey(addDays(now,-14))
  return {species:p.speciesName,scientific:p.scientificName,soil:p.lastSoilResult??null,checked:p.lastSoilCheckedAt,
    watered:p.lastWateredAt,light:s.room?.lightLevel,position:p.positionInRoom,
    events:s.events.filter(e=>e.date>=cutoff&&e.date<=day).slice(0,8).map(compactEvent),
    milestones:s.milestones.filter(m=>m.eventDate&&m.eventDate>=cutoff&&m.eventDate<=day).slice(0,6).map(m=>[m.type,m.eventDate]),
    previous:recent?.summary,recent,phase,plantMemory:facts(s,at)}
}
// Use local calendar fields for the shared web rules. Keep stored instants UTC.
export function calendar(instant:Date,zone?:string){
  if(!zone)return instant
  try{
    const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"})
    const parts=Object.fromEntries(fmt.formatToParts(instant).map(x=>[x.type,Number(x.value)]))
    return new Date(parts.year,parts.month-1,parts.day,parts.hour,parts.minute,parts.second)
  }catch{return instant}
}
function evaluate(s:State,instant:Date){
  const now=calendar(instant,s.zone)
  const {phase,recent,followUps,freshness}=evidence(s,now)
  const m=s.memory
  const projected=m&&m.at<=+instant?{...m,at:+calendar(new Date(m.at),s.zone),answeredAt:m.answeredAt?+calendar(new Date(m.answeredAt),s.zone):undefined}:undefined
  const analysis=recent&&projectMemory(recent,projected,now.getTime())
  const {plant,resolutions,lastSoilCheck,adviceCurrent}=soilView(s,toDateKey(now))
  const row=homeRow({...s,plant,resolutions,followUps,analysis},now)
  const reevaluate=phase==="uncertain"||phase==="archived"||(!recent&&s.analyses.length>0&&phase==="none"&&freshness==="history")
  if(reevaluate&&row.health.status!=="action_needed"&&row.health.status!=="needs_attention"){
    row.health={...row.health,status:"watch",reason:"visual_update_needed"}
  }
  if((reevaluate||phase==="check")&&!row.tasks.includes("add_photo")){
    row.tasks.push("add_photo")
    if(row.priority===3)row.priority=2
    if(row.tasks.length===1)row.orderDate=toDateKey(now)
  }
  return {analysis,followUps,now,row,phase,freshness,plant,resolutions,lastSoilCheck,adviceCurrent}
}
export function detail(s:State,instant:Date){
  const {analysis,row,followUps,now,phase,freshness,plant:p,resolutions,lastSoilCheck,adviceCurrent}=evaluate(s,instant)
  const selection=selectPlantDetailAnalysisContext({...s,plant:p,followUps,now,secondaryDataReady:true,hypothesisResolutions:resolutions})
  const care=analysis&&conversationV4(analysis,"ru",now)
  const card={id:p.id,name:plantDisplayName(p,"Растение"),species:p.speciesName,homeId:p.homeId,
    coverId:s.photos[0]?.id??null,revision:s.revision,status:row.health.status,reason:row.health.reason,
    tasks:row.tasks,primaryAction:detailAction(row),nextPhoto:row.tasks.includes("add_photo")&&(!row.photo||row.photo.dueAt>toDateKey(now)||phase==="archived")?toDateKey(now):row.photo?.dueAt??null,nextSoil:p.nextCheckAt??null,
    recoveryPhase:phase,recoveryActive:phase!=="archived"&&(hasActiveRecoveryFollowUp(followUps)||selection.recoveryContext)}
  return {card,lastSoilCheck,soilAdvice:adviceCurrent?s.advice??null:null,room:s.room?.name,position:p.positionInRoom,watered:p.lastWateredAt,soil:p.lastSoilResult??null,
    checked:p.lastSoilCheckedAt,freshness,summary:analysis?.summary??null,care:care??null,events:s.events.slice(0,20).map(compactEvent)}
}
export function feed(states:State[],now:Date){
  const index=new Map(states.map(s=>[s.plant.id,s]))
  const {sorted,total,count}=homeFeed(states.map(s=>evaluate(s,now).row))
  return {total,count,plants:sorted.map(r=>detail(index.get(r.plant.id)!,now).card)}
}

export type Action={kind:"soil-check";soil:SoilCheckResult}|{kind:"water"}|{kind:"answers";answer:string}|
  {kind:"check-ins";analysis:PlantAnalysisRecord;turn?:Turn;photo?:State["photos"][number]}
export function transition(input:State,action:Action,id:string,instant:Date,weather?:HomeWeatherContext):State{
  const s=structuredClone(input),p=s.plant,stamp=instant.toISOString(),at=instant.getTime()
  const {row,followUps,now,phase,analysis,resolutions,plant:effective}=evaluate(s,instant)
  const day=toDateKey(now)
  const base={plantId:p.id,id,createdAt:stamp}
  if(action.kind==="soil-check"){
    const result=action.soil
    const plan=calculateSoilCheckCareResolution(effective,result,s.milestones,resolutions,{room:s.room,weather,now})
    if(effective.lastWateredAt===day&&plan.nextAction==="water")throw new Conflict("already_watered")
    s.advice=plan.message
    p.lastSoilCheckedAt=day
    p.lastSoilResult=result
    p.nextAction=plan.nextAction
    p.nextCheckAt=plan.nextCheckAt??undefined
    p.careScheduleStatus=plan.careScheduleStatus
    s.resolutions=s.resolutions.filter(r=>r.hypothesis!=="soil_condition")
    if(result!=="not_sure"){
      s.resolutions.unshift({...base,hypothesis:"soil_condition",status:result==="slightly_damp"?"ruled_out":"confirmed",
        userResult:result,evidenceSource:"soil_check",resolvedAt:stamp})
    }
    s.milestones.unshift({...base,type:"soil_checked",eventDate:day})
    s.events.unshift({recordedAt:stamp,type:"soil_checked",date:day,result})
  }else if(action.kind==="water"){
    if(!row.tasks.includes("water")||effective.lastSoilResult!=="dry"||effective.lastSoilCheckedAt!==day||effective.lastWateredAt===day)throw new Conflict("check_soil_first")
    p.nextCheckAt=toDateKey(addDays(now,nextSoilCheckAfterWatering({plant:p,room:s.room,weather})))
    p.lastWateredAt=day
    p.lastSoilResult=undefined
    p.lastSoilCheckedAt=undefined
    s.resolutions=s.resolutions.filter(r=>r.hypothesis!=="soil_condition")
    s.advice=undefined
    p.nextAction=null
    p.careScheduleStatus="active"
    s.events.unshift({recordedAt:stamp,type:"watered",date:day})
  }else if(action.kind==="answers"){
    try{s.memory=chooseAnswer(analysis,s.memory,action.answer,at)}
    catch{throw new Conflict("invalid_or_expired_answer")}
    s.events.unshift({recordedAt:stamp,type:"answered",date:day})
  }else{
    const a=action.analysis,raw=a.rawResult
    if(a.plantId!==p.id||!raw)throw new Conflict("invalid_analysis")
    const result=classifyPlantCheckinResult(raw)
    const pending=(f:State["followUps"][number])=>f.taskType==="add_photo"&&(f.status==="scheduled"||f.status==="due")
    const active=followUps.filter(pending).sort((a,b)=>a.dueAt.localeCompare(b.dueAt))[0]??row.photo
    const remaining=followUps.filter(f=>f.id!==active?.id).map(f=>
      pending(f)&&active&&f.reason===active.reason&&f.dueAt.slice(0,10)===active.dueAt.slice(0,10)
        ?{...f,status:"skipped" as const}:f)
    const reset=phase==="archived"
    const priorChecks=reset?[]:followUps
    const reason=reset?"stable":p.status==="needs_attention"&&(!active||active.reason==="stable")?"recovery_monitoring":active?.reason??"stable"
    const next=nextReasonAfterPhotoCheck(reason,raw,priorChecks,s.milestones,now)
    p.status=deriveRepeatedPhotoStatus({previousPlant:p,previousAnalysis:analysis,incomingCondition:a.condition,
      incomingRawResult:raw,followUps:priorChecks,milestones:s.milestones,now})
    const task={...base,taskType:"add_photo" as const,completedPhotoIds:action.photo?[action.photo.id]:[]}
    if(reset&&result==="unclear"&&p.status!=="needs_attention")p.status="check_soon"
    s.followUps=[{...task,id:id+"-next",status:"scheduled",reason:next,dueAt:nextFollowUpDate(next,result,now)},
      {...task,reason,result,status:"completed",dueAt:day,updatedAt:stamp},...remaining,...(reset&&active?[{...active,status:"skipped" as const}]:[])]
    if(action.photo){
      s.photos.splice(1,0,action.photo)
      if(result!=="unclear")s.baselineId=action.photo.id
    }
    const turn=action.turn
    if(turn&&result!=="unclear"){
      const prior=facts(s,at)
      s.memory={analysis:a.id,at,turn,facts:prior,choice:prior.some(f=>f.question===turn.q)?"skip":undefined}
    }
    s.analyses.unshift({...a,createdAt:day,recordedAt:stamp})
    s.events.unshift({recordedAt:stamp,type:"photo_check",photoId:action.photo?.id,date:day,result})
  }
  s.revision++
  return s
}
