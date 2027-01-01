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
import {adviceForCard} from '../lib/detail-advice.ts'
test('web reads stored comparison after reload, stale notices and locale changes win',()=>{
 const stored=JSON.parse(JSON.stringify({...data,...adviceFields({analysis:data},"ru",["gallery","comparison_baseline"],2)}))
 assert.deepEqual(adviceForCard(stored,'ru'),{keyTakeaway:yellow,watch:[watch]})
 assert.equal(adviceForCard(stored,'en'),null)
 assert.equal(adviceForCard(data,'ru'),null)
 assert.equal(adviceForCard({...stored,comparisonNotice:{ru:"Недостаточно данных"}},'ru'),null)
 assert.equal(adviceForCard({...stored,checkinResult:"unclear"},'ru'),null)
})
