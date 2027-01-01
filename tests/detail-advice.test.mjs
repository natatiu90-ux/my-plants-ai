import test from 'node:test'
import assert from 'node:assert/strict'
import {detailAdvice,adviceFields} from '../lib/detail-advice.ts'
const yellow="Крупный лист на переднем плане пожелтел."
const watch="Осмотри остальные листья."
const data={analysisMode:"plant_checkin",condition:"needs_attention",nextAction:"check_soil",
  hypotheses:[{type:"soil_condition",confidence:0.3}],previewCare:{base:{summary:"Есть старые следы.",now:"Проверь почву.",watch}},
  whatNotToDo:[],photoComparison:{reliableComparison:true,observationsWorsened:[yellow]}}
const run=(p={},extra={})=>detailAdvice({...data,...extra,photoComparison:{...data.photoComparison,...p}},"ru",true)
test('new symptom without confident cause',()=>{
  const r=run();assert.equal(r.keyTakeaway,yellow);assert.deepEqual(r.watch,[watch])
})
test('cause confidence does not replace evidence',()=>assert.equal(run({observationsImproved:["Верхний лист расправился."]},{hypotheses:[{confidence:0.9}]}).keyTakeaway,yellow))
test('improvement',()=>assert.equal(run({observationsWorsened:[],observationsImproved:["Лист расправился."]}).keyTakeaway,"Лист расправился."))
test('stable',()=>assert.equal(run({observationsWorsened:[],message:{ru:"Изменений нет."}}).keyTakeaway,"Изменений нет."))
test('unreliable and unclear',()=>{
  for(const r of [run({reliableComparison:false}),run({},{checkinResult:"unclear"}),detailAdvice(data,"ru",false)]){
    assert.equal(r.source,"uncertain");assert.ok(!r.keyTakeaway.includes("пожелтел"))
  }
})
test('watch deduplication',()=>assert.deepEqual(run({},{whatNotToDo:["Осмотри остальные листья!","Проверь почву.","Не пересаживай."]}).watch,[watch,"Не пересаживай."]))
test('fresh and cached projections match and preserve original',()=>{
  const before=structuredClone(data)
  const project=r=>adviceFields(r,"ru",["camera","comparison_baseline"],2).detailAdvice
  assert.deepEqual(project({analysis:data}),project({analysis:structuredClone(data),cached:true}))
  assert.equal(project({analysis:data}).keyTakeaway,yellow)
  assert.equal(adviceFields({analysis:data},"ru",["gallery"],1).detailAdvice.source,"uncertain")
  assert.deepEqual(data,before)
})
test('English fallback and initial analysis',()=>{
  assert.equal(detailAdvice({...data,photoComparison:{...data.photoComparison,message:{en:"One yellow leaf."}}},"en",true).keyTakeaway,"One yellow leaf.")
  assert.equal(detailAdvice({...data,analysisMode:"initial_add_fast",previewCare:null,summary:{ru:"Листья зелёные."}},"ru",false).keyTakeaway,"Листья зелёные.")
})

const now="Проверь, появились ли новые пятна на листьях"
const duplicate="Осмотри листья на наличие новых пятен"
const improved={analysisMode:"plant_checkin",checkinResult:"improved",
  photoComparison:{reliableComparison:true,observationsImproved:["Листья стали зеленее."]},
  previewCare:{base:{now,watch:duplicate}}}
test("Monstera improvement: repeat inspection stays only in How to help",()=>{
  for(const cached of [false,true]){
    const {detailAdvice:r}=adviceFields({analysis:improved,cached},"ru",["camera","comparison_baseline"],2)
    assert.equal(r.source,"improved")
    assert.deepEqual(r.watch,[])
    assert.equal(improved.previewCare.base.now,now)
  }
})
test("leaf inspection paraphrases also match localized actions in reverse",()=>{
  const a={...improved,previewCare:{base:{watch:now+"?"}},careRightNow:[{action:{ru:duplicate+"."}}]}
  assert.deepEqual(detailAdvice(a,"ru",true).watch,[])
})
test("keep distinct targets, symptoms, timing, negation and extra instructions",()=>{
  for(const other of ["Проверь, увеличились ли пятна на листьях","Осмотри стебель на наличие новых пятен",
    "Осмотри листья на наличие вредителей","Завтра осмотри листья на наличие новых пятен",
    "Не осматривай листья на наличие новых пятен",duplicate+" и проверь стебель","Осмотри листья на наличие пятен"]){
    assert.deepEqual(detailAdvice({...improved,whatNotToDo:[other],previewCare:{base:{now}}},"ru",true).watch,[other])
  }
})
