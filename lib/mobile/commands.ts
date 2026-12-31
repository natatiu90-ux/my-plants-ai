import {Conflict,transition,type Action,type State} from "./care"
import type {HomeWeatherContext} from "../weather-context"
export function validId(id:string){return /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)}
export function parseAction(kind:string,data:Record<string,unknown>):Exclude<Action,{kind:"check-ins"}>|null{
  if(kind==="water")return {kind}
  if(kind==="answers"&&typeof data.answer==="string"&&data.answer.length<=100)return {kind,answer:data.answer}
  const soil=data.soil
  if(kind==="soil-check"&&(soil==="dry"||soil==="slightly_damp"||soil==="very_wet"||soil==="not_sure"))return {kind,soil}
  return null
}
export async function execute(s:State,id:string,revision:number,fingerprint:string,now:Date,
    prepare:()=>Promise<{action:Action;weather?:HomeWeatherContext}>,commit:(next:State)=>Promise<void>){
  if(!validId(id))throw new Conflict("invalid_action_id")
  if(s.receipts[id]){
    if(s.receipts[id]!==fingerprint)throw new Conflict("action_id_reused")
    return s
  }
  if(revision!==s.revision)throw new Conflict("reload")
  const {action,weather}=await prepare()
  const next=transition(s,action,id,now,weather)
  next.receipts[id]=fingerprint
  await commit(next)
  return next
}
