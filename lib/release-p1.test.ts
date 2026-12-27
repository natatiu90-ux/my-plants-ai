import { test } from "node:test";
import assert from "node:assert/strict";
import { guardBucket, planSlot } from "./preview-ai-slots";
import { waitForAdmission } from "./analysis-wait";
import { buildPlantTimeline } from "./plant-timeline";
import { mapCareEvent } from "./repositories/mappers";

const busy = () => new Response(null,{status:429,headers:{"X-Plant-AI-State":"pending"}});
test("Busy then cache hit resolves without a manual retry",async()=>{
  let calls=0;
  const r=await waitForAdmission(async()=>++calls<3?busy():new Response("cached"),undefined,async()=>{});
  assert.equal(await r.text(),"cached");
  assert.equal(calls,3);
});
test("Quota, upstream errors and network failures are not replayed",async()=>{
  let calls=0;
  for (const status of [429,503]) await waitForAdmission(async()=>{calls++;return new Response(null,{status})},undefined,async()=>{});
  await assert.rejects(waitForAdmission(async()=>{calls++;throw Error("offline")}),/offline/);
  assert.equal(calls,3);
});
test("Cancel stops queued retries",async()=>{
  const c=new AbortController();
  let calls=0;
  await assert.rejects(waitForAdmission(async()=>{calls++;return busy()},c.signal,async()=>c.abort()));
  assert.equal(calls,1);
});
test("Busy response has a bounded wait",async()=>{
  let waits=0;
  const result=await waitForAdmission(async()=>busy(),undefined,async ms=>{waits+=ms});
  assert.equal(waits,60000);
  assert.equal(result.status,429);
});
test("Two workers contend for one production slot isolated from Preview",async()=>{
  const preview=guardBucket("preview","fix/ai-analysis-terra-preview");
  const prod=guardBucket("production","main");
  assert.ok(prod && preview && prod!==preview);
  assert.equal(guardBucket("production"),prod);
  assert.equal(guardBucket("development"),null);
  const files=new Map<string,string>();
  async function worker(){
    const slot=planSlot([],"same",Date.now());
    if(slot.kind!=="new") throw Error("missing lock");
    await Promise.resolve();
    const path=prod+"/"+slot.slot+".lock";
    if(files.has(path))return "pending";
    files.set(path,"claimed");
    return "new";
  }
  assert.deepEqual(await Promise.all([worker(),worker()]),["new","pending"]);
});
const day="2026-12-27";
const plantId="p";
const milestones=["09","11"].map(h=>({plantId,id:h,type:"soil_checked" as const,eventDate:day,createdAt:day+"T"+h+":00:00Z",isManual:true,note:h}));
const rows=milestones.map(m=>mapCareEvent({id:"care"+m.id,plant_id:plantId,type:"soil_checked",event_date:day+"T12:00:00Z",created_at:m.createdAt,metadata:{milestoneId:m.id}}));
test("Distinct soil checks survive reload, one timeline entry each, most recent first",()=>{
  const events=buildPlantTimeline({plantId,milestones,careEvents:[...rows,rows[0]]});
  assert.deepEqual(events.map(e=>e.id),["plant_milestones:11","plant_milestones:09"]);
});
test("Legacy checks and same-day watering stay in order without duplicate pairs",()=>{
  const careEvents=rows.map(e=>({...e,metadata:undefined}));
  const watering={id:"w",type:"watered" as const,createdAt:day,plantId,metadata:{source:"direct_water",recordedAt:day+"T10:00:00Z"}};
  assert.deepEqual(buildPlantTimeline({plantId,milestones,careEvents:[...careEvents,watering]}).map(e=>e.kind),["soil_check","watering","soil_check"]);
  assert.equal(buildPlantTimeline({plantId,careEvents}).length,2);
});
test("Stored photo times keep separate batches and a later check-in in order",()=>{
  const photos=["08","10"].map(h=>({id:h,plantId,type:"overview" as const,createdAt:day,recordedAt:day+"T"+h+":00:00Z",url:"",isCover:false}));
  const analyses=[{id:"a",plantId,condition:"healthy" as const,nextAction:null,summary:{en:"OK",ru:"Хорошо"},recommendations:[],rawResult:{analysisMode:"plant_checkin" as const},createdAt:day,recordedAt:day+"T10:01:00Z"}];
  const events=buildPlantTimeline({plantId,milestones,photos,analyses});
  assert.deepEqual(events.map(e=>e.kind),["soil_check","checkin_completed","photo_added","soil_check","photo_added"]);
});
