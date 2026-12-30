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