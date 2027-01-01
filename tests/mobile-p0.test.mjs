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
test('P0 recovery boundaries use visual evidence, not the last routine watering',()=>{
 const s=base()
 const plantId=s.plant.id
 s.followUps=[{id:'a',plantId,reason:'after_repotting',taskType:'add_photo',createdAt:date,status:'scheduled',dueAt:toDateKey(addDays(now,21))}]
 s.analyses=[{id:'a',plantId,createdAt:date,condition:'healthy',summary:{ru:'Старая'},recommendations:[],rawResult:{plantStatus:'healthy'}}]
 for(const [days,phase] of [[14,'active'],[15,'check'],[30,'check'],[31,'uncertain'],[60,'uncertain'],[61,'archived']]){
   const at=addDays(now,days)
   const d=detail(s,at)
   assert.equal(d.card.recoveryPhase,phase)
   assert.equal(d.card.recoveryActive,days<=60)
   assert.deepEqual(feed([s],at).plants[0],d.card)
   if(days>14)assert.ok(d.card.tasks.includes('add_photo'))
   if(days>30)assert.equal(d.card.status,'watch')
   assert.equal(d.summary,null)
   assert.equal(context(s,+at).previous,undefined)
 }
 assert.equal(s.followUps[0].status,'scheduled')
})
test('P0 dry reading expires locally, last reading and events remain',()=>{
 const dry=soil(base(),'dry'),day=addDays(now,1)
 const d=detail(dry,day)
 assert.equal(d.soil,null)
 assert.equal(d.lastSoilCheck.result,'dry')
 assert.equal(d.card.primaryAction,'check_soil')
 assert.equal(context(dry,+day).soil,null)
 const unsure=transition(dry,{kind:'soil-check',soil:'not_sure'},randomUUID(),day)
 assert.equal(unsure.resolutions.length,0)
 assert.equal(detail(unsure,day).soil,null)
 assert.equal(detail(unsure,day).lastSoilCheck.result,'not_sure')
 assert.throws(()=>transition(unsure,{kind:'water'},randomUUID(),day),Conflict)
 assert.equal(dry.resolutions.length,1)
})
test('P0 old V4 recommendation and answer do not leak into current decisions',()=>{
 const d={status:'watch',summary:'Старое наблюдение',days:2,watch:'Сравни край',now:''}
 const s=photo(base(),true,{id:randomUUID(),q:'Изменения?',items:[{code:'o0',label:'Нет',result:d,follow:false}],base:d})
 const at=addDays(now,31)
 assert.equal(detail(s,at).care,null)
 assert.equal(context(s,+at).recent,undefined)
 assert.equal(detail(s,at).card.tasks.includes('water'),false)
 assert.throws(()=>transition(s,{kind:'answers',answer:s.memory.turn.id+':o0'},randomUUID(),at),Conflict)
})
test('P0 snapshot migration preserves history, rejects changed rollback',async()=>{
 const {up,down}=await import('../scripts/mobile-staging/care-migration.mjs')
 const old=JSON.parse(JSON.stringify(soil(base(),'dry')))
 const rows=[old],bundle=JSON.parse(JSON.stringify(up(rows,addDays(now,65))))
 assert.deepEqual(down(bundle),rows)
 assert.equal(bundle.data[0].next.plant.lastSoilResult,undefined)
 assert.deepEqual(bundle.data[0].next.events,old.events)
 bundle.data[0].next.revision++
 assert.throws(()=>down(bundle))
})
test('P1 recorded watering wins over inconsistent dry card',()=>{
 const s=soil(base(),'dry')
 s.events.unshift({type:'watered',date})
 const d=detail(s,now)
 assert.equal(d.watered,date)
 assert.equal(d.soilAdvice,null)
 assert.equal(d.soil,null)
 assert.equal(d.card.tasks.includes('water'),false)
 assert.throws(()=>water(s),Conflict)
 assert.equal(context(s,+now).watered,date)
 assert.equal(s.plant.lastSoilResult,'dry')
})
test('P1 conflicting same-day reading blocks old water advice',()=>{
 const s=soil(base(),'dry')
 s.events.unshift({type:'soil_checked',date,result:'very_wet'})
 const d=detail(s,now)
 assert.equal(d.lastSoilCheck.result,'very_wet')
 assert.equal(d.soilAdvice,null)
 assert.equal(d.card.tasks.includes('water'),false)
 assert.throws(()=>water(s),Conflict)
})
test('P1 duplicate recovery checks leave one next task, keep history',()=>{
 const s=base()
 const f={plantId:s.plant.id,reason:'after_repotting',taskType:'add_photo',createdAt:date,status:'due',dueAt:date}
 s.followUps=[{...f,id:'a'},{...f,id:'b'},{...f,id:'done',status:'completed',result:'unclear'}]
 const next=photo(s)
 assert.equal(next.followUps.filter(t=>['scheduled','due'].includes(t.status)).length,1)
 assert.equal(next.followUps.find(t=>t.id==='b').status,'skipped')
 assert.equal(next.followUps.find(t=>t.id==='done').result,'unclear')
 assert.deepEqual(feed([next],now).plants[0],detail(next,now).card)
 assert.equal(s.followUps[1].status,'due')
})
test('P1 a backdated event cannot override a more recent check',()=>{
 const s=soil(base(),'dry')
 s.events.unshift({type:'soil_checked',date:toDateKey(addDays(now,-1)),result:'very_wet'})
 assert.equal(detail(s,now).card.primaryAction,'water')
 assert.equal(detail(s,now).lastSoilCheck.result,'dry')
})
test('P1 matching photo tasks on different dates are independent',()=>{
 const s=base()
 const f={plantId:s.plant.id,reason:'after_pruning',taskType:'add_photo',createdAt:date,status:'scheduled'}
 s.followUps=[{...f,id:'later',dueAt:toDateKey(addDays(now,4))},{...f,id:'today',dueAt:date}]
 const next=photo(s)
 assert.equal(next.followUps.find(t=>t.id==='later').status,'scheduled')
 assert.equal(next.followUps.some(t=>t.id==='today'),false)
})
import {historyPage} from '../lib/mobile/history.ts'
const pageOf=(base,s=base,q='')=>historyPage(base,s,new URLSearchParams(q))
test('P2 deduplicate explicit links only, preserve distinct actions, hide private data',()=>{
 const s=base(),plantId=s.plant.id
 s.events=[{id:'one',type:'watered',date,milestoneId:'m'},{id:'two',type:'watered',date}]
 s.milestones=[{plantId,id:'m',type:'watered',eventDate:date,note:'private'},
  {plantId,id:'repot',type:'repotted',eventDate:null,createdAt:date,photoId:'foreign'},
  {plantId:'other',type:'pruned',id:'bad',eventDate:date}]
 s.analyses=[{plantId,id:'a',createdAt:date,rawResult:{analysisMode:'plant_checkin',checkinResult:'stable',secret:'private'}}]
 const page=pageOf(s).body
 assert.equal(page.total,4)
 assert.equal(page.items.filter(e=>e.type==='watered').length,2)
 assert.equal(page.items.at(-1).date,null)
 assert.equal(page.items.find(e=>e.type==='photo_check').result,'stable')
 assert.doesNotMatch(JSON.stringify(page),/private|foreign|pruned/)
 assert.doesNotMatch(JSON.stringify(context(s,+now).events),/milestoneId|recordedAt/)
})
test('P2 full original timeline survives truncated cache, outdated cursors rejected',()=>{
 const s=base()
 s.events=Array.from({length:48},(_,i)=>({id:String(i),type:'watered',date:toDateKey(addDays(now,-i-1))})).reverse()
 const next=soil(s,'slightly_damp')
 next.events=next.events.slice(0,20)
 const page=pageOf(s,next).body
 assert.equal(page.total,49)
 assert.equal(page.items[0].type,'soil_checked')
 assert.equal(page.items[1].id,'care-0')
 assert.equal(pageOf(s,next,'cursor='+page.nextCursor).body.items[0].id,'care-19')
 assert.equal(pageOf(s,s,'cursor='+page.nextCursor).status,409)
 assert.equal(pageOf(s,{...next,revision:28}).body.incomplete,true)
})
