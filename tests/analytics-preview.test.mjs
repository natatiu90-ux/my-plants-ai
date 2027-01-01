import test from 'node:test'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {analysisUsage} from '../lib/ai-request-policy.ts'
process.env.VERCEL_ENV='preview'
process.env.VERCEL_GIT_COMMIT_REF='preview/analytics-p0'
// Always start offline, even when Vercel injects Preview credentials.
delete process.env.POSTHOG_PREVIEW_REGION
delete process.env.POSTHOG_PREVIEW_PROJECT_TOKEN
process.env.SUPABASE_SERVICE_ROLE_KEY='offline'
const objects=new Map()
let offline=false,reads=0
const storage={
 list:async(dir,{offset,limit})=>{
   const names=new Set([...objects.keys()].filter(k=>k.startsWith(dir+'/')).map(k=>k.slice(dir.length+1).split('/')[0]))
   return {data:[...names].sort().slice(offset,offset+limit).map(name=>({name}))}
 },
 download:async p=>({data:new Blob([objects.get(p)])}),
 upload:async(p,b,opt)=>{
   assert.equal(opt.upsert,false)
   if(objects.has(p))return {error:true}
   objects.set(p,b);return {}
 },
 remove:async paths=>{for(const p of paths)objects.delete(p);return {}}
}
globalThis.admin={storage:{getBucket:async b=>{
 assert.equal(b,process.env.VERCEL_ENV==='production'?'my-plants-production-ai-v1':'my-plants-preview-ai-v1')
 return {data:{public:offline}}
},from:()=>storage}}
globalThis.client={from(t){
 return {select(){return this},eq(k,v){if(k==='id')return this;assert.equal(k,'user_id');assert.equal(v,'owner');return this},
 maybeSingle(){return {data:{id:globalThis.savedPlant}}},gte(k,v){assert.equal(k,'created_at');assert.ok(Date.parse(v));return this},order(){return this},
 range(){
 reads++
 return {data:t==='plants'?[{id:'p'}]:t==='plant_analyses'?[{plant_id:'p',mode:'plant_checkin'}]:
 ['direct_water','baseline_history','manual_history'].map(source=>({plant_id:'p',type:'watered',source}))
 .concat([{plant_id:'p',type:'soil_checked',reading:'not_sure'},{plant_id:'p',type:'soil_checked',reading:'dry'}])}
 }}
}}
globalThis.analyticsJobs=[]
const stubs={'@vercel/functions':'export const waitUntil=job=>globalThis.analyticsJobs.push(job)','@/lib/supabase/server':'export const createSupabaseAdminClient=()=>globalThis.admin,getUserFromRequest=async req=>({id:req.headers.get("authorization").slice(7)})',
 '@supabase/supabase-js':'export const createClient=()=>globalThis.client'}
registerHooks({resolve(s,c,next){return Object.hasOwn(stubs,s)?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stubs[s])}:next(s,c)}})
const api=await import('../app/api/analytics/route.ts')
const {observe,record}=await import('../lib/analytics/preview.ts')
const url='https://example.test/api/analytics'
async function run(method='GET',owner='owner',body){
 const req=new Request(url,{method,headers:owner?{authorization:'Bearer '+owner}:{},body:JSON.stringify(body)})
 const r=await api[method](req)
 assert.equal(r.headers.get('cache-control'),'private, no-store')
 return [r.status,await r.json()]
}
const mode='initial_add_fast',model='gpt-6.1-terra'
const call={id:'private-response',model,usage:analysisUsage(model,{input_tokens:1000,output_tokens:100,input_tokens_details:{cached_tokens:200}})}
test('preview off by default, verified account required, no consent no persistence',async()=>{
 assert.equal((await run('GET',''))[0],401)
 assert.equal((await run('POST','owner',{consent:true}))[0],400)
 await record({owner:'owner',mode,call},200,Date.now())
 assert.deepEqual(await run(),[200,{enabled:false}])
 assert.equal(reads+objects.size,0)
})
test('actual response counted once even on parser failure, cache hit, pending and timeout separated',async()=>{
 const opt=()=>run('POST','owner',{consent:true,version:1})
 const [,who]=await opt()
 assert.equal((await opt())[1].since,who.since)
 const attempt={owner:'owner',mode,call}
 await record(attempt,200,0)
 await record(attempt,502,Date.now())
 await record(attempt,200,Date.now())
 await record({...attempt,hit:true},200,Date.now())
 await record({owner:'owner',mode,pending:true},429,Date.now())
 await record({owner:'owner',mode},504,Date.now())
 const [,r]=await run()
 assert.equal(r.ai.requests,5)
 assert.equal(r.ai.byMode[mode].providerResponses,1)
 assert.equal(r.ai.success,2)
 assert.equal(r.ai.pending,1)
 assert.equal(r.ai.unsuccessful,2)
 assert.equal(r.ai.cacheHits,1)
 assert.equal(r.ai.providerResponses,1)
 assert.equal(r.ai.knownCostUsd,0.00131)
 assert.deepEqual(r.care,{plantsAdded:1,directWaterings:1,photoChecks:1,soilChecks:1,unsureChecks:1})
 assert.doesNotMatch(JSON.stringify(r),/actorId|private-response|owner/)
 assert.deepEqual(await run('GET','other'),[200,{enabled:false}])
 assert.ok([...objects].every(([p,b])=>!p.includes('owner')&&!b.includes('private-response')&&!b.includes('actorId')))
})
test('P1 a paid response and the outcome share a single storage write',async()=>{
 const before=objects.size
 await record({owner:'owner',mode,call:{...call,id:'paid-even-if-invalid'}},502,Date.now())
 assert.equal(objects.size-before,1)
 const [,r]=await run()
 assert.equal(r.ai.knownCostUsd,0.00262)
 assert.equal(r.ai.providerResponses,2)
})
test('P1 uncertain provider billing stays distinct from a local rejection',async()=>{
 const before=(await run())[1].ai
 await record({owner:'owner',mode,providerStarted:true},504,Date.now())
 await record({owner:'owner',mode},400,Date.now())
 const [,r]=await run()
 assert.equal(r.ai.unconfirmedCalls,1)
 assert.equal(r.ai.estimatedTotalUsd,null)
 assert.equal(r.ai.knownCostUsd,before.knownCostUsd)
 assert.equal(r.ai.outcomes.invalid,1)
 assert.equal(r.ai.outcomes.timeout,2)
})
test('P1 slow storage runs after response and does not lose the event',async()=>{
 const original=storage.upload
 const before=objects.size
 let release,started
 const gate=new Promise(resolve=>{release=resolve})
 const uploading=new Promise(resolve=>{started=resolve})
 storage.upload=async(...args)=>{started();await gate;return original(...args)}
 try{
   const begin=performance.now()
   const r=await observe(new Request(url),async a=>{Object.assign(a,{owner:'owner',mode,hit:true});return new Response('ready')})
   console.log('Response before upload, ms:',Math.round(performance.now()-begin))
   assert.equal(await r.text(),'ready')
   assert.equal(globalThis.analyticsJobs.length,1)
   await uploading
   assert.equal(objects.size,before)
 }finally{
   release()
   await Promise.all(globalThis.analyticsJobs.splice(0))
   storage.upload=original
 }
 assert.equal(objects.size,before+1)
})
test('P1 retries one lost acknowledgement without double counting',async()=>{
 const original=storage.upload,paths=[]
 const before=(await run())[1].ai
 storage.upload=async(...args)=>{
   paths.push(args[0])
   const result=await original(...args)
   if(paths.length===1)throw Error('offline after commit')
   return result
 }
 try{
   await record({owner:'owner',mode,call:{...call,id:'retry-test'}},200,Date.now())
 }finally{storage.upload=original}
 assert.equal(paths.length,2)
 assert.equal(paths[0],paths[1])
 const after=(await run())[1].ai
 assert.equal(after.requests,before.requests+1)
 assert.equal(after.providerResponses,before.providerResponses+1)
})
test('P1 revocation during background retry prevents the second upload',async()=>{
 await run('POST','temp',{consent:true,version:1})
 const original=storage.upload,before=objects.size
 let uploads=0
 storage.upload=async()=>{
   uploads++
   await run('DELETE','temp')
   throw Error('offline')
 }
 try{
   await observe(new Request(url),async a=>{Object.assign(a,{owner:'temp',mode,call});return new Response('ok')})
   await Promise.all(globalThis.analyticsJobs.splice(0))
 }finally{storage.upload=original}
 assert.equal(uploads,1)
 assert.equal(objects.size,before-1)
})
test('P2 client consent, no forged server outcomes, explicit PostHog opt-in and ordered funnel',async()=>{
 const events=await import('../app/api/analytics/events/route.ts')
 const orig=globalThis.fetch,delivered=[]
 const flowId=randomUUID()
 const send=async(name,props,savedId)=>{
   const body={name,props,platform:'web',flowId,eventId:randomUUID(),at:new Date().toISOString(),savedId}
   return (await events.POST(new Request(url,{method:'POST',headers:{authorization:'Bearer owner'},body:JSON.stringify(body)}))).status
 }
 globalThis.fetch=async (target,init)=>{
   delivered.push({target,body:JSON.parse(init.body)})
   return new Response('ok')
 }
 try{
   assert.equal(await send('add_started',{}),403)
   await run('DELETE')
   const opt=posthog=>run('POST','owner',{version:2,consent:true,posthog})
   assert.equal((await opt(true))[0],409)
   process.env.POSTHOG_PREVIEW_REGION='eu'
   process.env.POSTHOG_PREVIEW_PROJECT_TOKEN='phc_offline'
   assert.equal((await opt(false))[0],200)
   assert.equal(await send('add_started',{}),204)
   assert.equal(delivered.length,0)
   await run('DELETE')
   await opt(true)
   assert.equal(await send('analysis_finished',{mode,durationMs:3,cacheHit:false,outcome:'ok'}),400)
   assert.equal(await send('add_started',{email:'private'}),400)
   assert.equal(await send('add_started',{}),204)
   assert.equal(await send('photos_selected',{source:'gallery',count:1}),204)
   for(let i=0;i<2;i++)assert.equal(await send('analysis_requested',{mode}),204)
   assert.equal(await send('analysis_viewed',{mode}),204)
   globalThis.savedPlant=randomUUID()
   assert.equal(await send('plant_saved',{method:'ai'},randomUUID()),404)
   assert.equal(await send('plant_saved',{method:'ai'},globalThis.savedPlant),204)
   assert.deepEqual((await run())[1].ai.product.steps,[1,1,1,1,1])
   assert.equal(delivered.length,6)
   assert.equal(delivered[0].target,'https://eu.i.posthog.com/i/v0/e/')
   assert.equal(delivered[0].body.properties.$process_person_profile,false)
   assert.ok(!JSON.stringify(delivered).includes(globalThis.savedPlant))
   process.env.POSTHOG_PREVIEW_REGION='us'
   await send('add_started',{})
   assert.equal(delivered.length,6)
 }finally{
   globalThis.fetch=orig
   delete process.env.POSTHOG_PREVIEW_REGION
   delete process.env.POSTHOG_PREVIEW_PROJECT_TOKEN
   await run('DELETE')
   await run('POST','owner',{consent:true,version:1})
 }
})
test('unknown cost, failed storage, opt-out and environment isolation',async()=>{
 await record({owner:'owner',mode,call:{model:'unknown',id:'another',usage:analysisUsage('other',null)}},200,Date.now())
 assert.equal((await run())[1].ai.unknownCost,1)
 offline=true
 const response=await observe(new Request(url),async a=>{Object.assign(a,{owner:'owner',mode,call});return new Response('ok')})
 assert.equal(await response.text(),'ok')
 await Promise.all(globalThis.analyticsJobs.splice(0))
 offline=false
 assert.deepEqual(await run('DELETE'),[200,{enabled:false}])
 assert.equal(objects.size,0)
 process.env.VERCEL_GIT_COMMIT_REF='other'
 assert.equal((await run())[0],404)
 await record({owner:'owner',mode,call},200,Date.now())
 assert.equal(objects.size,0)
})
test('production requires separate consent, token, storage and event scope',async()=>{
 process.env.VERCEL_ENV='preview'
 process.env.VERCEL_GIT_COMMIT_REF='preview/analytics-p0'
 process.env.POSTHOG_PREVIEW_REGION='eu'
 process.env.POSTHOG_PREVIEW_PROJECT_TOKEN='phc_offline'
 delete process.env.POSTHOG_PRODUCTION_REGION
 delete process.env.POSTHOG_PRODUCTION_PROJECT_TOKEN
 const opt=()=>run('POST','owner',{version:2,consent:true,posthog:true})
 assert.equal((await opt())[0],200)
 process.env.VERCEL_ENV='production'
 process.env.VERCEL_GIT_COMMIT_REF='main'
 assert.equal((await run())[1].enabled,false)
 assert.equal((await opt())[0],409)
 const old=globalThis.fetch,sent=[]
 globalThis.fetch=async (_,init)=>{sent.push(JSON.parse(init.body));return new Response('ok')}
 try{
   process.env.POSTHOG_PRODUCTION_REGION='eu'
   process.env.POSTHOG_PRODUCTION_PROJECT_TOKEN='phc_testprod'
   await record({owner:'owner',mode,call},200,Date.now())
   assert.equal(sent.length,0)
   assert.equal((await opt())[0],200)
   await record({owner:'owner',mode,call},200,Date.now())
   assert.equal(sent.length,1)
   assert.equal(sent[0].properties.environment,'production')
   assert.equal(sent[0].api_key,'phc_testprod')
   assert.equal(sent[0].event,'analysis_finished')
   assert.equal((await run())[1].ai.requests,1)
   await run('DELETE')
   process.env.VERCEL_ENV='preview'
   process.env.VERCEL_GIT_COMMIT_REF='preview/analytics-p0'
   assert.equal((await run())[1].enabled,true)
   await run('DELETE')
 }finally{globalThis.fetch=old}
})
