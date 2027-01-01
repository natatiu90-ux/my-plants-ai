import {registerHooks} from 'node:module'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
const owner=randomUUID(),id=randomUUID(),prefix=owner+'/'+id+'/'
const r={created_at:'2026-03-05T05:00:00Z',event_date:'2026-03-05',plant_id:id}
const data={
  plant_photos:[{...r,id:'x',storage_path:'foreign/path'},{...r,id:'p',is_cover:true,storage_path:prefix+'p.jpg'}],
  plant_milestones:[{...r,id:'m',type:'soil_checked',photo_id:'p',note:'secret'}],
  care_events:Array.from({length:501},(_,i)=>({...r,id:'e'+i,type:'soil_checked',link:i?'':'m',reading:'dry'})),
  plant_analyses:[{...r,id:'a',outcome:'stable'}]
}
let calls=[],fail=false
globalThis.readDb={
  from(table){
    calls.push(table)
    const f={}
    return {select(s){assert.ok(!s.includes('*'));return this},eq(k,v){f[k]=v;return this},order(){return this},
      maybeSingle(){assert.equal(f.user_id,owner);return {data:f.id===id?{id}:null}},
      range(a,b){
        assert.equal(f.user_id,owner);assert.equal(f.plant_id,id)
        if(table==='plant_analyses')assert.equal(f['raw_result->>analysisMode'],'plant_checkin')
        if(fail)return {error:'secret'}
        return {data:data[table].slice(a,b+1)}
      }}
  },storage:{from(){return {createSignedUrl(path,t){assert.equal(t,900);assert.equal(path,prefix+'p.jpg');return {data:{signedUrl:'signed'}}}}}}
}
const stubs={
 '@supabase/supabase-js':'export const createClient=(u,k,o)=>{if(o.global.headers.Authorization!=="Bearer ok")throw Error();return globalThis.readDb}',
 '@/lib/supabase/server':'export const getUserFromRequest=req=>req.headers.get("authorization")==="Bearer ok"?{id:"'+owner+'"}:null'
}
registerHooks({resolve(s,c,next){return Object.hasOwn(stubs,s)?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(stubs[s])}:next(s,c)}})
const api=await import('../app/api/v1/[...path]/route.ts')
async function run(path,authorization='Bearer ok',plant=id){
 const req=new Request('https://example.test/'+path,{headers:{authorization}})
 const r=await api.GET(req,{params:{path:['plants',plant,path.split('?')[0]]}})
 assert.equal(r.headers.get('cache-control'),'private, no-store')
 return [r.status,await r.json()]
}
test('production collections require a verified owner and have no write handler',async()=>{
 assert.equal(api.POST,undefined)
 assert.equal((await run('history',''))[0],401)
 assert.equal((await run('photos','Bearer bad'))[0],401)
 assert.equal((await run('water'))[0],404)
 assert.equal((await run('history?limit=51'))[0],400)
 assert.equal(calls.length,0)
 assert.equal((await run('history','Bearer ok',randomUUID()))[0],404)
 assert.deepEqual(calls,['plants'])
})
test('history retains 502 items across pages, linked events once, private notes excluded',async()=>{
 calls=[]
 const [status,page]=await run('history')
 assert.equal(status,200)
 assert.equal(calls.length,6)
 assert.equal(page.total,502)
 assert.equal(page.items[0].photoId,'p')
 assert.equal(page.items[0].result,'dry')
 let cursor=page.nextCursor,items=page.items
 while(cursor){
   const [code,p]=await run('history?cursor='+cursor)
   assert.equal(code,200)
   items=items.concat(p.items)
   cursor=p.nextCursor
 }
 assert.equal(new Set(items.map(i=>i.id)).size,502)
 assert.equal(items.at(-1).result,'stable')
 assert.doesNotMatch(JSON.stringify(items),/secret/)
 data.care_events[0].reading='very_wet'
 assert.equal((await run('history?cursor='+page.nextCursor))[0],409)
})
test('gallery only signs owned paths and keeps cover first',async()=>{
 calls=[]
 const [status,g]=await run('photos')
 assert.equal(status,200)
 assert.deepEqual(calls,['plants','plant_photos'])
 assert.equal(g.coverId,'p')
 assert.deepEqual(g.photos.map(p=>p.url),['signed',null])
})
test('partial data fails closed',async()=>{
 fail=true
 assert.deepEqual(await run('history'),[503,{error:'unavailable'}])
 fail=false
})
