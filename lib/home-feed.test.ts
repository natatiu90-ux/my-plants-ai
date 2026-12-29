import { test } from "node:test";
import assert from "node:assert/strict";
import { detailAction, homeFeed, homeRow, summaryText } from "./home-feed";
import type { Plant, PlantFollowUp } from "@/types/plant";

const today = "2026-12-29";
const now = new Date(today + "T12:00:00");
const tomorrow = "2026-12-30";
const base: Plant = {
  id: "p", speciesName: "Croton", scientificName: "", status: "healthy",
  statusLabelKey: "status.doingGreat", messageKey: "careAction.noAction",
  nextAction: null, careScheduleStatus: "active", notificationEnabled: true
};
const photo: PlantFollowUp = {
  id: "a", plantId: "p", reason: "after_repotting", taskType: "add_photo",
  status: "scheduled", dueAt: today, completedPhotoIds: [], createdAt: today
};
const dry = {nextAction:"water",lastSoilCheckedAt:today,lastSoilResult:"dry"} as const;
function row(patch: Partial<Plant>, followUps: PlantFollowUp[] = []) {
  return homeRow({plant:{...base,...patch}, milestones:[], resolutions:[], followUps},now);
}

test("six plants, four today, five tasks, with stable order and earlier checks first",()=>{
  const rows = [row({},[photo]),row({nextCheckAt:tomorrow}),row(dry),row({nextCheckAt:today}),
    row({nextCheckAt:"2026-12-28"},[photo]),row({},[{...photo,dueAt:"2027-01-03"}])];
  const feed = homeFeed(rows);
  assert.deepEqual(feed.sorted.map(x=>rows.indexOf(x)),[2,4,3,0,1,5]);
  assert.equal(feed.count,4);
  assert.equal(feed.total,5);
  assert.equal(summaryText(feed.total,feed.count,true),"Сегодня 5 дел для 4 растений");
});
test("soil and photo remain independent before and after each action",()=>{
  const due = row({nextCheckAt:today},[photo]);
  assert.equal(due.health.status,"adapting");
  assert.deepEqual(due.tasks,["check_soil","add_photo"]);
  assert.deepEqual(row({nextCheckAt:tomorrow,lastSoilResult:"slightly_damp",lastSoilCheckedAt:today},[photo]).tasks,["add_photo"]);
  assert.deepEqual(row({nextCheckAt:today},[{...photo,status:"completed"}]).tasks,["check_soil"]);
  assert.deepEqual(row({nextCheckAt:tomorrow},[{...photo,status:"skipped"}]).tasks,[]);
  assert.equal(row({nextCheckAt:today}).health.status,"healthy");
});
test("only today's verified dry check can offer watering",()=>{
  assert.deepEqual(row(dry,[photo]).tasks,["water","add_photo"]);
  for (const patch of [{lastWateredAt:today},{lastSoilCheckedAt:"2026-12-28"},{lastSoilResult:"very_wet" as const}]) {
    assert.deepEqual(row({...dry,...patch}).tasks,["check_soil"]);
  }
  assert.deepEqual(row({lastWateredAt:today,nextCheckAt:tomorrow},[photo]).tasks,["add_photo"]);
});
test("one photo entry point and earliest upcoming date",()=>{
  assert.deepEqual(row({},[photo,photo]).tasks,["add_photo"]);
  const item=row({nextCheckAt:"2027-01-02"},[{...photo,dueAt:tomorrow}]);
  assert.equal(item.nextPhoto,true);
  assert.equal(item.nextDate,tomorrow);
  assert.equal(homeFeed([item]).count,0);
});
test("localized counts include zero and teens",()=>{
  assert.equal(summaryText(0,0,true),"На сегодня всё готово");
  assert.equal(summaryText(2,1,true),"Сегодня 2 дела для 1 растения");
  assert.equal(summaryText(12,11,true),"Сегодня 12 дел для 11 растений");
  assert.equal(summaryText(1,1,false),"Today: 1 task for 1 plant");
});

test("detail keeps a healthy badge for routine soil checks",()=>{
  const item=row({nextCheckAt:today});
  assert.equal(item.health.status,"healthy");
  assert.equal(detailAction(item),"check_soil");
  assert.equal(item.futureSoil,undefined);
});
test("detail uses the feed priority, including after confirmed watering",()=>{
  for (const [patch,expected] of [
    [{nextCheckAt:today},"check_soil"],[dry,"water"],[{lastWateredAt:today,nextCheckAt:tomorrow},"add_photo"]
  ] as const) {
    const item=row(patch,[photo]);
    assert.equal(detailAction(item),expected);
    assert.equal(item.tasks[0],expected);
  }
});
test("future recovery photo offers reminder, never a task today",()=>{
  const item=row({},[{...photo,reason:"recovery_monitoring",dueAt:tomorrow}]);
  assert.equal(detailAction(item),"remind");
  assert.equal(item.futurePhoto,tomorrow);
  assert.equal(item.tasks.length,0);
  assert.equal(detailAction(row({},[{...photo,status:"completed"}])),null);
});
test("detail still allows a separate soil check when a photo is due",()=>{
  const item=row({nextCheckAt:today},[photo]);
  assert.equal(item.tasks.includes("check_soil"),true);
  assert.equal(item.tasks.includes("add_photo"),true);
  assert.equal(item.futurePhoto,undefined);
});

import { effectivePhotoFollowUps, missingPhotoSchedule } from "./plant-follow-ups";
import type { PlantAnalysisRecord, PlantMilestone } from "@/types/plant";

test("only missing follow-up relation switches to history",()=>{
  const message="Could not find the table 'public.plant_follow_ups' in the schema cache";
  assert.ok(missingPhotoSchedule({code:"PGRST205",message}));
  assert.ok(missingPhotoSchedule({code:"42P01",message:'relation "plant_follow_ups" does not exist'}));
  for (const code of ["42501","PGRST204","PGRST002",""]) assert.equal(missingPhotoSchedule({code,message}),false);
  assert.equal(missingPhotoSchedule({code:"PGRST205",message:"public.other"}),false);
  assert.equal(missingPhotoSchedule(null),false);
});

test("history restores both tasks, then reschedules only photo after a check-in",()=>{
  const repot={id:"m",plantId:"p",type:"repotted",createdAt:"2026-12-21"} as PlantMilestone;
  const check={id:"c",plantId:"p",createdAt:today,rawResult:{analysisMode:"plant_checkin",checkinResult:"unclear"}} as PlantAnalysisRecord;
  const fromHistory=(history:PlantAnalysisRecord[])=>row({nextCheckAt:today},effectivePhotoFollowUps(base,[],history,[repot]));
  const before=fromHistory([]);
  assert.deepEqual(before.tasks,["check_soil","add_photo"]);
  assert.equal(homeFeed([before]).total,2);
  const after=fromHistory([check]);
  assert.deepEqual(after.tasks,["check_soil"]);
  assert.equal(detailAction(after),"check_soil");
  assert.equal(after.futurePhoto,"2027-01-05");
  assert.equal(homeFeed([after]).total,1);
});
