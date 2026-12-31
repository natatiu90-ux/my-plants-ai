import type {Plant, PlantMilestone, PlantAnalysisRecord, PlantFollowUp, PlantHypothesisResolution, Room, HomeContext, SoilCheckResult} from "@/types/plant"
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
  plant:Plant; room?:Room; home?:HomeContext; photos:{id:string;path:string}[]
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
  return {species:p.speciesName,scientific:p.scientificName,soil:p.lastSoilResult,checked:p.lastSoilCheckedAt,
    watered:p.lastWateredAt,light:s.room?.lightLevel,position:p.positionInRoom,
    events:s.events.slice(0,8),milestones:s.milestones.slice(0,6).map(m=>[m.type,m.eventDate]),
    previous:s.analyses[0]?.summary,plantMemory:facts(s,at)}
}
function evaluate(s:State,now:Date){
  const latest=s.analyses[0]
  const analysis=latest&&projectMemory(latest,s.memory,now.getTime())
  const followUps=effectivePhotoFollowUps(s.plant,s.followUps,s.analyses,s.milestones)
  return {analysis,followUps,row:homeRow({...s,followUps,analysis},now)}
}
export function detail(s:State,now:Date){
  const {analysis,row,followUps}=evaluate(s,now)
  const p=s.plant
  const selection=selectPlantDetailAnalysisContext({...s,followUps,now,secondaryDataReady:true,hypothesisResolutions:s.resolutions})
  const care=analysis&&conversationV4(analysis,"ru")
  const card={id:p.id,name:plantDisplayName(p,"Растение"),species:p.speciesName,homeId:p.homeId,
    coverId:s.photos[0]?.id??null,revision:s.revision,status:row.health.status,reason:row.health.reason,
    tasks:row.tasks,primaryAction:detailAction(row),nextPhoto:row.photo?.dueAt??null,nextSoil:p.nextCheckAt??null,
    recoveryActive:hasActiveRecoveryFollowUp(followUps)||selection.recoveryContext}
  return {card,room:s.room?.name,position:p.positionInRoom,watered:p.lastWateredAt,soil:p.lastSoilResult,
    checked:p.lastSoilCheckedAt,summary:selection.meaningfulAnalysis?.summary,care:care??null,events:s.events.slice(0,20)}
}
export function feed(states:State[],now:Date){
  const index=new Map(states.map(s=>[s.plant.id,s]))
  const {sorted,total,count}=homeFeed(states.map(s=>evaluate(s,now).row))
  return {total,count,plants:sorted.map(r=>detail(index.get(r.plant.id)!,now).card)}
}

export type Action={kind:"soil-check";soil:SoilCheckResult}|{kind:"water"}|{kind:"answers";answer:string}|
  {kind:"check-ins";analysis:PlantAnalysisRecord;turn?:Turn}
export function transition(input:State,action:Action,id:string,now:Date,weather?:HomeWeatherContext):State{
  const s=structuredClone(input),p=s.plant,day=toDateKey(now),stamp=now.toISOString(),at=now.getTime()
  const {row,followUps}=evaluate(s,now)
  const base={plantId:p.id,id,createdAt:stamp}
  if(action.kind==="soil-check"){
    const result=action.soil
    const plan=calculateSoilCheckCareResolution(p,result,s.milestones,s.resolutions,{room:s.room,weather,now})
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
    const active=followUps.find(f=>f.status==="scheduled")??row.photo
    const reason=active?.reason??(p.status==="needs_attention"?"recovery_monitoring":"stable")
    const next=nextReasonAfterPhotoCheck(reason,raw,followUps,s.milestones,now)
    p.status=deriveRepeatedPhotoStatus({previousPlant:p,previousAnalysis:s.analyses[0],incomingCondition:a.condition,
      incomingRawResult:raw,followUps,milestones:s.milestones,now})
    const task={...base,taskType:"add_photo" as const,completedPhotoIds:[]}
    s.followUps=[{...task,id:id+"-next",status:"scheduled",reason:next,dueAt:nextFollowUpDate(next,result,now)},
      {...task,reason,result,status:"completed",dueAt:day,updatedAt:stamp},...followUps.filter(f=>f.id!==active?.id)]
    const turn=action.turn
    if(turn&&result!=="unclear"){
      const prior=facts(s,at)
      s.memory={analysis:a.id,at,turn,facts:prior,choice:prior.some(f=>f.question===turn.q)?"skip":undefined}
    }
    s.analyses.unshift(a)
    s.events.unshift({type:"photo_check",date:day,result})
  }
  s.revision++
  return s
}
