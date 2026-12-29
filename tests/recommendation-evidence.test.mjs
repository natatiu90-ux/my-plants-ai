import './register-hooks.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { careEvidence, visualEvidence, rankedEvidence, evidenceRank, nonWaterAdvice } = await import('../lib/recommendation-evidence.ts');
const { currentSoil } = await import('../lib/current-soil.ts');
const { selectSpeciesCareProfile } = await import('../lib/species-profiles.ts');
const { deriveConversationalCareState } = await import('../lib/conversational-care.ts');
const today = '2026-01-10';
const plant = { id:'a',lastSoilCheckedAt:today,lastSoilResult:'very_wet' };
for (const [species, profile, normal, change] of [
  ['Кротон','croton','Зелёная, жёлтая и красная окраска','Новые пятна на двух листьях'],
  ['Монстера','monstera_deliciosa','Разрезы на листьях','Нижний лист поник'],
  ['Хавортия','cactus_succulent','Белый рисунок','Листья сморщились'],
  ['Calathea','calathea','New leaf','Dry brown edges'],
  ['Cactus','cactus_succulent','No visible damage','Softening at base'],
  ['Portulacaria afra','cactus_succulent','Small rounded leaves','Leaf drop']
]) test(species + ' • profile, ordering and conversational output', () => {
  assert.equal(selectSpeciesCareProfile({commonName:species}).id, profile);
  assert.deepEqual(rankedEvidence([normal,change,normal]),[change,normal]);
  const locale = /[а-я]/i.test(species) ? 'ru' : 'en';
  const analysis = { recommendations:[], rawResult:{plantStatus:'needs_attention',visibleObservations:[normal,change].map(x=>({[locale]:x}))} };
  assert.equal(deriveConversationalCareState({plant:{...plant,speciesName:species},analysis,milestones:[],hypothesisResolutions:[],locale}).concern,change);
});
test('negative observations never turn into damage or growth',()=>{
  for (const s of ['Видимых повреждений нет','Без пятен','Нового роста нет','No new growth','No visible damage']) assert.equal(evidenceRank(s),0);
  assert.equal(evidenceRank('Вредителей нет, но лист поник'),3);
});
test('stale wet soil is history, no private text or other plant events',()=>{
  const past = '2026-01-02';
  const facts = careEvidence({...plant,lastSoilCheckedAt:past},[{plantId:'a',type:'repotted',eventDate:past,note:'secret'}],
    ['a','b'].map(plantId=>({plantId,type:'soil_checked',createdAt:past,metadata:{result:'very_wet',note:'secret'}})),today,'check_soil','due');
  assert.equal(facts.currentSoil,null);
  assert.equal(facts.history.length,1);
  assert.equal(facts.history[0].result,'very_wet');
  assert.equal(facts.lastRepotted,past);
  assert.ok(!JSON.stringify(facts).includes('secret'));
});
test('same-day ordering and all readings',()=>{
  for(const lastSoilResult of ['dry','slightly_damp','very_wet','not_sure'])
    assert.equal(careEvidence({...plant,lastSoilResult},[],[],today).currentSoil,lastSoilResult);
  const watered = {...plant,lastWateredAt:today,lastSoilResult:'dry'};
  const events = ['watered','soil_checked'].map(type=>({type,createdAt:today,plantId:'a'}));
  assert.equal(careEvidence(currentSoil(watered,events,[]).plant,[],events,today).currentSoil,null);
  assert.equal(careEvidence(currentSoil(watered,events.reverse(),[]).plant,[],events,today).currentSoil,'dry');
});
test('model advice cannot duplicate local watering commands',()=>{
  for(const s of ['Полей сейчас','Не поливай','Проверь почву','Water now','Do not water','Check soil']) assert.equal(nonWaterAdvice(s),false);
  assert.ok(nonWaterAdvice('Осмотри нижнюю сторону листа'));
});
test('unclear comparison keeps plan, shows fresh evidence only for same plant',()=>{
  const plan={plantId:'a',id:'1',createdAt:'2026-01-01',nextAction:'observe',rawResult:{visibleObservations:[{ru:'Окраска'}]}};
  const latest={plantId:'a',id:'2',createdAt:today,rawResult:{analysisMode:'plant_checkin',checkinResult:'unclear',visibleObservations:[{ru:'Лист поник'}]}};
  const view=visualEvidence(plan,latest);
  assert.equal(view.nextAction,'observe');
  assert.equal(view.id,plan.id);
  assert.equal(view.rawResult.visibleObservations[0].ru,'Лист поник');
  assert.match(view.rawResult.comparisonNotice.ru,/сравнить/);
  assert.equal(plan.rawResult.visibleObservations[0].ru,'Окраска');
  for(const change of [{plantId:'b'},{createdAt:'2025-01-01'},{rawResult:{analysisMode:'plant_checkin',checkinResult:'better'}}])
    assert.equal(visualEvidence(plan,{...latest,...change}),plan);
});
