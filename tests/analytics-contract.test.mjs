import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as uuid} from 'node:crypto'
import {events,validateEvent as parse,weeklyCareUsers} from '../lib/analytics/contract.ts'
const ctx={environment:'production',origin:'server',actorId:uuid(),qa:false,consent:true}
const base={name:'soil_checked',eventId:uuid(),at:'2026-12-28T00:00:00.000Z',flowId:uuid(),platform:'ios',props:{result:'dry'}}
const sample=(name,props,custom={})=>({...base,name,props,eventId:uuid(),...custom})
test('identity, origin and consent come from backend only',()=>{
 assert.ok(parse(base,ctx))
 for(const change of [{actorId:null},{origin:'client'},{consent:false},{qa:true},{environment:'prod'},{email:'x'}])assert.equal(parse(base,{...ctx,...change}),null)
 const first=sample('first_open',{channel:'campaign'},{flowId:null})
 assert.ok(parse(first,{...ctx,actorId:null,origin:'client'}))
})
test('unknown keys and arbitrary text rejected',()=>{
 for(const bad of [{name:'constructor'},{name:'__proto__'},{at:'2026-02-31T00:00:00.000Z'},{flowId:null},{actorId:uuid()},{props:{result:'dry',photo:'url'}},{props:{result:'email'}}])assert.equal(parse({...base,...bad},ctx),null)
 for(const key of ['prompt','name','notes','photoUrl','token','userId','email','answer'])assert.equal(parse({...base,[key]:'private'},ctx),null)
})
test('cost is independent from user result and preserves unknown costs',()=>{
 const mode='plant_checkin',p={mode,model:'other',inputTokens:20,outputTokens:4,cachedInputTokens:3,estimatedCostUsd:null}
 assert.ok(parse(sample('ai_usage',p),ctx))
 assert.equal(parse(sample('ai_usage',{...p,cachedInputTokens:21}),ctx),null)
 assert.equal(parse(sample('ai_usage',{...p,estimatedCostUsd:0}),ctx),null)
 assert.ok(parse(sample('analysis_finished',{mode,durationMs:120,outcome:'ok',cacheHit:true}),ctx))
})
test('weekly users exclude duplicates, manual records, uncertainty, preview and next Monday',()=>{
 const row=(name,props,custom={})=>parse(sample(name,props,custom),{...ctx,actorId:uuid()})
 const a=parse(base,ctx)
 const rows=[a,a,parse({...base,eventId:uuid(),platform:'web'},ctx),row('soil_checked',{result:'not_sure'}),
 row('watering_saved',{method:'history'}),row('watering_saved',{method:'direct'}),
 row('photo_check_saved',{result:'unclear'}),row('photo_check_saved',{result:'stable'}),
 row('soil_checked',{result:'dry'},{at:'2027-01-04T00:00:00.000Z'}),parse(base,{...ctx,environment:'preview',actorId:uuid(),qa:false})]
 assert.equal(weeklyCareUsers(rows,'2026-12-28'),3)
 assert.throws(()=>weeklyCareUsers(rows,'2026-12-29'))
 assert.equal(Object.keys(events).length,20)
})
