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
let calls=0
const store={
 list:async dir=>({data:[...objects.keys()].filter(k=>k.startsWith(dir+'/')).sort().reverse().map(k=>({name:k.split('/').pop()}))}),
 download:async path=>({data:path.startsWith(owner+'/')?new Blob(['baseline'],{type:'image/jpeg'}):new Blob([objects.get(path)])}),
 createSignedUrl:async()=>({data:{signedUrl:'https://example.test/cover'}}),
 upload:async(path,data,opt)=>{assert.ok(path.startsWith("mobile-p0/"));assert.equal(opt.upsert,false);objects.set(path,data);return {}}
}
const db={storage:{getBucket:async()=>({data:{public:false}}),from:()=>store},from(table){
 const filters={}
 return {select(){return this},eq(k,v){filters[k]=v;return this},order(){return this},
 maybeSingle(){return {data:{timezone:'Asia/Nicosia'}}},range(){
 assert.equal(filters.user_id,owner)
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
