import {addDays,toDateKey} from './date-format'
import type {PlantAnalysisRecord, PlantHypothesis} from "@/types/plant"
import type {ConversationalCareState} from "./conversational-care"

export type Decision={status:string;summary:string;now:string;watch:string;days:number}
type Item={code:string;label:string;result:Decision;follow:boolean}
export type Turn={proof?:string;base:Decision;items:Item[];id?:string;q?:string;why?:string;guide?:string;photo?:string}
type Fact={question:string;answer:string;at:number;follow:boolean}
export type Memory={answeredAt?:number;analysis:string;at:number;turn:Turn;choice?:string;facts:Fact[]}
const day=86400000
const enabled=()=>process.env.NEXT_PUBLIC_CARE_V4==="1"
const key=(owner:string,plant:string)=>"plants.preview.v4."+JSON.stringify([owner,plant])
const history=Symbol("previous observations")
const marker=Symbol("preview memory")
type Source={id:string;plantId:string;createdAt:string}
function read(owner:string,plant:string,now:number):Memory|undefined {
  if(!enabled()||!owner||!plant)return
  try {
    const k=key(owner,plant)
    const m=JSON.parse(localStorage.getItem(k)||"null") as Memory|null
    if(!m)return
    if(!Number.isFinite(m.at)||now-m.at>=46*day||!Array.isArray(m.facts)||!Array.isArray(m.turn?.items)){
      localStorage.removeItem(k)
      return
    }
    return {...m,facts:m.facts.filter(f=>f.at<=now&&now-f.at<14*day).slice(-4)}
  } catch {return}
}
export function withoutTurn(raw:unknown){
  if(!raw||typeof raw!=="object"||!("previewCare" in raw))return raw
  const {previewCare,...clean}=raw
  return clean
}
export function remember(owner:string,a:Source,raw:unknown,now=Date.now()){
  if(!enabled()||!owner||!raw||typeof raw!=="object")return
  const data=raw as {previewCare?:Turn;checkinResult?:string}
  const turn=data.previewCare
  const at=Date.parse(a.createdAt)
  if(!turn||!Number.isFinite(at)||data.checkinResult==="unclear")return
  const previous=read(owner,a.plantId,now)
  if(previous&&(previous.analysis===a.id||previous.at>at))return
  const facts=previous?.facts??[]
  const duplicate=facts.some(f=>f.question===turn.q)
  const memory:Memory={analysis:a.id,at,turn,choice:duplicate?'skip':undefined,facts}
  try {localStorage.setItem(key(owner,a.plantId),JSON.stringify(memory))} catch { /* Optional in private mode */ }
}
// Symbol survives object spreads but never appears in JSON or repository writes.
export function project(owner:string,a:PlantAnalysisRecord,now=Date.now()){
  return projectMemory(a,read(owner,a.plantId,now),now)
}
export function projectMemory(a:PlantAnalysisRecord,m?:Memory,now=Date.now()){
  if(!m||now-m.at>=46*day)return a
  if(m.analysis===a.id)return {...a,[marker]:m}
  return Date.parse(a.createdAt)>=m.at ? {...a,[history]:m.facts} : a
}
function memory(a?:Source):Memory|undefined{
  return enabled()?(a as (Source & {[marker]?:Memory})|undefined)?.[marker]:undefined
}
export function contextV4(a?:Source){
  const m=memory(a)
  const facts=m?.facts??(enabled()?(a as (Source & {[history]?:Fact[]})|undefined)?.[history]:undefined)
  return facts?.length?{plantMemory:facts}:{}
}
const special=[["unsure","Не уверена"],["other","Другое"],["skip","Пропустить"]]
export function answerV4(owner:string,a:Source|undefined,payload:string,now=Date.now()){
  const m=a&&read(owner,a.plantId,now)
  const updated=chooseAnswer(a,m,payload,now)
  localStorage.setItem(key(owner,a!.plantId),JSON.stringify(updated))
}
export function chooseAnswer(a:Source|undefined,m:Memory|undefined,payload:string,now=Date.now()):Memory{
  if(!a||!m||m.analysis!==a.id||m.choice||!m.turn.id||!m.turn.q||now-m.at>=14*day)throw Error("Expired question")
  const item=m.turn.items.find(x=>payload===m.turn.id+":"+x.code)
  const code=item?.code??special.find(([k])=>payload===m.turn.id+":"+k)?.[0]
  if(!code)throw Error("Invalid choice")
  const facts=m.facts.slice()
  if(item)facts.push({question:m.turn.q,answer:item.label,at:now,follow:item.follow})
  return {...m,answeredAt:now,choice:code,facts:facts.slice(-4)}
}
function selected(m:Memory){return m.turn.items.find(x=>x.code===m.choice)?.result??m.turn.base}
export function visualPlan(a:Source|undefined,now:Date){
  const m=memory(a)
  if(!m||toDateKey(new Date(m.at))>toDateKey(now)||now.getTime()-m.at>=46*day)return
  const d=selected(m),start=new Date(m.answeredAt??m.at)
  const today=toDateKey(now),date=toDateKey(start)
  const due=d.days>0?toDateKey(addDays(start,d.days)):undefined
  const answered=m.turn.items.some(x=>x.code===m.choice)
  const pending=!!m.turn.q&&!m.choice&&now.getTime()-m.at<14*day
  const review=(!!d.now&&today===date)||(pending&&(!due||due>today))
  return {review,due,answered,status:d.status,at:m.at,overdue:!!due&&due<=today}
}
export function localSnapshot(owner:string,plant:string){return read(owner,plant,Date.now())}
export function mergeSnapshot(owner:string,plant:string,m:Memory){
  if(!enabled()||!owner||!m?.turn?.items)return
  const local=localSnapshot(owner,plant)
  if(local&&(local.at>m.at||(local.analysis===m.analysis&&local.choice&&!m.choice)))return
  localStorage.setItem(key(owner,plant),JSON.stringify(m))
}
export function escalation(a:Source|undefined,now:Date){
  const m=memory(a)
  if(!m||toDateKey(now)!==toDateKey(new Date(m.answeredAt??m.at)))return
  const d=selected(m)
  if(d.now&&(d.status==="action_needed"||d.status==="needs_attention"))return d.status
}
export function conversationV4(a:Source,locale:string,now=new Date()):ConversationalCareState|undefined{
  const m=memory(a)
  if(!m||locale!=="ru")return
  const t=m.turn,d=selected(m)
  const hint=m.choice==="unsure"?t.guide:m.choice==="other"?t.photo:""
  const question=now.getTime()-m.at<14*day&&!m.choice&&t.q&&t.id?{
    hypothesis:"preview_v4" as PlantHypothesis,question:t.q,reason:t.why||"",
    options:[...t.items.map(x=>[x.code,x.label]),...special].map(([code,label])=>({label,status:"unknown" as const,result:t.id+":"+code}))
  }:null
  const urgent=d.status==="needs_attention"||d.status==="action_needed"
  return {enabled:Boolean(question||m.choice||urgent),reason:question?"clarification_needed":"known_problem",question,
    goodNews:d.status==="healthy"?d.summary:null,concern:d.status==="healthy"?null:d.summary,
    caution:[hint,d.watch,d.days?"Сравни с фото от "+new Date(m.at).toLocaleDateString("ru-RU")+" к "+addDays(new Date(m.answeredAt??m.at),d.days).toLocaleDateString("ru-RU")+".":""].filter(Boolean).join(" ")||null,
    todayActions:d.now&&toDateKey(new Date(m.answeredAt??m.at))===toDateKey(now)?[d.now]:[],guidedAction:null}
}
