import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {feed,detail,transition,context,Conflict} from '../lib/mobile/care.ts'
import {execute,parseAction} from '../lib/mobile/commands.ts'
import {journal,preview} from '../lib/mobile/journal.ts'
import {toDateKey,addDays} from '../lib/date-format.ts'
process.env.NEXT_PUBLIC_CARE_V4='1'
process.env.VERCEL_ENV='preview'
process.env.VERCEL_GIT_COMMIT_REF='preview/mobile-care-p0'
process.env.SUPABASE_SERVICE_ROLE_KEY='offline'
const now=new Date(),date=toDateKey(now)
const base=(speciesName='Croton')=>({
  plant:{id:randomUUID(),homeName:'Марта',speciesName,status:'healthy',nextAction:'check_soil',careScheduleStatus:'active'},
  room:{id:'r',name:'Гостиная'},events:[],analyses:[],followUps:[],milestones:[],photos:[],resolutions:[],receipts:{},revision:0})
const soil=(s,soil)=>transition(s,{kind:'soil-check',soil},randomUUID(),now)
const water=s=>transition(s,{kind:'water'},randomUUID(),now)
function photo(s,reliableComparison=true,turn){
 const rawResult={analysisMode:'plant_checkin',plantStatus:'healthy',condition:'healthy',checkinResult:'improved',photoComparison:{reliableComparison,observationsImproved:['Новый лист']}}
 return transition(s,{kind:'check-ins',turn,analysis:{id:randomUUID(),plantId:s.plant.id,condition:'healthy',createdAt:now.toISOString(),recommendations:[],rawResult}},randomUUID(),now)
}
test('feed matches detail and prioritizes eligible watering',()=>{
 const a=base(),b=soil(base(),'dry'),f=feed([a,b],now)
 assert.equal(f.count,2);assert.equal(f.total,2)
 assert.deepEqual(f.plants,[detail(b,now).card,detail(a,now).card])
 assert.equal(f.plants[0].primaryAction,'water')
})
for(const r of ['not_sure','very_wet','slightly_damp'])test(r+' cannot allow water',()=>{
 const s=soil(base(),r)
 assert.throws(()=>water(s),Conflict)
 assert.equal(s.events.length,1)
})
test('species cadence, duplicate and stale water',()=>{
 for(const [species,days] of [['Croton',4],['Fittonia',2],['Cactus',5]]){
 const dry=soil(base(species),'dry'),wet=water(dry)
 assert.equal(context(wet,+now).soil,null);assert.equal(detail(wet,now).soilAdvice,null)
 assert.equal(wet.plant.nextCheckAt,toDateKey(addDays(now,days)))
 assert.throws(()=>water(wet),Conflict)
 assert.throws(()=>transition(dry,{kind:'water'},randomUUID(),addDays(now,1)),Conflict)
 }
})
test('repotted cactus waits even when dry',()=>{
 const s=base('Cactus');s.milestones.push({type:'repotted',eventDate:date,plantId:s.plant.id})
 assert.throws(()=>water(soil(s,'dry')),Conflict)
})
test('recovery requires two reliable positive reviews without changing soil',()=>{
 const s=base();s.plant.status='needs_attention'
 const first=photo(s)
 assert.equal(first.plant.status,'check_soon')
 assert.equal(photo(first).plant.status,'healthy')
 assert.equal(photo(first,false).plant.status,'check_soon')
 assert.equal(first.plant.nextAction,'check_soil')
})
test('V4 answer bound to current question, no arbitrary text, facts expire',()=>{
 const d={status:'watch',summary:'Пятно',days:2,watch:'Сравни край',now:''}
 const s=photo(base(),true,{id:randomUUID(),q:'Пятно меняется?',items:[{code:'o0',label:'Нет',result:d,follow:false}],base:d})
 const q=detail(s,now).care.question
 const answer=answer=>transition(s,{kind:'answers',answer},randomUUID(),now)
 assert.throws(()=>answer('Нет'),Conflict)
 const next=answer(q.options[0].result)
 assert.equal(detail(next,now).care.question,null)
 assert.equal(context(next,+now).plantMemory[0].answer,'Нет')
 assert.deepEqual(context(next,+addDays(now,15)).plantMemory,[])
 assert.equal(detail(s,now).care.question.question,q.question)
 assert.equal(parseAction('answers',{answer:42}),null)
})
test('replay skips work, conflicts reject, failed commit leaves state untouched',async()=>{
 const s=base(),id=randomUUID(),prepare=async()=>({action:{kind:'soil-check',soil:'dry'}})
 const next=await execute(s,id,0,'a',now,prepare,async()=>{})
 await assert.rejects(execute(s,id,0,'a',now,prepare,async()=>{throw Error('offline')}))
 assert.equal(s.events.length,0)
 assert.equal(await execute(next,id,0,'a',now,assert.fail,assert.fail),next)
 await assert.rejects(execute(next,id,0,'b',now,prepare,assert.fail),Conflict)
 await assert.rejects(execute(next,randomUUID(),0,'a',now,prepare,assert.fail),Conflict)
})
test('private journal rejects production, separates users and accepts one concurrent writer',async()=>{
 const objects=new Map()
 const store={list:async dir=>({data:[...objects.keys()].filter(k=>k.startsWith(dir+'/')).sort().reverse().map(k=>({name:k.split('/').pop()}))}),
  download:async path=>({data:new Blob([objects.get(path)])}),
  upload:async(path,data,opt)=>{assert.equal(opt.upsert,false);if(objects.has(path))return {error:true};objects.set(path,data);return {}}}
 const db={storage:{getBucket:async()=>({data:{public:false}}),from:()=>store}}
 const a=await journal(db,'a'),b=await journal(db,'b'),s=base()
 const results=await Promise.allSettled([a.commit(soil(s,'dry')),a.commit(soil(s,'very_wet'))])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
 assert.equal((await a.load(s)).revision,1)
 assert.equal((await b.load(s)).revision,0)
 process.env.VERCEL_ENV='production'
 assert.equal(preview(),false)
 await assert.rejects(journal(db,'a'))
})
test('a late UTC check uses the home day and expires at local midnight',()=>{
 const s=base();s.zone='Asia/Nicosia'
 const checked=transition(s,{kind:'soil-check',soil:'dry'},randomUUID(),new Date('2026-12-30T22:30:00Z'))
 assert.equal(checked.plant.lastSoilCheckedAt,'2026-12-31')
 assert.equal(detail(checked,new Date('2026-12-31T21:59:00Z')).card.primaryAction,'water')
 assert.equal(detail(checked,new Date('2026-12-31T22:01:00Z')).card.primaryAction,'check_soil')
})
