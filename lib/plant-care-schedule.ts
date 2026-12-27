import type { Plant, PlantAction } from "@/types/plant";
import { addDays, toDateKey } from "./date-format";

type SoilSchedule = { nextAction: PlantAction; nextCheckAt: string };
function checkedDate(now: Date, days: number) {
  return toDateKey(addDays(now, Math.max(0, Math.min(60, Math.round(days)))));
}

// Initial visual analysis is only a provisional soil schedule. A request to
// take another photo is never a soil interval or permission to water.
export function initialSoilSchedule(action?: PlantAction, days?: number | null, wateredAt?: string, now = new Date()): SoilSchedule {
  // A photo alone cannot establish when the soil was last wet.
  if (!wateredAt && action !== "take_photo") return { nextAction: "check_soil", nextCheckAt: toDateKey(now) };
  const base = wateredAt ? new Date(`${wateredAt.slice(0, 10)}T12:00:00`) : now;
  const interval = action === "take_photo" || days == null || !Number.isFinite(days) ? 4 : days;
  return { nextAction: action === "water" || action === "check_soil" ? "check_soil" : null, nextCheckAt: checkedDate(base, interval) };
}

// Recommendation enrichment may seed a missing routine, but photo check-ins
// and established/paused routines are never rescheduled by generated advice.
export function recommendationSoilSchedule(plant: Plant, raw: Record<string, unknown>, sourceMode?: unknown, now = new Date()): SoilSchedule | null {
  if (sourceMode === "plant_checkin" || raw.analysisMode === "plant_checkin" ||
      plant.careScheduleStatus === "paused" || plant.nextCheckAt || plant.lastWateredAt || plant.lastSoilCheckedAt ||
      plant.nextAction === "water" || plant.nextAction === "check_soil" || raw.nextAction === "take_photo") return null;
  if (raw.nextAction !== "water" && raw.nextAction !== "check_soil" && typeof raw.nextCheckInDays !== "number") return null;
  return initialSoilSchedule(raw.nextAction === "water" || raw.nextAction === "check_soil" ? raw.nextAction : null, typeof raw.nextCheckInDays === "number" ? raw.nextCheckInDays : null, undefined, now);
}
