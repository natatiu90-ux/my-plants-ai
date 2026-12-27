import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
registerHooks({resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) specifier = new URL('../'+specifier.slice(2), import.meta.url).href;
  if ((specifier.startsWith('.') || specifier.startsWith('file:')) && context.parentURL) {
    const url = new URL(specifier, context.parentURL);
    if (!existsSync(fileURLToPath(url)) && existsSync(fileURLToPath(url)+'.ts')) specifier = url.href+'.ts';
  }
  return next(specifier, context);
}});
const {deriveCareActionState} = await import('../lib/plant-action-eligibility.ts');
const {derivePlantHealthStatus} = await import('../lib/plant-health-status.ts');
const {calculateSoilCheckCareResolution,soilCareProfileForPlant} = await import('../lib/soil-care.ts');
const {deriveRepeatedPhotoStatus} = await import('../lib/plant-status-transition.ts');
const {classifyPlantCheckinResult, nextReasonAfterPhotoCheck, hasRecentRecoveryMilestone} = await import('../lib/plant-follow-ups.ts');
const {selectPlantDetailAnalysisContext} = await import('../lib/plant-analysis-context.ts');
const {toDateKey} = await import('../lib/date-format.ts');
const today = new Date();
const date=toDateKey(today), yesterday=toDateKey(new Date(today.getTime()-86400000));
const plant = {id:'p',speciesName:'Croton',status:'healthy',careScheduleStatus:'active',notificationEnabled:false};
const health = (p,analysis,followUps=[],milestones=[]) => derivePlantHealthStatus({plant:p,analysis,followUps,milestones,careActionState:deriveCareActionState(p,[],today)}).status;
const raw = {plantStatus:'healthy',condition:'healthy',urgency:'none',analysisMode:'plant_checkin',photoComparison:{reliableComparison:true}};
const analysis = {id:'a',plantId:'p',condition:'healthy',recommendations:[],rawResult:raw,createdAt:today.toISOString()};
const recovery = {id:'f',plantId:'p',reason:'recovery_monitoring',status:'scheduled',dueAt:date,taskType:'add_photo',completedPhotoIds:[],createdAt:today.toISOString()};
const previous = {...recovery,id:'prev',status:'completed',result:'improved'};
test('routine soil check is shown as attention, not emergency',()=>{
 const p={...plant,nextAction:'check_soil',nextCheckAt:date};assert.equal(deriveCareActionState(p,[],today).actionType,'check_soil');assert.equal(health(p,analysis),'needs_attention');
});
test('stale water advice requires checking soil again',()=>assert.equal(deriveCareActionState({...plant,nextAction:'water',lastSoilResult:'dry',lastSoilCheckedAt:yesterday},[],today).actionType,'check_soil'));
test('fresh dry soil authorizes water action',()=>assert.equal(deriveCareActionState({...plant,nextAction:'water',lastSoilResult:'dry',lastSoilCheckedAt:date},[],today).actionType,'water'));
test('watering today prevents repeated direct water action',()=>assert.notEqual(deriveCareActionState({...plant,nextAction:'water',lastSoilResult:'dry',lastSoilCheckedAt:date,lastWateredAt:date},[],today).actionType,'water'));
test('routine photo due is shown as attention, not emergency',()=>assert.equal(health({...plant,nextAction:'take_photo'},analysis,[{...recovery,reason:'stable'}]),'needs_attention'));
test('old recovery milestone and ordinary follow-up do not imply recovery',()=>assert.equal(health(plant,analysis,[{...recovery,reason:'stable'}],[{type:'repotted',eventDate:'2020-01-01'}]),'healthy'));
test('real recovery is retained after a first good photo',()=>assert.equal(deriveRepeatedPhotoStatus({previousPlant:{...plant,status:'needs_attention'},incomingCondition:'healthy',incomingRawResult:raw,followUps:[recovery]}),'check_soon'));
test('recovery ends after a second reliable positive photo',()=>{assert.equal(deriveRepeatedPhotoStatus({previousPlant:{...plant,status:'check_soon'},incomingCondition:'healthy',incomingRawResult:raw,followUps:[recovery,previous]}),'healthy');assert.equal(nextReasonAfterPhotoCheck(recovery.reason,raw,[previous],[]),'stable')});
test('recent repotting blocks recovery exit',()=>{const milestones=[{type:'repotted',eventDate:date}];assert.equal(hasRecentRecoveryMilestone(milestones),true);assert.equal(nextReasonAfterPhotoCheck(recovery.reason,raw,[previous],milestones),'recovery_monitoring')});
test('unchanged healthy or unhealthy photo does not claim progress or worsening',()=>{assert.equal(classifyPlantCheckinResult(raw),'stable');assert.equal(classifyPlantCheckinResult({...raw,condition:'needs_attention'}),'stable')});
test('unreliable photo preserves prior status',()=>assert.equal(deriveRepeatedPhotoStatus({previousPlant:{...plant,status:'needs_attention'},incomingCondition:'healthy',incomingRawResult:{...raw,photoComparison:{reliableComparison:false}},followUps:[recovery]}),'needs_attention'));
test('worsening restarts recovery',()=>assert.equal(nextReasonAfterPhotoCheck('stable',{...raw,photoComparison:{reliableComparison:true,observationsWorsened:['leaf loss']}},[],[]),'recovery_monitoring'));
test('damp, wet and unknown soil never recommend water or cure a sick plant',()=>{for(const r of ['slightly_damp','very_wet','not_sure']){const res=calculateSoilCheckCareResolution({...plant,status:'needs_attention'},r,[],[]);assert.notEqual(res.nextAction,'water');assert.equal(res.status,'needs_attention');assert.ok(res.nextCheckAt)}});
test('drainage concern prevents unconditional water for dry soil',()=>assert.notEqual(calculateSoilCheckCareResolution(plant,'dry',[],[{hypothesis:'drainage',status:'confirmed',userResult:'no'}]).nextAction,'water'));
test('recognizes drought-tolerant Haworthiopsis and Mammillaria',()=>{for(const speciesName of ['Haworthiopsis attenuata','Mammillaria'])assert.equal(soilCareProfileForPlant({...plant,speciesName}),'drought_tolerant')});
test('historical recovery recommendation does not override latest healthy analysis',()=>{const old={...analysis,id:'old',createdAt:'2020-01-01',condition:'needs_attention',rawResult:{plantStatus:'needs_attention'}};const c=selectPlantDetailAnalysisContext({plant,analyses:[old,analysis],followUps:[{...previous}],milestones:[]});assert.equal(c.recoveryContext,false);assert.equal(c.meaningfulAnalysis.id,'a')});
test('local calendar date is not shifted by UTC',()=>assert.equal(toDateKey(new Date(2026,11,27,0,10)),'2026-12-27'));
test('healthy AI suggesting a due check shows attention',()=>{const a={...analysis,nextAction:'check_soil',rawResult:{...raw,urgency:'soon',primaryAction:{en:'Check soil today'}}};assert.equal(health({...plant,nextAction:'check_soil'},a),'needs_attention')});
test('old AI watering recommendation does not show immediate emergency',()=>{const a={...analysis,nextAction:'water',rawResult:{...raw,plantStatus:'action_needed',urgency:'today',primaryAction:{en:'Water now'}}};assert.notEqual(health({...plant,nextAction:'water',lastSoilCheckedAt:yesterday},a),'action_needed')});
test('upcoming soil check stays healthy and hides the immediate action',()=>{
 const tomorrow=toDateKey(new Date(today.getTime()+86400000));
 const p={...plant,nextAction:'check_soil',nextCheckAt:tomorrow};
 const action=deriveCareActionState(p,[],today);
 assert.equal(action.status,'upcoming');assert.equal(action.isActionable,false);assert.equal(action.detailMessageKey,'careAction.nextCheckTomorrow');assert.equal(health(p,analysis),'healthy');
});
test('fresh dry soil uses water CTA and matching emergency status',()=>{
 const p={...plant,nextAction:'water',lastSoilResult:'dry',lastSoilCheckedAt:date};
 const action=deriveCareActionState(p,[],today);
 assert.equal(action.labelKey,'actions.water');assert.equal(action.detailMessageKey,'careAction.waterDue');assert.equal(health(p,analysis),'action_needed');
});
