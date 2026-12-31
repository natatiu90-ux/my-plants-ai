import type {Plant, PlantMilestone, PlantAnalysisRecord, PlantFollowUp, PlantHypothesisResolution, Room, HomeContext, SoilCheckResult} from "@/types/plant"
import {currentSoil} from "../current-soil"
import {visualPolicy} from "../recommendation-refresh"
import {homeFeed,homeRow,detailAction} from "../home-feed"
import {plantDisplayName} from "../plant-display"
import {addDays,toDateKey} from "../date-format"
import {projectMemory,chooseAnswer,conversationV4,type Memory,type Turn} from "../preview-memory"
import {calculateSoilCheckCareResolution,nextSoilCheckAfterWatering} from "../soil-care"
import type {HomeWeatherContext} from "../weather-context"
import {deriveRepeatedPhotoStatus} from "../plant-status-transition"
import {classifyPlantCheckinResult,nextFollowUpDate,nextReasonAfterPhotoCheck,effectivePhotoFollowUps,hasActiveRecoveryFollowUp} from "../plant-follow-ups"
import {selectPlantDetailAnalysisContext} from "../plant-analysis-context"

export type State={
  advice?:{ru:string;en:string}; zone?:string; plant:Plant; room?:Room; home?:HomeContext; baselineId?:string; photos:{id:string;path:string;mobile?:boolean;type?:string;at?:string}[]
  analyses:PlantAnalysisRecord[]; milestones:PlantMilestone[]; resolutions:PlantHypothesisResolution[]
  followUps:PlantFollowUp[]; events:{type:string;date:string;result?:string}[]
  memory?:Memory; revision:number; receipts:Record<string,string>
}
export class Conflict extends Error {}
export function facts(s:State,at:number){
  return (s.memory?.facts??[]).filter(f=>f.at<=at&&at-f.at<14*86400000).slice(-4)
}
export function context(s:State,at:number){
  const p=s.plant
  const fresh=p.lastSoilCheckedAt===toDateKey(calendar(new Date(at),s.zone))
  return {species:p.speciesName,scientific:p.scientificName,soil:fresh?p.lastSoilResult:null,checked:p.lastSoilCheckedAt,
    watered:p.lastWateredAt,light:s.room?.lightLevel,position:p.positionInRoom,
    events:s.events.slice(0,8),milestones:s.milestones.slice(0,6).map(m=>[m.type,m.eventDate]),
    previous:s.analyses[0]?.summary,plantMemory:facts(s,at)}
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
export function normalize(s:State){
  const events=s.events.filter(e=>e.type==="watered"||e.type==="soil_checked").map(e=>({
    type:e.type==="watered"?"watered" as const:"soil_checked" as const,id:"",plantId:s.plant.id,createdAt:e.date}))
  const result=currentSoil(s.plant,events,s.resolutions)
  return {...s,plant:result.plant!,resolutions:result.resolutions}
}
function evaluate(s:State,instant:Date){
  const now=calendar(instant,s.zone)
  const m=s.memory
  const projected=m&&{...m,at:+calendar(new Date(m.at),s.zone),answeredAt:m.answeredAt?+calendar(new Date(m.answeredAt),s.zone):undefined}
  const latest=s.analyses[0]
  const analysis=latest&&projectMemory(latest,projected,now.getTime())
  const followUps=effectivePhotoFollowUps(s.plant,s.followUps,s.analyses,s.milestones)
  return {analysis,followUps,now,row:homeRow({...s,followUps,analysis},now)}
}
export function detail(s:State,instant:Date){
  const {analysis,row,followUps,now}=evaluate(s,instant)
  const p=s.plant
  const selection=selectPlantDetailAnalysisContext({...s,followUps,now,secondaryDataReady:true,hypothesisResolutions:s.resolutions})
  const care=analysis&&conversationV4(analysis,"ru",now)
  const freshness=visualPolicy(selection.meaningfulAnalysis,now,selection.recoveryContext)
  const card={id:p.id,name:plantDisplayName(p,"Растение"),species:p.speciesName,homeId:p.homeId,
    coverId:s.photos[0]?.id??null,revision:s.revision,status:row.health.status,reason:row.health.reason,
    tasks:row.tasks,primaryAction:detailAction(row),nextPhoto:row.photo?.dueAt??null,nextSoil:p.nextCheckAt??null,
    recoveryActive:hasActiveRecoveryFollowUp(followUps)||selection.recoveryContext}
  return {card,soilAdvice:p.lastSoilCheckedAt===toDateKey(now)?s.advice:null,room:s.room?.name,position:p.positionInRoom,watered:p.lastWateredAt,soil:p.lastSoilResult,
    checked:p.lastSoilCheckedAt,freshness,summary:freshness==="history"||freshness==="stale"?null:selection.meaningfulAnalysis?.summary,care:care??null,events:s.events.slice(0,20)}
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
  const {row,followUps,now}=evaluate(s,instant)
  const day=toDateKey(now)
  const base={plantId:p.id,id,createdAt:stamp}
  if(action.kind==="soil-check"){
    const result=action.soil
    const plan=calculateSoilCheckCareResolution(p,result,s.milestones,s.resolutions,{room:s.room,weather,now})
    if(p.lastWateredAt===day&&plan.nextAction==="water")throw new Conflict("already_watered")
    s.advice=plan.message
    p.lastSoilCheckedAt=day
    p.lastSoilResult=result
    p.nextAction=plan.nextAction
    p.nextCheckAt=plan.nextCheckAt??undefined
    p.careScheduleStatus=plan.careScheduleStatus
    if(result!=="not_sure"){
      s.resolutions=s.resolutions.filter(r=>r.hypothesis!=="soil_condition")
      s.resolutions.unshift({...base,hypothesis:"soil_condition",status:result==="slightly_damp"?"ruled_out":"confirmed",
        userResult:result,evidenceSource:"soil_check",resolvedAt:stamp})
    }
    s.milestones.unshift({...base,type:"soil_checked",eventDate:day})
    s.events.unshift({type:"soil_checked",date:day,result})
  }else if(action.kind==="water"){
    if(!row.tasks.includes("water")||p.lastSoilResult!=="dry"||p.lastSoilCheckedAt!==day||p.lastWateredAt===day)throw new Conflict("check_soil_first")
    p.nextCheckAt=toDateKey(addDays(now,nextSoilCheckAfterWatering({plant:p,room:s.room,weather})))
    p.lastWateredAt=day
    p.lastSoilResult=undefined
    p.lastSoilCheckedAt=undefined
    s.resolutions=s.resolutions.filter(r=>r.hypothesis!=="soil_condition")
    s.advice=undefined
    p.nextAction=null
    p.careScheduleStatus="active"
    s.events.unshift({type:"watered",date:day})
  }else if(action.kind==="answers"){
    try{s.memory=chooseAnswer(s.analyses[0],s.memory,action.answer,at)}
    catch{throw new Conflict("invalid_or_expired_answer")}
    s.events.unshift({type:"answered",date:day})
  }else{
    const a=action.analysis,raw=a.rawResult
    if(a.plantId!==p.id||!raw)throw new Conflict("invalid_analysis")
    const result=classifyPlantCheckinResult(raw)
    const active=followUps.find(f=>f.status==="scheduled"||f.status==="due")??row.photo
    const reason=p.status==="needs_attention"&&(!active||active.reason==="stable")?"recovery_monitoring":active?.reason??"stable"
    const next=nextReasonAfterPhotoCheck(reason,raw,followUps,s.milestones,now)
    p.status=deriveRepeatedPhotoStatus({previousPlant:p,previousAnalysis:s.analyses[0],incomingCondition:a.condition,
      incomingRawResult:raw,followUps,milestones:s.milestones,now})
    const task={...base,taskType:"add_photo" as const,completedPhotoIds:action.photo?[action.photo.id]:[]}
    s.followUps=[{...task,id:id+"-next",status:"scheduled",reason:next,dueAt:nextFollowUpDate(next,result,now)},
      {...task,reason,result,status:"completed",dueAt:day,updatedAt:stamp},...followUps.filter(f=>f.id!==active?.id)]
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
    s.events.unshift({type:"photo_check",date:day,result})
  }
  s.revision++
  return s
}
