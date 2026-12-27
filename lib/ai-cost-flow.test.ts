import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldAutoRequestRecommendation, shouldEnrichInitialAnalysis, canRefreshFromSavedEvidence, buildRecommendationContextSnapshot, changedContextSince } from "./recommendation-refresh";
import { evaluateRecommendationUpdate } from "./recommendation-update-decision";
import { speciesProfilesPromptContext } from "./species-profiles";
import type { Plant, PlantAnalysisRecord, PlantRecommendationRevision, PlantMilestone } from "@/types/plant";

const plant = { id: "p", speciesName: "Monstera", scientificName: "Monstera deliciosa", status: "healthy", careScheduleStatus: "active", notificationEnabled: false } as Plant;
const start = { plant, homes: [], rooms: [], milestones: [], careEvents: [], hypothesisResolutions: [] };
const snapshot = buildRecommendationContextSnapshot(start);
const analysis: PlantAnalysisRecord = { id: "a", plantId: "p", condition: "healthy", recommendations: [], createdAt: "2026-12-01", rawResult: {
  analysisMode: "initial_add_fast", plantStatus: "healthy", confidence: .9, visualEvidenceSnapshot: { severity: "none", evidenceConfidence: "high" },
  visibleObservations: [{ en: "Firm green leaves" }], recommendationContextBaseline: snapshot
}};
const revision = { id: "r", plantId: "p", analysisId: "a", recommendations: [], contextSnapshot: snapshot, isCurrent: true } as PlantRecommendationRevision;
test("Flow 1: routine first analysis needs no enrichment; uncertainty or significant stress retains AI", () => {
  assert.equal(shouldEnrichInitialAnalysis(analysis), false);
  assert.equal(shouldAutoRequestRecommendation({ analysis, snapshot }), false);
  assert.equal(shouldEnrichInitialAnalysis({ ...analysis, rawResult: { ...analysis.rawResult, confidence: .45 } }), true);
  assert.equal(shouldEnrichInitialAnalysis({ ...analysis, rawResult: { ...analysis.rawResult, plantStatus: "needs_attention" } }), true);
});
test("Flow 2: opening unchanged data, legacy full analysis and weather-only change are free", () => {
  assert.equal(shouldAutoRequestRecommendation({ analysis, currentRevision: revision, snapshot }), false);
  assert.equal(shouldAutoRequestRecommendation({ analysis: { ...analysis, rawResult: { analysisMode: "initial" } }, snapshot }), false);
  assert.equal(shouldAutoRequestRecommendation({ analysis, currentRevision: revision, snapshot: { ...snapshot, weather: { heatLevel: "extreme" } as never } }), false);
  const moved = buildRecommendationContextSnapshot({ ...start, plant: { ...plant, positionInRoom: "windowsill" } });
  assert.equal(shouldAutoRequestRecommendation({ analysis, snapshot: moved }), true);
});
test("Flow 3: watering and soil check do not trigger AI or masquerade as repotting", () => {
  const watered = { id: "w", plantId: "p", type: "watered", eventDate: "2026-12-27", createdAt: "2026-12-27" } as PlantMilestone;
  const checked = buildRecommendationContextSnapshot({ ...start, plant: { ...plant, lastWateredAt: "2026-12-27", lastSoilCheckedAt: "2026-12-27", lastSoilResult: "dry" }, milestones: [watered] });
  assert.equal(changedContextSince(snapshot, checked).care.repotting, false);
  assert.equal(changedContextSince(snapshot, checked).care.watering, true);
  assert.equal(shouldAutoRequestRecommendation({ analysis, currentRevision: revision, snapshot: checked }), false);
  const repotted = buildRecommendationContextSnapshot({ ...start, milestones: [{ ...watered, type: "repotted" }] });
  assert.equal(changedContextSince(snapshot, repotted).care.repotting, true);
  assert.equal(shouldAutoRequestRecommendation({ analysis, currentRevision: revision, snapshot: repotted }), true);
});
test("Flow 4: ambiguous comparison does not request another review; urgent independent evidence remains actionable", () => {
  const previous = {...analysis, rawResult: { ...analysis.rawResult, analysisMode: "initial" }};
  const inconclusive = {...analysis, rawResult: { ...analysis.rawResult, analysisMode: "plant_checkin", plantStatus: "watch" as const, checkinResult: "unclear", photoComparison: { reliableComparison: false, recommendationChanges: ["Different angle"] } }};
  assert.equal(evaluateRecommendationUpdate({ checkin: inconclusive, previousMeaningfulAnalysis: previous }).decision, "insufficient_data");
  const urgent = {...inconclusive, nextAction: "check_soil" as const, rawResult: { ...inconclusive.rawResult, plantStatus: "action_needed" as const, urgency: "today" as const, careRightNow: [{ action: { en: "Check visible damage" } }] }};
  assert.equal(evaluateRecommendationUpdate({ checkin: urgent, previousMeaningfulAnalysis: previous }).decision, "refresh_required");
});
test("Known visual evidence supports text-only update, not new species or low confidence", () => {
  assert.equal(canRefreshFromSavedEvidence(analysis), true);
  assert.equal(canRefreshFromSavedEvidence(analysis, true), false);
  assert.equal(canRefreshFromSavedEvidence({ ...analysis, rawResult: { ...analysis.rawResult, confidence: .2 } }), false);
  assert.deepEqual(JSON.parse(speciesProfilesPromptContext({ scientificName: "Monstera deliciosa" })).map((p:{id:string}) => p.id), ["monstera_deliciosa"]);
  assert.equal(JSON.parse(speciesProfilesPromptContext()).length, 3);
});
