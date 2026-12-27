import { test } from "node:test";
import assert from "node:assert/strict";
import { retainStep } from "./analysis-retry";
import { buildPlantTimeline } from "./plant-timeline";
import { translated } from "./analysis-locale";
import { saveAddPlantDraft, loadAddPlantDraft, clearAddPlantDraft, hasUnfinishedAddPlantDraft, type AddPlantDraft } from "./add-plant-draft";
import type { PlantAnalysisRecord } from "../types/plant";

test("Retry a failed save with the same paid result, including simultaneous clicks",async()=>{
  const step = retainStep<number>();
  let calls=0, writes=0;
  async function submit(){
    const result = await step.run("plant-photo",async()=>++calls);
    if (++writes===1) throw Error("database unavailable");
    return result;
  }
  await assert.rejects(submit(),/database/);
  assert.deepEqual(await Promise.all([submit(),submit()]),[1,1]);
  assert.equal(calls,1);
  assert.equal(await step.run("other",async()=>++calls),2);
});
test("A failed analysis remains retryable",async()=>{
  const step=retainStep<string>();
  await assert.rejects(step.run("a",async()=>{throw Error("offline")}));
  assert.equal(await step.run("a",async()=>"ok"),"ok");
});
test("Timeline follows active language; no foreign fallback in AI copy",()=>{
  const analyses=[{id:"a",plantId:"p",createdAt:"2026-12-27",rawResult:{analysisMode:"plant_checkin",photoComparison:{message:{en:"New growth",ru:"Новый рост"}}}}] as PlantAnalysisRecord[];
  assert.equal(buildPlantTimeline({plantId:"p",analyses,locale:"en"})[0].body,"New growth");
  assert.equal(buildPlantTimeline({plantId:"p",analyses,locale:"ru"})[0].body,"Новый рост");
  assert.equal(translated({ru:"Новый рост"},"en"),"");
});
test("Reload restores review, room position and paid result only for the draft owner",()=>{
  const storage=new Map<string,string>();
  Object.defineProperty(globalThis,"window",{configurable:true,value:{localStorage:{
    getItem:(k:string)=>storage.get(k), setItem:(k:string,v:string)=>storage.set(k,v),removeItem:(k:string)=>storage.delete(k)
  }}});
  try {
    const draft={draftId:"d",step:"details",selectedPhotos:[{storageId:"photo",url:"blob:test"}],identifiedPlantDraft:{roomId:"room",positionInRoom:"near_window"},analysisResult:{species:"Croton"}} as unknown as AddPlantDraft;
    saveAddPlantDraft(draft,"a");
    assert.equal(hasUnfinishedAddPlantDraft("b"),false);
    const restored=loadAddPlantDraft("a");
    assert.deepEqual(restored?.identifiedPlantDraft,draft.identifiedPlantDraft);
    assert.deepEqual(restored?.analysisResult,draft.analysisResult);
    assert.equal(restored?.selectedPhotos[0].url,undefined);
    clearAddPlantDraft("a");
    assert.equal(hasUnfinishedAddPlantDraft("a"),false);
  } finally {Reflect.deleteProperty(globalThis,"window");}
});
