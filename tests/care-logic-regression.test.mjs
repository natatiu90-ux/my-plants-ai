import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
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

const {plantNeedsAttentionToday} = await import('../lib/plant-health-status.ts');
const {isNormalPigmentationObservation} = await import('../lib/plant-visual-evidence.ts');
const {deriveConversationalCareState} = await import('../lib/conversational-care.ts');
const {persistRecommendationRevision,legacyRevisionMetadataKey} = await import('../lib/recommendation-revision-persistence.ts');
const {mapRecommendationRevision} = await import('../lib/repositories/mappers.ts');
test('P1: planned soil check does not count as attention today even with a recovery badge',()=>{
 const tomorrow=toDateKey(new Date(today.getTime()+86400000));
 const care=deriveCareActionState({...plant,nextAction:'check_soil',nextCheckAt:tomorrow},[],today);
 assert.equal(plantNeedsAttentionToday(care,'needs_attention',[{...recovery,dueAt:tomorrow}],today),false);
 assert.equal(plantNeedsAttentionToday(care,'needs_attention',[recovery],today),true);
 assert.equal(plantNeedsAttentionToday(care,'action_needed',[],today),true);
 assert.equal(plantNeedsAttentionToday(deriveCareActionState({...plant,nextAction:'check_soil',nextCheckAt:date},[],today),'needs_attention',[],today),true);
});
test('P1: ordinary croton pattern is not a concern in either language',()=>{
 for(const s of ['The leaves retain their green, yellow and red patterns.','Листья сохраняют зелёную, жёлтую и красную окраску.','Natural variegation']) assert.equal(isNormalPigmentationObservation(s),true);
 for(const s of ['Yellow leaves','Variegated leaves are wilting','Пёстрая окраска, но листья желтеют','Green/yellow pattern with dry edges']) assert.equal(isNormalPigmentationObservation(s),false);
 const a={...analysis,rawResult:{...raw,plantStatus:'needs_attention',visibleObservations:[{en:'The leaves retain their green, yellow and red patterns.'}],visualEvidenceSnapshot:{concerns:['Natural variegation'],severity:'minor'}}};
 const input={plant,analysis:a,milestones:[],hypothesisResolutions:[],locale:'en'};
 assert.equal(deriveConversationalCareState(input).concern,null);
 assert.equal(deriveConversationalCareState({...input,analysis:{...a,rawResult:{...a.rawResult,visibleObservations:[...a.rawResult.visibleObservations,{en:'Dry brown edges'}]}}}).concern,'Dry brown edges');
});
test('P1: current revision RPC persists and handles unchanged response',async()=>{
 for(const created of [true,false]) assert.deepEqual(await persistRecommendationRevision(async()=>({data:{revision_id:'r',created,unchanged:!created},error:null}),{}),{revisionId:'r',created,unchanged:!created});
});
test('P1: legacy revision RPC fallback preserves metadata on reload',async()=>{
 const calls=[]; const args={target_plant_id:'p',source_analysis_id:'a',context_snapshot_input:{soil:'dry'},prompt_version_input:'v4',reason_type_input:'manual_refresh',recommendation_version_input:4,impact_level_input:'minor'};
 const out=await persistRecommendationRevision(async(a)=>{calls.push(a);return calls.length===1?{data:null,error:{code:'PGRST202'}}:{data:'revision-id',error:null}},args);
 assert.equal(out.revisionId,'revision-id');assert.equal(calls.length,2);
 const snapshot=calls[1].context_snapshot_input;assert.equal(snapshot[legacyRevisionMetadataKey].promptVersion,'v4');
 const mapped=mapRecommendationRevision({id:'revision-id',plant_id:'p',analysis_id:'a',recommendations:[],context_snapshot:snapshot,is_current:true,created_at:today.toISOString()});
 assert.equal(mapped.promptVersion,'v4');assert.equal(mapped.reasonType,'manual_refresh');assert.equal(mapped.recommendationVersion,4);assert.deepEqual(mapped.contextSnapshot,{soil:'dry'});
});
test('P1: permission errors are not bypassed and missing RPC fails visibly',async()=>{
 let n=0; await assert.rejects(persistRecommendationRevision(async()=>{n++;return {data:null,error:{code:'42501',message:'Permission denied'}}},{}),/42501/);assert.equal(n,1);
 n=0;await assert.rejects(persistRecommendationRevision(async()=>{n++;return {data:null,error:{code:'PGRST202',message:'Not found'}}},{}),/PGRST202/);assert.equal(n,2);
});
test('P1: a concurrent current-revision conflict gets one bounded retry',async()=>{
 let n=0;const res=await persistRecommendationRevision(async()=>++n===1?{data:null,error:{code:'23505',message:'plant_recommendation_revisions_one_current_idx'}}:{data:{revision_id:'r',created:true},error:null},{});assert.equal(n,2);assert.equal(res.revisionId,'r');
});

test('new plant uses persisted analysis ID, not a synthetic local ID', () => {
 const source = readFileSync(new URL('../data/PlantStore.tsx', import.meta.url), 'utf8');
 const addPlant = source.slice(source.indexOf('const addPlant = useCallback'), source.indexOf('const addPlant = useCallback') + 18000);
 assert.match(addPlant, /analysisRecord = await runPostCreateStage\("save_analysis"/);
 assert.match(addPlant, /analyses: \[\.\.\.\(analysisRecord \? \[analysisRecord\]/);
 assert.doesNotMatch(addPlant, /id: `\$\{plant\.id\}-analysis-/);
});

const {initialSoilSchedule,recommendationSoilSchedule} = await import('../lib/plant-care-schedule.ts');
const {effectivePhotoFollowUps,isDerivedPhotoFollowUp} = await import('../lib/plant-follow-ups.ts');
const fixedDate = new Date(2026,11,27,12);
const watered = {...plant,lastWateredAt:'2026-12-27',lastSoilCheckedAt:'2026-12-27',lastSoilResult:'dry',nextAction:null,nextCheckAt:'2026-12-30',notificationDueCycleKey:'existing-cycle'};
const unclearPhoto = {...raw,plantStatus:'needs_attention',nextAction:'take_photo',photoComparison:{reliableComparison:false}};
test('P1: initial photo request cannot become a soil reminder or direct watering',()=>{
 assert.deepEqual(initialSoilSchedule('take_photo',14,undefined,fixedDate),{nextAction:null,nextCheckAt:'2026-12-31'});
 assert.equal(initialSoilSchedule('water',0,undefined,fixedDate).nextAction,'check_soil');
});
test('P1: recommendation enrichment cannot overwrite soil state with photo interval',()=>{
 for (const action of ['take_photo','water','check_soil','none']) assert.equal(recommendationSoilSchedule(watered,{nextAction:action,nextCheckInDays:14},'plant_checkin',fixedDate),null);
 assert.equal(recommendationSoilSchedule(watered,{nextAction:'check_soil',nextCheckInDays:14},'initial',fixedDate),null);
 assert.equal(recommendationSoilSchedule({...plant,careScheduleStatus:'paused'},{nextAction:'check_soil',nextCheckInDays:2},'initial',fixedDate),null);
});
test('P1: photo check-in writes visual status only, even after watering while analysis runs',()=>{
 const source=readFileSync(new URL('../data/PlantStore.tsx',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('const savePlantAnalysis ='),source.indexOf('const completePhotoFollowUp ='));
 assert.match(block,/repositories\.plants\.updateVisualStatus/);
 assert.doesNotMatch(block,/updateRecommendationState|nextCheckAt:|notificationDueCycleKey:/);
 const repo=readFileSync(new URL('../lib/repositories/supabase-repositories.ts',import.meta.url),'utf8');
 const api=repo.slice(repo.indexOf('async updateVisualStatus'),repo.indexOf('async updateRecommendationState'));
 assert.match(api,/\.update\(\{ status \}\)/);assert.doesNotMatch(api,/syncSoilCheckReminder/);
});
test('P1: unclear photo schedules another photo in seven days, not now',()=>{
 const latest={...analysis,id:'checkin',createdAt:'2026-12-27T12:00:00Z',nextAction:'take_photo',rawResult:unclearPhoto};
 const milestones=[{id:'repot',plantId:'p',type:'repotted',eventDate:'2026-12-26',createdAt:'2026-12-26T12:00:00Z'}];
 const f=effectivePhotoFollowUps(watered,[],[latest],milestones);
 assert.equal(f[0].dueAt,'2027-01-03');assert.equal(f[0].reason,'after_repotting');assert.equal(f[1].result,'unclear');assert.equal(isDerivedPhotoFollowUp(f[0]),true);
 const action=deriveCareActionState(watered,[],fixedDate,{photoFollowUps:f});
 assert.equal(action.status,'upcoming');assert.equal(action.dueAt,'2026-12-30');
 assert.equal(plantNeedsAttentionToday(action,'adapting',f,fixedDate),false);
 assert.equal(derivePlantHealthStatus({plant:watered,analysis:latest,careActionState:action,followUps:f,milestones,now:fixedDate}).status,'adapting');
});
test('P1: due photo independent of soil schedule, soil/watering takes priority when both due',()=>{
 const f=[{...recovery,dueAt:'2026-12-27'}];
 assert.equal(deriveCareActionState(watered,[],fixedDate,{photoFollowUps:f}).actionType,'take_photo');
 assert.equal(deriveCareActionState(watered,[],fixedDate,{photoFollowUps:f}).dueAt,'2026-12-27');
 assert.equal(deriveCareActionState({...watered,nextCheckAt:'2026-12-27'},[],fixedDate,{photoFollowUps:f}).actionType,'check_soil');
 assert.equal(deriveCareActionState({...watered,lastWateredAt:'2026-12-23',nextAction:'water',nextCheckAt:undefined},[],fixedDate,{photoFollowUps:f}).actionType,'water');
});
test('P1: stored follow-up wins over derived history and no fallback during loading',()=>{
 assert.deepEqual(effectivePhotoFollowUps(watered,[recovery],[analysis],[],true),[recovery]);
 assert.deepEqual(effectivePhotoFollowUps(watered,[],[analysis],[],false),[]);
});
test('P1: no fake recovery completion from an unclear photo-only reminder',()=>{
 assert.equal(deriveRepeatedPhotoStatus({previousPlant:watered,incomingCondition:'needs_attention',incomingRawResult:unclearPhoto,followUps:[recovery]}),'healthy');
});
