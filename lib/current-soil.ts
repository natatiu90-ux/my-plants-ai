import type { Plant, PlantCareEvent, PlantHypothesisResolution } from "../types/plant";

// Date-only fields cannot order two actions on the same day. Use the store's
// newest-first care events, retaining the original records for the timeline.
export function currentSoil(plant: Plant | undefined, events: PlantCareEvent[], resolutions: PlantHypothesisResolution[]) {
  const watered = plant?.lastWateredAt?.slice(0, 10);
  if (!plant || !watered) return { plant, resolutions };
  const checked = plant.lastSoilCheckedAt?.slice(0, 10);
  const recent = events.find(e => e.createdAt.slice(0, 10) === watered && (e.type === "watered" || e.type === "soil_checked"));
  const laterCheck = checked && (checked > watered || (checked === watered && recent?.type === "soil_checked" &&
    events.some(e => e.type === "watered" && e.createdAt.slice(0, 10) === watered)));
  return {
    plant: laterCheck ? plant : { ...plant, lastSoilResult: undefined, lastSoilCheckedAt: undefined },
    resolutions: resolutions.filter(r => r.hypothesis !== "soil_condition" ||
      (laterCheck && r.userResult === plant.lastSoilResult && r.resolvedAt.slice(0, 10) >= watered))
  };
}

// A future check is routine. Do not revive a pre-watering soil hypothesis
// from generic photo copy after currentSoil has superseded the old reading.
export function soilQuestionSettled(plant: Pick<Plant,"lastWateredAt"|"lastSoilCheckedAt"|"lastSoilResult">, phase?: string) {
  return (phase === "upcoming" || phase === "completed") &&
    Boolean((plant.lastWateredAt && !plant.lastSoilCheckedAt) || plant.lastSoilResult === "slightly_damp");
}
