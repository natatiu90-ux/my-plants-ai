// Private Preview experiment. No HTTP handler or writes to the app database.
// Run --check offline, --probe for a synthetic vision test, or --live on pinned cases.
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { performance } from 'node:perf_hooks';
const env = process.env;
const read = file => readFileSync(file, 'utf8');
const src = read('app/api/analyze-plant/route.ts');
function part(start,end) {
  const pos=src.indexOf(start),stop=src.indexOf(end,pos);
  if(pos<0||stop<0) throw Error('Analysis contract changed');
  return src.slice(pos,stop);
}
// Take the actual schema and text from the same commit, never execute stored user input.
const defs=stripTypeScriptTypes(part('const localizedStringSchema =','function traceEvent')+part('const schema =','const compactClarificationQuestionSchema'));
const {speciesProfilesPromptContext}=await import('../lib/species-profiles.ts');
const {RECOMMENDATION_PROMPT_VERSION}=await import('../lib/recommendation-version.ts');
const {resolvePlantAnalysisConfig}=await import('../lib/plant-analysis-openai-config.ts');
const config=resolvePlantAnalysisConfig(env);
const build=new Function('speciesProfilesPromptContext','RECOMMENDATION_PROMPT_VERSION','sample',
  defs+ `
  const {currentCommonName,currentScientificName,recentCareEvents,photoTypes}=sample;
  const currentDetectedSpecies=currentScientificName||currentCommonName;
  const locale="ru", analysisMode="initial_or_photo_analysis", isInitialAddFast=false,
    isPlantCheckin=false,isTextOnlyRefresh=false,photoSources=["gallery"],currentLightCondition="",
    environmentContext="",previousAnalysis="",userProvidedSpecies="",optimizedImages=[];
  `+part('const inputContent = [','traceEvent(trace, "prepare_openai_payload_completed"')+
  'return {schema, prompt:inputContent[0].text};');
const contract=sample=>build(speciesProfilesPromptContext,RECOMMENDATION_PROMPT_VERSION,sample);
const test=contract({currentCommonName:"Croton",currentScientificName:"Codiaeum variegatum",recentCareEvents:"{}",photoTypes:["general"]});
const limit=Math.min(6000,Number(env.OPENAI_MAX_OUTPUT_TOKENS)||6000);
function valid(v,s) {
  const type=v===null?'null':Array.isArray(v)?'array':typeof v;
  if(s.type&&![s.type].flat().includes(type))return false;
  if(s.enum&&!s.enum.includes(v))return false;
  if(type==='object')return (s.required??[]).every(k=>Object.hasOwn(v,k))&&Object.entries(v).every(([k,x])=>s.properties?.[k]?valid(x,s.properties[k]):s.additionalProperties!==false);
  if(type==='array')return v.length<=(s.maxItems??Infinity)&&v.length>=(s.minItems??0)&&v.every(x=>valid(x,s.items));
  return type!=='number'||(v>=(s.minimum??-Infinity)&&v<=(s.maximum??Infinity));
}
const gatewayModel="deepseek/deepseek-v4.1-flash-1214";
function request(kind,prompt,schema,image) {
  const gateway=kind==='gateway';
  const base=gateway?'https://ai-gateway.vercel.sh/v1':kind==='direct'?'https://api.deepseek.com':'https://api.openai.com/v1';
  const key=gateway?env.VERCEL_OIDC_TOKEN:kind==='direct'?env.DEEPSEEK_API_KEY:env.OPENAI_API_KEY;
  const model=gateway?gatewayModel:kind==='direct'?'deepseek-flash':config.model;
  const format={type:'json_schema',...schema};
  const body=gateway?{
    model,max_tokens:limit,reasoning_effort:'low',
    messages:[{role:'user',content:[{type:'text',text:prompt},{type:'image_url',image_url:{url:image}}]}],
    response_format:{type:'json_schema',json_schema:schema},
    providerOptions:{gateway:{only:['deepseek']}}
  }:{
    model,store:false,max_output_tokens:limit,
    input:[{role:'user',content:[{type:'input_text',text:prompt},{type:'input_image',image_url:image}]}],
    reasoning:{effort:kind==='openai'?config.reasoningEffort:'none'},
    text:{format,...(kind==='openai'?{verbosity:config.responseVerbosity}:{})}
  };
  return {url:base+(gateway?'/chat/completions':'/responses'),key,body};
}
function cost(kind,u,now) {
  const i=u.input_tokens??u.prompt_tokens,o=u.output_tokens??u.completion_tokens;
  if(!Number.isFinite(i)||!Number.isFinite(o))return {estimatedUSD:null};
  const c=u.input_tokens_details?.cached_tokens??u.prompt_tokens_details?.cached_tokens??u.prompt_cache_hit_tokens??0;
  const h=now.getUTCHours(),peak=now.getUTCDay()%6!==0&&((h>=1&&h<4)||(h>=6&&h<10));
  const price=kind==='openai'?(i-c)+c*.05+o*5:((i-c)*.15+c*.003+o*.6)*(peak?2:1);
  return {i,o,c,estimatedUSD:price/1e6,reportedUSD:u.cost??null};
}
async function call(kind,sample,image) {
  const {url,key,body}=request(kind,sample.prompt,sample.schema,image);
  if(!key)return {kind,error:'no_credentials'};
  const now=new Date(),start=performance.now();
  const elapsed=()=>Math.round(performance.now()-start);
  try{
    const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(90000)});
    const json=await r.json();
    const meta={kind,http:r.status,ms:elapsed(),...cost(kind,json.usage??{},now)};
    if(!r.ok)return {...meta,error:'api_error',code:String(json.error?.code??'').replace(/[^a-zA-Z0-9._]/g,'').slice(0,45),param:String(json.error?.param??'').replace(/[^a-zA-Z0-9._]/g,'').slice(0,55)};
    const value=json.choices?.[0]?.message?.content??json.output?.flatMap(m=>m.content??[]).find(c=>c.type==='output_text')?.text;
    let a;try{a=JSON.parse(value)}catch{return {...meta,error:'invalid_json',length:value?.length,finish:json.status,reason:json.incomplete_details?.reason}}
    if(!valid(a,sample.schema.schema)){
      const props=sample.schema.schema.properties;
      const bad=Object.keys(props).filter(k=>!Object.hasOwn(a,k)||!valid(a[k],props[k]));
      const sub=Object.keys(props.aboutSpecies?.properties||{}).filter(k=>!Object.hasOwn(a.aboutSpecies||{},k)||!valid(a.aboutSpecies[k],props.aboutSpecies.properties[k]));
      return {...meta,error:'schema',bad,sub,answer:bad.some(k=>['summary','visibleObservations','careRightNow','plantStatus','nextAction'].includes(k))?undefined:a};
    }
    return {...meta,ok:true,model:json.model,provider:json.provider,answer:a};
  }catch(e){return {kind,error:e.name==='TimeoutError'?'timeout':'transport',ms:elapsed()}}
}
function check(){
  if(!test.prompt.includes('Codiaeum variegatum')||!test.schema.schema.required.includes('careRightNow'))throw Error('Missing context');
  for(const kind of ['openai','direct','gateway']){
    const {body}=request(kind,test.prompt,test.schema,'data:image/jpeg;base64,AA==');
    if(!JSON.stringify(body).includes(JSON.stringify(test.prompt)))throw Error('Prompt differs');
  }
  if(valid({},test.schema.schema)||cost('openai',{input_tokens:20000,output_tokens:4000},new Date()).estimatedUSD!==.04)throw Error('Metric check failed');
  console.log('PLANT_BENCH contract OK',test.prompt.length,config.model);
}
check();
const mode=process.argv[2];
if(!['--probe','--live'].includes(mode))process.exit(0);
if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='preview/deepseek-comparison')throw Error('Preview only');
if(!env.DEEPSEEK_API_KEY)throw Error('Missing Preview key');
const kind='direct';
const sharp=(await import('sharp')).default;
const encode=bytes=>'data:image/jpeg;base64,'+bytes.toString('base64');
if(mode==='--live' && JSON.parse(env.PLANT_BENCH_CASES??'{}').sha!==env.VERCEL_GIT_COMMIT_SHA) process.exit(0);
const probe=await call(kind,{prompt:'What is the solid color? Return its English name.',schema:{name:'color_test',strict:true,schema:{type:'object',properties:{color:{type:'string'}},required:['color'],additionalProperties:false}}},encode(await sharp({create:{width:160,height:160,channels:3,background:'#ff0000'}}).jpeg().toBuffer()));
console.log('PLANT_BENCH probe',JSON.stringify(probe));
if(!probe.ok||!probe.answer.color.toLowerCase().includes('red')||mode!=='--live')process.exit(0);

async function live(){
  const cfg=JSON.parse(env.PLANT_BENCH_CASES??'{}');
  if(!cfg.owner||!Array.isArray(cfg.ids)||cfg.ids.length!==10||!(cfg.expires>Date.now())||cfg.sha!==env.VERCEL_GIT_COMMIT_SHA)throw Error('config');
  if(!env.OPENAI_API_KEY||config.model!=='gpt-6.1-terra')throw Error('baseline');
  const {createClient}=await import('@supabase/supabase-js');
  const db=createClient(env.NEXT_PUBLIC_SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:photos}=await db.from('plant_photos').select('id,plant_id,storage_path,photo_type,captured_at,created_at').eq('user_id',cfg.owner).in('id',cfg.ids);
  if(photos?.length!==10||new Set(photos.map(f=>f.plant_id)).size!==10)throw Error('fixtures');
  const {data:plants}=await db.from('plants').select('id,species_name,scientific_name').eq('user_id',cfg.owner).in('id',photos.map(f=>f.plant_id));
  if(plants?.length!==10)throw Error('plants');
  async function pair(i){
    const f=photos.find(x=>x.id===cfg.ids[i]),p=plants.find(x=>x.id===f.plant_id);
    if(!p||!f.storage_path.startsWith(cfg.owner+'/')||f.storage_path.includes('..'))throw Error('path');
    const at=f.captured_at||f.created_at,date=at.slice(0,10);
    const {data:care}=await db.from('plant_milestones').select('type,event_date').eq('user_id',cfg.owner).eq('plant_id',p.id).lte('created_at',at).lte('event_date',date).order('event_date',{ascending:false}).limit(6);
    if(!care)throw Error('history');
    const {data:blob}=await db.storage.from('plant-photos').download(f.storage_path);
    if(!blob||blob.size>10485760)throw Error('photo');
    const photo=encode(await sharp(Buffer.from(await blob.arrayBuffer())).rotate().resize(1200,1200,{fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer());
    const sample=contract({currentCommonName:p.species_name,currentScientificName:p.scientific_name,recentCareEvents:JSON.stringify({today:date,currentSoil:null,milestones:care}),photoTypes:[f.photo_type]});
    const rows=await Promise.all((i===0?[kind]:i%2?[kind,'openai']:['openai',kind]).map(k=>call(k,sample,photo)));
    for(const {answer,...meta} of rows){
      // Report bounded, anonymous plant advice only, no account labels, photos or paths.
      const snippet=t=>String(t??'').replace(/https?:\S+|\S+@\S+|[\da-f-]{24,}/gi,'…').slice(0,160);
      console.log('PLANT_BENCH result '+JSON.stringify({index:i,...meta,...(answer?{status:answer.plantStatus,action:answer.nextAction,summary:snippet(answer.summary?.ru),seen:answer.visibleObservations.slice(0,2).map(o=>snippet(o.ru)),advice:answer.careRightNow.slice(0,2).map(o=>snippet(o.action?.ru))}:{})}));
    }
    return rows.every(r=>r.ok||r.answer);
  }
  // A single real pair validates both schema implementations before the remaining calls.
  await pair(0);
  for(let i=1;i<10;i+=2){
    const ok=await Promise.all([i,i+1].filter(j=>j<10).map(pair));
    if(!ok.some(Boolean)&&i>=3)break;
  }
}
await live().catch(e=>{console.log('PLANT_BENCH stopped', ['config','baseline','fixtures','plants','path','history','photo'].includes(e.message)?e.message:'unexpected');process.exitCode=1});
