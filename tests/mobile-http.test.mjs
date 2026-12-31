import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {randomUUID} from 'node:crypto'
import {signTurn} from '../lib/preview-memory-server.ts'
process.env.VERCEL_ENV='preview'
process.env.VERCEL_GIT_COMMIT_REF='preview/mobile-care-p0'
process.env.SUPABASE_SERVICE_ROLE_KEY='offline'
process.env.NEXT_PUBLIC_CARE_V4='1'
const id=randomUUID(),owner=randomUUID(),objects=new Map()
let calls=0,initial=0,enabled=true
const homeId=randomUUID(),roomId=randomUUID()
const store={
 list:async dir=>({data:[...objects.keys()].filter(k=>k.startsWith(dir+'/')).sort().reverse().map(k=>({name:k.split('/').pop()}))}),
 download:async path=>({data:path.startsWith(owner+'/')?new Blob(['baseline'],{type:'image/jpeg'}):new Blob([objects.get(path)])}),
 createSignedUrl:async()=>({data:{signedUrl:'https://example.test/cover'}}),
 upload:async(path,data,opt)=>{assert.ok(path.startsWith("mobile-p0/"));if(!opt.upsert&&objects.has(path))return {error:true};objects.set(path,data);return {}}
}
const db={storage:{getBucket:async()=>({data:{public:false}}),from:()=>store},from(table){
 const filters={}
 return {select(){return this},eq(k,v){filters[k]=v;return this},order(){return this},
 maybeSingle(){return {data:{timezone:'Asia/Nicosia',care_notifications_enabled:enabled}}},range(){
 assert.equal(filters.user_id,owner)
 if(table==='rooms')return {data:[{id:roomId,home_id:homeId,name:'Зал'}]}
 if(table==='homes')return {data:[{id:homeId,name:'Дом'}]}
 const plant={id,home_name:'Марта',species_name:'Croton',status:'healthy',next_action:'check_soil',care_schedule_status:'active'}
 if(table==='plants')return {data:filters.id&&filters.id!==id?[]:[plant]}
 if(table==='plant_photos')return {data:[{id:'p',plant_id:id,storage_path:owner+'/'+id+'/p.jpg',is_cover:true}]}
 return {data:[]}
 }}
}}
globalThis.offlineDB=db
globalThis.offlineOwner=owner
globalThis.offlineAnalyze=async req=>{
 const f=await req.formData()
 if(f.get('analysisMode')==='initial_add_fast'){
   initial++
   return Response.json({analysis:{commonName:{ru:'Кротон'},condition:'healthy',summary:{ru:'Листья держат форму'}}})
 }
 if(JSON.parse(f.get('previousAnalysis')).species==='Кротон'){
   const [current,baseline]=await Promise.all(f.getAll('photos').map(f=>f.text()))
   assert.equal(baseline,current==='first'?'original':'first')
   return Response.json({analysis:{condition:'healthy',photoComparison:{reliableComparison:current!=='blur'}}})
 }
 assert.equal(f.getAll('photos').length,2)
 const prev=JSON.parse(f.get('previousAnalysis'))
 assert.equal(prev.species,'Croton')
 assert.equal(prev.plantMemory.length,calls++)
 const d={status:'watch',summary:'Пятно',now:'',watch:'Следи за краем',days:2}
 const turn=signTurn(owner,{base:d,q:'Пятно растёт?',id:randomUUID(),items:[{code:'o0',label:'Нет',result:d,follow:false}]})
 return Response.json({analysis:{condition:'healthy',photoComparison:{reliableComparison:true},previewCare:turn}})
}
const stubs={
 '@/lib/mobile/image':'export const jpeg=async f=>f.type==="image/jpeg"?f:null',
 '@supabase/supabase-js':'export const createClient=()=>globalThis.offlineDB',
 '@/lib/supabase/server':'export const createSupabaseAdminClient=()=>globalThis.offlineDB,getUserFromRequest=async()=>({id:globalThis.offlineOwner})',
 '../../analyze-plant/route':'export const POST=globalThis.offlineAnalyze'
}
registerHooks({resolve(s,c,next){return Object.hasOwn(stubs,s)?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stubs[s])}:next(s,c)}})
const api=await import('../app/api/v1/[...path]/route.ts')
async function run(path,body,auth=true){
 const headers=auth?{authorization:'Bearer offline'}:{}
 const method=body?'POST':'GET'
 const req=new Request('https://example.test/api/v1/'+path,{method,headers,body:body instanceof FormData?body:JSON.stringify(body)})
 const res=await api[method](req,{params:{path:path.split('/')}})
 return [res.status,await res.json()]
}
const plant='plants/'+id
test('HTTP auth, ownership and unknown paths',async()=>{
 assert.equal((await run('home',undefined,false))[0],401)
 assert.equal((await run('plants/'+randomUUID()))[0],404)
 assert.equal((await run('wrong'))[0],404)
})
test('HTTP care persists across calls without SQL writes',async()=>{
 const [status,home]=await run('home')
 assert.equal(status,200)
 assert.equal(home.plants[0].primaryAction,'check_soil')
 const soil={soil:'dry',revision:0,actionId:randomUUID()}
 const check=await run(plant+'/soil-check',soil)
 assert.equal(check[1].card.primaryAction,'water')
 assert.equal((await run(plant+'/soil-check',soil))[1].replayed,true)
 assert.equal((await run(plant+'/water',{revision:0,actionId:randomUUID()}))[0],409)
 const [,watered]=await run(plant+'/water',{revision:1,actionId:randomUUID()})
 assert.equal(watered.events[0].type,'watered')
 assert.deepEqual((await run(plant))[1].card,watered.card)
 assert.equal((await run('home'))[1].plants[0].revision,2)
})
test('HTTP server builds V4 context and reuses an answer in the next photo check',async()=>{
 const check=async revision=>{
 const form=new FormData()
 form.set('photo',new Blob(['current'],{type:'image/jpeg'}),'photo.jpg')
 form.set('revision',String(revision));form.set('actionId',randomUUID())
 form.set('previousAnalysis','untrusted')
 return run(plant+'/check-ins',form)
 }
 const [status,result]=await check(2)
 assert.equal(status,200)
 const answer=result.care.question.options[0].result
 const chosen=await run(plant+'/answers',{revision:3,actionId:randomUUID(),answer})
 assert.equal(chosen[1].care.question,null)
 assert.equal(calls,1)
 assert.equal((await check(4))[1].care.question,null)
 assert.equal(calls,2)
})
function draft(key,photos=['original','leaf']){
 const f=new FormData()
 f.set('actionId',key)
 f.set('coverIndex','1')
 photos.forEach((v,i)=>{
   f.append('photos',new Blob([v],{type:'image/jpeg'}),'photo.jpg')
   f.append('photoTypes',i?'leaf':'overview')
 })
 return f
}
test('Draft validates input, limits and retry, never auto-adds or shares a result',async()=>{
 const key=randomUUID()
 assert.equal((await run('analyses',draft(key,['a','b','c','d'])))[0],400)
 const bad=draft(key)
 bad.set('photos',new Blob(['x'],{type:'text/plain'}))
 bad.set('coverIndex','0');bad.set('photoTypes','overview')
 assert.equal((await run('analyses',bad))[0],415)
 const [code,res]=await run('analyses',draft(key))
 assert.equal(code,200)
 assert.equal(res.species,'Кротон')
 assert.deepEqual((await run('analyses/'+key))[1],res)
 assert.equal((await run('analyses',draft(key)))[0],200)
 assert.equal(initial,1)
 assert.equal((await run('analyses',draft(key,['a','b'])))[0],409)
 assert.equal((await run('home'))[1].plants.length,1)
 globalThis.offlineOwner=randomUUID()
 try{assert.equal((await run('analyses/'+key))[0],404)}finally{globalThis.offlineOwner=owner}
})
test('Confirm location once, retain cover, compare only to a reliable overview',async()=>{
 const key=randomUUID()
 await run('analyses',draft(key))
 const b={analysisId:key,actionId:randomUUID(),homeId,roomId,position:'near_window',name:'Кнопка'}
 assert.equal((await run('homes'))[1].rooms[0].id,roomId)
 assert.equal((await run('plants',{...b,homeId:randomUUID()}))[0],400)
 assert.equal((await run('plants',{...b,roomId:randomUUID()}))[0],400)
 const [status,res]=await run('plants',b)
 assert.equal(status,201)
 assert.equal(res.room,'Зал')
 assert.equal(res.card.name,b.name)
 assert.equal((await run('plants',b))[1].replayed,true)
 assert.equal((await run('plants',{...b,actionId:randomUUID()}))[0],409)
 const p='plants/'+res.card.id
 assert.equal((await run('home'))[1].plants.length,2)
 const gallery=async()=>(await run(p+'/photos'))[1]
 const start=await gallery()
 assert.equal(start.photos.length,2)
 assert.notEqual(start.coverId,start.baselineId)
 assert.ok(!JSON.stringify(start).includes("mobile-p0"))
 const check=async(value,revision)=>{
   const f=new FormData()
   f.set('photo',new Blob([value],{type:'image/jpeg'}),'new.jpg')
   f.set('actionId',randomUUID());f.set('revision',String(revision))
   assert.equal((await run(p+'/check-ins',f))[0],200)
   assert.equal((await run(p+'/check-ins',f))[1].replayed,true)
   return gallery()
 }
 const first=await check('first',1)
 assert.equal(first.baselineId,first.photos[1].id)
 const blur=await check('blur',2)
 assert.equal(blur.baselineId,first.baselineId)
 const last=await check('last',3)
 assert.equal(last.coverId,start.coverId)
 assert.equal(last.photos.length,5)
 assert.equal(last.baselineId,last.photos[1].id)
 const detail=(await run(p))[1]; assert.deepEqual({...detail.card,coverUrl:detail.coverUrl},(await run('home'))[1].plants.find(x=>x.id===res.card.id))
})
test('Device opt in, redaction, global mute, revoke and dry run',async()=>{
 for(const platform of ['ios','android']){
   const deviceId=randomUUID(),token='a'.repeat(64)
   assert.equal((await run('devices',{deviceId,platform,enabled:true,token:'bad'}))[0],400)
   const result=await run('devices',{deviceId,platform,enabled:true,token})
   assert.equal(result[0],200)
   const plan=(await run('notifications'))[1]
   assert.equal(plan.targets,1)
   assert.equal(plan.dryRun,true)
   assert.ok(!JSON.stringify([result,plan]).includes(token))
   enabled=false
   assert.deepEqual((await run('notifications'))[1].items,[])
   enabled=true
   await run('devices',{deviceId,enabled:false})
   assert.equal((await run('notifications'))[1].targets,0)
 }
})
test('Quiet hours span midnight, preferred time is local',async()=>{
 const {timeWindow}=await import('../lib/mobile/reminders.ts')
 const at=h=>timeWindow(new Date('2026-01-01T'+h+':00Z'),'Asia/Nicosia','09:00','22:00','08:00')
 assert.equal(at('20:00').quiet,true)
 assert.equal(at('05:59').quiet,true)
 assert.equal(at('06:00').ready,false)
 assert.equal(at('07:00').ready,true)
})
test('Real image pipeline removes metadata and rejects malformed JPEG',async t=>{
 let sharp
 try{sharp=(await import('sharp')).default}catch(e){
   if(e.code==='ERR_MODULE_NOT_FOUND'&&!process.env.VERCEL)return t.skip('sharp is installed during deployment')
   throw e
 }
 const {jpeg}=await import('../lib/mobile/image.ts')
 const bytes=await sharp({create:{width:1600,height:1200,channels:3,background:'green'}}).jpeg().withMetadata({orientation:6}).toBuffer()
 const photo=await jpeg(new File([bytes],'a.jpg',{type:'image/jpeg'}))
 assert.ok(photo.size<=1048576)
 const metadata=await sharp(Buffer.from(await photo.arrayBuffer())).metadata()
 assert.equal(metadata.height,1440)
 assert.equal(metadata.exif,undefined)
 assert.equal(await jpeg(new File(['broken'],'b.jpg',{type:'image/jpeg'})),null)
})
