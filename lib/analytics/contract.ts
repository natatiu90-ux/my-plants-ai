// Pure, transport-free P0 contract. No SDK, persistent identifier or network call.
type Row=Record<string,unknown>
const object=(v:unknown):v is Row=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype
const exact=(v:Row,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k))
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const integer=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0
const one=(...values:string[])=>(v:unknown)=>typeof v==="string"&&values.includes(v)
const mode=one("initial_add_fast","plant_checkin","recommendation_refresh","initial_or_photo_analysis")
const durationMs=(v:unknown)=>integer(v)&&Number(v)<=3600000
const usage=(v:unknown)=>v===null||integer(v)
const source=one("camera","gallery","mixed")
const task=one("water","check_soil","add_photo","review")
const channel=one("organic","campaign","referral","unknown")
type Rules=Record<string,(v:unknown)=>boolean>
const client=(props:Rules,flow=true)=>({origin:"client",props,flow})
const server=(props:Rules,flow=true)=>({origin:"server",props,flow})
export const events={
  first_open:client({channel},false),
  session_started:client({},false),
  account_created:server({},false),
  home_viewed:client({},false),
  add_started:client({}),
  photos_selected:client({source,count:v=>integer(v)&&Number(v)>=1&&Number(v)<=3}),
  analysis_requested:client({mode}),
  analysis_finished:server({mode,durationMs,outcome:one("ok","invalid","timeout","pending","rate_limit","error","cancelled"),cacheHit:v=>typeof v==="boolean"}),
  ai_usage:server({mode,model:one("gpt-6.1-terra","other"),inputTokens:usage,outputTokens:usage,cachedInputTokens:usage,
    estimatedCostUsd:v=>v===null||(typeof v==="number"&&Number.isFinite(v)&&v>=0)}),
  analysis_viewed:client({mode}),
  species_corrected:client({}),
  plant_saved:server({method:one("ai","manual")}),
  task_opened:client({task}),
  soil_checked:server({result:one("dry","slightly_damp","very_wet","not_sure")}),
  watering_saved:server({method:one("direct","history")}),
  photo_check_saved:server({result:one("improved","stable","worse","unclear")}),
  recovery_started:server({}),
  recovery_ended:server({reason:one("confirmed","archived","manual")}),
  question_shown:client({}),
  question_answered:server({choice:one("selected","skipped")})
} as const

// 'trusted' is constructed by our backend, never deserialized from client JSON.
// actorId is a separate opaque analytics UUID, not auth.uid().
export function validateEvent(input:unknown,trusted:unknown){
  if(!object(trusted)||!exact(trusted,["actorId","origin","environment","consent","qa"])||
    trusted.consent!==true||trusted.qa!==false||!one("preview","production")(trusted.environment)||
    !(trusted.actorId===null||uuid(trusted.actorId)))return null
  if(!object(input)||!exact(input,["eventId","name","at","platform","flowId","props"])||
    !uuid(input.eventId)||typeof input.name!=="string"||!Object.prototype.hasOwnProperty.call(events,input.name)||
    !one("ios","android","web")(input.platform)||typeof input.at!=="string"||
    !Number.isFinite(Date.parse(input.at))||new Date(input.at).toISOString()!==input.at)return null
  const name=input.name as keyof typeof events
  const spec=events[name],p=input.props
  if(spec.origin!==trusted.origin||!object(p)||!exact(p,Object.keys(spec.props))||
    !Object.entries(spec.props).every(([key,check])=>check(p[key]))||
    !(spec.flow?uuid(input.flowId):input.flowId===null))return null
  if(!trusted.actorId&&!["first_open","session_started"].includes(name))return null
  if(name==="ai_usage"&&((p.cachedInputTokens!==null&&(p.inputTokens===null||Number(p.cachedInputTokens)>Number(p.inputTokens)))||
    (p.estimatedCostUsd!==null&&(p.model==="other"||p.inputTokens===null||p.outputTokens===null||p.cachedInputTokens===null))))return null
  return {version:1,environment:trusted.environment,actorId:trusted.actorId,eventId:input.eventId,name,
    at:input.at,platform:input.platform,flowId:input.flowId,props:{...p}}
}

type Event=NonNullable<ReturnType<typeof validateEvent>>
// UTC Monday, inclusive. Validated events only. Distinct signed-in people, not device or action counts.
export function weeklyCareUsers(rows:Event[],monday:string){
  const start=Date.parse(monday+"T00:00:00.000Z")
  if(!Number.isFinite(start)||new Date(start).toISOString().slice(0,10)!==monday||new Date(start).getUTCDay()!==1)throw Error("Expected UTC Monday")
  const users=new Set(),seen=new Set()
  for(const e of rows){
    const time=Date.parse(e.at)
    if(e.environment!=="production"||!e.actorId||time<start||time>=start+7*86400000||seen.has(e.eventId))continue
    seen.add(e.eventId)
    if((e.name==="soil_checked"&&e.props.result!=="not_sure")||
       (e.name==="watering_saved"&&e.props.method==="direct")||
       (e.name==="photo_check_saved"&&e.props.result!=="unclear"))users.add(e.actorId)
  }
  return users.size
}
