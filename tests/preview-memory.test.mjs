import test from 'node:test'
import assert from 'node:assert/strict'
import {remember,project,contextV4,answerV4,withoutTurn} from '../lib/preview-memory.ts'
import {validatedTurn,promptV4} from '../lib/preview-prompt.ts'
import {deriveConversationalCareState} from '../lib/conversational-care.ts'
import {deriveAddPlantDefaultLocation} from '../lib/add-plant-default-location.ts'
import {derivePlantHealthStatus,plantNeedsAttentionToday} from '../lib/plant-health-status.ts'
import {deriveCareActionState} from '../lib/plant-action-eligibility.ts'
import {deriveRepeatedPhotoStatus} from '../lib/plant-status-transition.ts'
import {toDateKey} from '../lib/date-format.ts'
const now=Date.now(), date=toDateKey(new Date(now))
const plant={id:'p',name:'Марта',speciesName:'Croton',status:'healthy',careScheduleStatus:'active'}
const analysis={plantId:'p',id:'a',createdAt:new Date(now).toISOString(),recommendations:[],rawResult:{plantStatus:'healthy',analysisMode:'initial_add_fast'}}
const d={status:'watch',summary:'У нижнего листа сухой край.',now:'',watch:'Сравни край нижнего листа.',days:3}
const sample={...d,question:'Как меняется сухой участок?',why:'Это влияет на срок осмотра.',photo:'Сними нижний лист',guide:'Сравни с прошлым фото.',options:[
 {...d,trend:'stable',label:'Такой же',clarify:false},
 {...d,trend:'rapid_decline',label:'Быстро растёт',clarify:false,status:'action_needed',days:1,now:'Осмотри основание листа на потемнение.'}]}
const current=()=>project('u',analysis)
const view=()=>deriveConversationalCareState({plant,analysis:current(),locale:'ru',milestones:[],hypothesisResolutions:[]})
const select=i=>answerV4('u',analysis,view().question.options[i].result)
test.beforeEach(()=>{
 process.env.NEXT_PUBLIC_CARE_V4='1'
 const db=new Map()
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v),removeItem:k=>db.delete(k)}})
 remember('u',analysis,{previewCare:validatedTurn(sample)})
})
test('add / home, room and guarded initial analysis',()=>{
 assert.equal(deriveAddPlantDefaultLocation({homes:[{id:'h'}],rooms:[{id:'r',homeId:'h'}],plants:[],lastUsedRoomId:'r'}).roomId,'r')
 assert.equal(promptV4({}).schema.schema.properties.options.maxItems,4)
 assert.equal(view().question.options.length,5)
 assert.deepEqual(withoutTurn({previewCare:sample,plantStatus:'watch'}),{plantStatus:'watch'})
 assert.equal(JSON.stringify(current()),JSON.stringify(analysis))
})
test('home / confirmed rapid change escalates and remains actionable',()=>{
 select(1)
 const status=derivePlantHealthStatus({plant,analysis:current()}).status
 assert.equal(status,'action_needed')
 assert.ok(plantNeedsAttentionToday(undefined,status,[]))
 assert.equal(view().todayActions[0],sample.options[1].now)
 assert.equal(view().question,null)
})
test('watering / no synthetic watering and no second watering',()=>{
 select(1)
 const action=extra=>deriveCareActionState({...plant,nextAction:'water',...extra},[],new Date(now)).actionType
 assert.notEqual(action({lastSoilResult:'very_wet',lastSoilCheckedAt:date}),'water')
 const dry={lastSoilResult:'dry',lastSoilCheckedAt:date}
 assert.equal(action(dry),'water')
 assert.notEqual(action({...dry,lastWateredAt:date}),'water')
})
test('recovery / unclear comparison preserves evidence and recovery',()=>{
 select(0)
 const raw={analysisMode:'plant_checkin',checkinResult:'unclear',photoComparison:{reliableComparison:false},previewCare:validatedTurn(sample)}
 remember('u',{...analysis,id:'new'},raw)
 assert.equal(contextV4(current()).plantMemory[0].answer,'Такой же')
 assert.equal(deriveRepeatedPhotoStatus({previousPlant:{...plant,status:'needs_attention'},incomingCondition:'healthy',incomingRawResult:withoutTurn(raw),followUps:[{reason:'recovery_monitoring',status:'scheduled'}]}),'needs_attention')
})
for(const i of [2,3,4])test('non-fact '+i,()=>{
 select(i);assert.deepEqual(contextV4(current()),{});assert.equal(view().question,null)
})
test('new photo carries known facts but does not repeat the same question',()=>{
 select(0)
 const a={...analysis,id:'b'}
 remember('u',a,{previewCare:validatedTurn(sample)})
 assert.equal(contextV4(project('u',a)).plantMemory.length,1)
 assert.equal(deriveConversationalCareState({plant,analysis:project('u',a),locale:'ru',milestones:[],hypothesisResolutions:[]}).question,null)
})
test('scoped, expiring, single-use selections',()=>{
 const token=view().question.options[0].result
 assert.throws(()=>answerV4('u',analysis,token+'extra'))
 select(0)
 assert.throws(()=>answerV4('u',analysis,token))
 for(const a of [project('v',analysis),project('u',{...analysis,plantId:'q'}),project('u',analysis,now+15*86400000)])assert.deepEqual(contextV4(a),{})
 process.env.NEXT_PUBLIC_CARE_V4='0'
 assert.deepEqual(contextV4(current()),{})
})
test('invalid prompt branch falls back safely',()=>{
 for(const bad of [{now:'Полей сейчас'},{question:'Напиши ответ'},{options:[]},{options:[sample.options[0],sample.options[0]]}])assert.equal(validatedTurn({...sample,...bad}),undefined)
})
test('healthy analysis preserves normal layout and can show the new finding',()=>{
 const a={...analysis,id:'b'}
 remember('u',a,{previewCare:{base:{...d,status:'healthy',summary:'Виден новый лист.'},items:[]}})
 const view=deriveConversationalCareState({plant,analysis:project('u',a),locale:'ru',milestones:[],hypothesisResolutions:[]})
 assert.equal(view.enabled,false)
 assert.equal(view.goodNews,'Виден новый лист.')
})
test('new unclear snapshot carries earlier facts without old question',()=>{
 select(1)
 const latest=project('u',{...analysis,id:'unclear'})
 assert.equal(contextV4(latest).plantMemory.length,1)
 assert.equal(deriveConversationalCareState({plant,analysis:latest,locale:'ru',milestones:[],hypothesisResolutions:[]}).question,null)
})
import {homeRow,homeFeed,detailAction} from '../lib/home-feed.ts'
import {safeCareText} from '../lib/preview-prompt.ts'
import {signTurn,authentic,memoryEnabled} from '../lib/preview-memory-server.ts'
import {addDays} from '../lib/date-format.ts'
import {localSnapshot,mergeSnapshot} from '../lib/preview-memory.ts'
function feed(after=0,extra={},followUps=[]){
  return homeRow({plant:{...plant,...extra},analysis:current(),resolutions:[],milestones:[],followUps},addDays(new Date(now),after))
}
test('V4 / visual review today becomes photo check on its date',()=>{
 assert.equal(detailAction(feed()),'review')
 select(1)
 assert.equal(homeFeed([feed()]).count,1)
 assert.equal(feed().futurePhoto,toDateKey(addDays(new Date(now),1)))
 assert.deepEqual(feed(1).tasks,['add_photo'])
 assert.equal(detailAction(feed(1)),'add_photo')
})
test('V4 / stable answer moves the photo and clears review',()=>{
 select(0)
 assert.equal(feed().health.status,'watch')
 assert.deepEqual(feed().tasks,[])
 assert.equal(feed().nextDate,toDateKey(addDays(new Date(now),3)))
 assert.equal(detailAction(feed()),'remind')
 assert.equal(detailAction(feed(3)),'add_photo')
})
test('V4 / no duplicate due photo or early end of recovery',()=>{
 select(0)
 const recovery={id:'f',plantId:'p',reason:'recovery_monitoring',status:'scheduled',dueAt:date,taskType:'add_photo',completedPhotoIds:[],createdAt:new Date(now).toISOString()}
 assert.deepEqual(feed(0,{},[recovery]).tasks,['add_photo'])
 assert.equal(feed(0,{},[{...recovery,dueAt:toDateKey(addDays(new Date(now),2))}]).health.status,'adapting')
})
test('V4 / watering still requires dry soil, has priority and does not erase review',()=>{
 select(1)
 const dry={nextAction:'water',lastSoilResult:'dry',lastSoilCheckedAt:date}
 assert.deepEqual(feed(0,dry).tasks,['water','review'])
 assert.equal(detailAction(feed(0,dry)),'water')
 assert.ok(!feed(0,{...dry,lastWateredAt:date}).tasks.includes('water'))
 assert.ok(!feed(0,{...dry,lastSoilResult:'very_wet'}).tasks.includes('water'))
})
test('V4 / history is safe, commands and mixed scripts rejected',()=>{
 assert.ok(safeCareText('Сегодня растение пересадили.'))
 for(const s of ['Пересади растение.','Сейчас полей!','Листья ц，也каса','Листья крoтона','Обработай листья.'])assert.equal(safeCareText(s),false)
})
test('V4 / server receipts scoped by account, Preview branch and payload',()=>{
 const env={...process.env}
 try{
   process.env.VERCEL_ENV='preview'
   process.env.VERCEL_GIT_COMMIT_REF='preview/deepseek-comparison'
   process.env.SUPABASE_SERVICE_ROLE_KEY='offline-test'
   const t=signTurn('one',validatedTurn(sample))
   assert.ok(authentic('one',JSON.parse(JSON.stringify(t))))
   assert.equal(authentic('two',t),false)
   assert.equal(authentic('one',{...t,q:'changed'}),false)
   process.env.VERCEL_ENV='production'
   assert.equal(memoryEnabled(),true)
   assert.equal(authentic('one',t),false)
   const prod=signTurn('one',t)
   assert.equal(authentic('one',prod),true)
   process.env.VERCEL_ENV='preview'
   assert.equal(authentic('one',prod),false)
   process.env.VERCEL_GIT_COMMIT_REF='unrelated'
   assert.equal(memoryEnabled(),false)
   assert.throws(()=>signTurn('one',t))
 }finally{for(const k of ['VERCEL_ENV','VERCEL_GIT_COMMIT_REF','SUPABASE_SERVICE_ROLE_KEY']){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k]}}
})
test('V4 / fresh cache restores answer once without reopening question',()=>{
 const initial=localSnapshot('u','p')
 select(0)
 const answered=localSnapshot('u','p')
 localStorage.removeItem('plants.preview.v4.'+JSON.stringify(['u','p']))
 assert.deepEqual(contextV4(current()),{})
 mergeSnapshot('u','p',answered)
 mergeSnapshot('u','p',initial)
 assert.equal(contextV4(current()).plantMemory.length,1)
 assert.equal(view().question,null)
})
test('same-day afternoon analysis remains visible at the noon feed anchor',()=>{
 const evening=new Date(now)
 evening.setHours(21,30,0,0)
 const noon=new Date(evening)
 noon.setHours(12,0,0,0)
 const a={...analysis,id:'evening',createdAt:evening.toISOString()}
 remember('evening',a,{previewCare:validatedTurn(sample)},evening.getTime())
 const row=homeRow({plant,analysis:project('evening',a,evening.getTime()),milestones:[],followUps:[],resolutions:[]},noon)
 assert.equal(detailAction(row),'review')
 assert.equal(row.nextDate,toDateKey(addDays(noon,3)))
})