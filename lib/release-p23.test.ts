import { test } from "node:test";
import assert from "node:assert/strict";
import { initialSoilSchedule } from "./plant-care-schedule";
import { deriveCareActionState } from "./plant-action-eligibility";
import { derivePlantHealthStatus, plantNeedsAttentionToday } from "./plant-health-status";
import { distinctRoomOptions } from "./home-room-context";
import { buildPlantTimeline } from "./plant-timeline";
import { calculateSoilCheckCareResolution } from "./soil-care";
import { localDay } from "./date-format";
import { dueAtForFollowUp } from "./plant-follow-ups";
import { expiredObjects, hour } from "./preview-ai-slots";
import type { Plant, PlantAnalysisRecord, Room } from "../types/plant";
const now = new Date("2026-12-27T00:15:00");
const plant = {id:"p",speciesName:"Croton",status:"healthy",nextAction:"check_soil",nextCheckAt:"2027-01-10",careScheduleStatus:"needs_first_check"} as Plant;
test("No watering history: verify now even with a fourteen-day suggestion",()=>{
  assert.deepEqual(initialSoilSchedule("water",14,undefined,now),{nextAction:"check_soil",nextCheckAt:"2026-12-27"});
  assert.equal(deriveCareActionState(plant,[],now).status,"due");
  assert.equal(deriveCareActionState({...plant,lastSoilCheckedAt:"2026-12-26"},[],now).status,"upcoming");
});
test("A warm room alone cannot substantiate a heat forecast",()=>{
  const room={temperatureRelative:"warm",lightLevel:"bright_indirect",directSun:"midday"} as Room;
  for(const answer of ["dry","slightly_damp"] as const){
    const msg=calculateSoilCheckCareResolution({...plant,positionInRoom:"window_sill"},answer,[],[],{room}).message;
    assert.doesNotMatch(msg.en+" "+msg.ru,/жар|hot|heat/i);
  }
});
test("Attention badges track due plants while a future concern remains visible",()=>{
  const p={...plant,status:"needs_attention" as const,careScheduleStatus:"active" as const};
  for(const due of [false,true]){
    const care=deriveCareActionState({...p,nextCheckAt:due?"2026-12-27":p.nextCheckAt},[],now);
    const health=derivePlantHealthStatus({plant:p,careActionState:care,now}).status;
    assert.equal(health,due?"needs_attention":"watch");
    assert.equal(plantNeedsAttentionToday(care,health,[],now),due);
  }
});
test("Unknown care dates survive the timeline without inventing actions",()=>{
  const milestones=(["watering_unknown","repotting_unknown"] as const).map(type=>({id:type,type,plantId:"p",eventDate:null,createdAt:now.toISOString()}));
  const events=buildPlantTimeline({plantId:"p",milestones});
  assert.equal(events.length,2);
  assert.ok(events.every(e=>e.kind.endsWith("_unknown") && e.occurredAt===null));
});
test("Local midnight preserves the day for recovery and absolute photo times",()=>{
  assert.equal(localDay(now.toISOString()),"2026-12-27");
  assert.equal(localDay("2026-12-26"),"2026-12-26");
  assert.equal(dueAtForFollowUp("after_repotting",now.toISOString()),dueAtForFollowUp("after_repotting",now));
});
test("Cleanup ignores active locks, foreign files and malformed timestamps",()=>{
  const stale=new Date(+now-3*hour).toISOString();
  const ok="7."+"a".repeat(64)+".ok";
  assert.deepEqual(expiredObjects([{name:ok,created_at:stale},{name:"1.lock",created_at:now.toISOString()},{name:"2.lock",created_at:"?"},{name:"other",created_at:stale}],+now),[ok]);
});
test("Localised room aliases preserve the selected id and distinct homes",()=>{
  const rooms=["Living room"," Гостиная ","Living room"].map((name,i)=>({id:String(i),name,homeId:i===2?"b":"a"}));
  assert.deepEqual(distinctRoomOptions(rooms,"1").map(r=>r.id),["1","2"]);
});
test("A supported concern changes healthy to watch without creating a watering task",()=>{
  const analysis={createdAt:"2026-12-27",condition:"healthy",nextAction:null,recommendations:[],rawResult:{plantStatus:"healthy",hypotheses:[{type:"pests",status:"supported",confidence:0.8}]}} as unknown as PlantAnalysisRecord;
  assert.equal(derivePlantHealthStatus({plant,analysis,now}).status,"watch");
});

import { soilQuestionSettled } from "./current-soil";
test("Upcoming soil checks do not revive the resolved dry-soil hypothesis",()=>{
  const watered = {lastWateredAt:"2026-12-27"};
  assert.equal(soilQuestionSettled(watered,"upcoming"),true);
  assert.equal(soilQuestionSettled(watered,"due"),false);
  assert.equal(soilQuestionSettled({...watered,lastSoilCheckedAt:"2026-12-28",lastSoilResult:"very_wet"},"upcoming"),false);
});
