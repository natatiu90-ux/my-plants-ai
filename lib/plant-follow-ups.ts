import { addDays, toDateKey, localDay } from "./date-format";
import type { Plant, PlantAnalysisRecord, PlantFollowUp, PlantFollowUpReason, PlantFollowUpResult, PlantFollowUpTaskType, PlantMilestone } from "../types/plant";

export const FOLLOW_UP_REMINDER_TYPE = "follow_up_task";
export const DEFAULT_FOLLOW_UP_TASK_TYPE: PlantFollowUpTaskType = "add_photo";

export function requiredInputsForFollowUp(taskType: PlantFollowUpTaskType = DEFAULT_FOLLOW_UP_TASK_TYPE): PlantFollowUp["requiredInputs"] {
  return [{ type: taskType }];
}

export function followUpIntervalDays(reason: PlantFollowUpReason, result?: PlantFollowUpResult | null) {
  if (result === "worse") return 5;
  if (result === "unclear") return 7;

  switch (reason) {
    case "after_repotting":
      return result === "stable" || result === "improved" ? 14 : 8;
    case "after_pruning":
      return result === "stable" || result === "improved" ? 21 : 12;
    case "recovery_monitoring":
      return result === "stable" || result === "improved" ? 21 : 14;
    case "species_uncertain":
      return 14;
    case "stable":
      return 30;
    default:
      return 14;
  }
}

export function dueAtForFollowUp(reason: PlantFollowUpReason, fromDate: string | Date = new Date()) {
  const base = typeof fromDate === "string" ? new Date(`${localDay(fromDate)}T12:00:00`) : fromDate;
  return toDateKey(addDays(base, followUpIntervalDays(reason)));
}

export function nextFollowUpDate(reason: PlantFollowUpReason, result: PlantFollowUpResult, fromDate: string | Date = new Date()) {
  const base = typeof fromDate === "string" ? new Date(`${localDay(fromDate)}T12:00:00`) : fromDate;
  return toDateKey(addDays(base, followUpIntervalDays(reason, result)));
}

export function reasonForMilestone(type: PlantMilestone["type"]): PlantFollowUpReason | null {
  if (type === "repotted") return "after_repotting";
  if (type === "pruned") return "after_pruning";
  if (type === "damaged" || type === "treatment_started") return "recovery_monitoring";
  return null;
}

export function reasonForAnalysis(plant: Plant, rawResult: unknown): PlantFollowUpReason | null {
  const raw = rawResult && typeof rawResult === "object" ? (rawResult as Record<string, unknown>) : {};
  const plantStatus = typeof raw.plantStatus === "string" ? raw.plantStatus : undefined;
  const speciesIdentification =
    raw.speciesIdentification && typeof raw.speciesIdentification === "object"
      ? (raw.speciesIdentification as { status?: unknown; confidence?: unknown })
      : undefined;
  const confidence = typeof speciesIdentification?.confidence === "number" ? speciesIdentification.confidence : typeof raw.confidence === "number" ? raw.confidence : null;

  if (plantStatus === "needs_attention" || plantStatus === "action_needed" || (!plantStatus && plant.status === "needs_attention")) {
    return "recovery_monitoring";
  }

  if (speciesIdentification?.status === "learning" || speciesIdentification?.status === "probable" || (confidence != null && confidence < 0.6)) {
    return "species_uncertain";
  }

  if (raw.nextAction === "take_photo") return "species_uncertain";
  if (plantStatus === "healthy" || (!plantStatus && plant.status === "healthy")) {
    return "stable";
  }

  return null;
}

export function followUpIsDue(followUp: Pick<PlantFollowUp, "dueAt" | "status">, now: Date = new Date()) {
  if (followUp.status !== "scheduled" && followUp.status !== "due") return false;
  const dueKey = followUp.dueAt.slice(0, 10);
  return dueKey <= toDateKey(now);
}

export function effectiveFollowUpStatus(followUp: PlantFollowUp, now: Date = new Date()): PlantFollowUp["status"] {
  return followUp.status === "scheduled" && followUpIsDue(followUp, now) ? "due" : followUp.status;
}

export function activeFollowUpsForPlant(followUps: PlantFollowUp[], plantId: string, now: Date = new Date()) {
  return followUps
    .filter((followUp) => followUp.plantId === plantId && (followUp.status === "scheduled" || followUp.status === "due"))
    .map((followUp) => ({ ...followUp, status: effectiveFollowUpStatus(followUp, now) }))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

export function latestCompletedFollowUpForPlant(followUps: PlantFollowUp[], plantId: string) {
  return followUps
    .filter((followUp) => followUp.plantId === plantId && followUp.status === "completed")
    .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))[0];
}

export function classifyPlantCheckinResult(rawAnalysis: unknown): PlantFollowUpResult {
  const raw = rawAnalysis && typeof rawAnalysis === "object" ? (rawAnalysis as Record<string, unknown>) : {};
  const comparison = raw.photoComparison && typeof raw.photoComparison === "object" ? (raw.photoComparison as Record<string, unknown>) : {};
  const worsened = Array.isArray(comparison.observationsWorsened) ? comparison.observationsWorsened.length : 0;
  const improved = Array.isArray(comparison.observationsImproved) ? comparison.observationsImproved.length : 0;
  const reliable = comparison.reliableComparison === true;
  if (!reliable) return "unclear";
  if (worsened > 0 || raw.checkinResult === "worse") return "worse";
  if (raw.checkinResult === "unclear") return "unclear";
  if (improved > 0 || raw.checkinResult === "improved") return "improved";
  return "stable";
}

export function followUpResultLabelKey(result?: PlantFollowUpResult | null) {
  if (result === "improved") return "followUps.result.improved";
  if (result === "worse") return "followUps.result.worse";
  if (result === "unclear") return "followUps.result.unclear";
  return "followUps.result.stable";
}

export function progressReviewMode() {
  return "plant_checkin";
}


export function isRecoveryFollowUpReason(reason: PlantFollowUpReason) {
  return reason === "after_repotting" || reason === "after_pruning" || reason === "recovery_monitoring";
}

export function hasActiveRecoveryFollowUp(followUps: PlantFollowUp[]) {
  return followUps.some((f) => isRecoveryFollowUpReason(f.reason) && (f.status === "scheduled" || f.status === "due"));
}

export function hasRecentRecoveryMilestone(milestones: PlantMilestone[], now = new Date()) {
  const cutoff = toDateKey(addDays(now, -21));
  return milestones.some((m) => reasonForMilestone(m.type) !== null && localDay((m.eventDate ?? m.createdAt)) >= cutoff);
}

export function canFinishRecovery(rawAnalysis: unknown, followUps: PlantFollowUp[], milestones: PlantMilestone[], now = new Date()) {
  const raw = rawAnalysis && typeof rawAnalysis === "object" ? rawAnalysis as Record<string, unknown> : {};
  const result = classifyPlantCheckinResult(raw);
  if (raw.plantStatus !== "healthy" || (raw.condition && raw.condition !== "healthy") ||
      raw.urgency === "today" || raw.urgency === "soon" || (result !== "stable" && result !== "improved") ||
      hasRecentRecoveryMilestone(milestones, now)) return false;
  const previous = followUps.filter((f) => isRecoveryFollowUpReason(f.reason) && f.status === "completed")
    .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt))[0];
  return previous?.result === "stable" || previous?.result === "improved";
}

export function nextReasonAfterPhotoCheck(reason: PlantFollowUpReason, raw: unknown, followUps: PlantFollowUp[], milestones: PlantMilestone[], now = new Date()): PlantFollowUpReason {
  if (classifyPlantCheckinResult(raw) === "worse") return "recovery_monitoring";
  if (isRecoveryFollowUpReason(reason) && canFinishRecovery(raw, followUps, milestones, now)) return "stable";
  return reason;
}


// Older databases may have no photo tasks even though the analysis and
// milestone history is saved. Reconstruct the photo-only calendar from that
// history, without changing plant rows or sending synthetic IDs to Supabase.
export function isDerivedPhotoFollowUp(followUp: Pick<PlantFollowUp, "id">) {
  return followUp.id.startsWith("derived-photo:");
}

export function effectivePhotoFollowUps(plant: Plant, stored: PlantFollowUp[], analyses: PlantAnalysisRecord[], milestones: PlantMilestone[], ready = true): PlantFollowUp[] {
  const persisted = stored.filter((f) => f.plantId === plant.id);
  if (persisted.length || !ready) return persisted;
  const events = [
    ...milestones.filter((m) => m.plantId === plant.id && reasonForMilestone(m.type)).map((m) => ({ date: m.eventDate ?? m.createdAt, id: m.id, reason: reasonForMilestone(m.type)!, analysis: undefined as PlantAnalysisRecord | undefined })),
    ...analyses.filter((a) => a.plantId === plant.id).map((a) => ({ date: a.createdAt, id: a.id, reason: reasonForAnalysis({ ...plant, status: a.condition }, a.rawResult), analysis: a }))
  ].sort((a, b) => a.date.localeCompare(b.date));
  let active: PlantFollowUp | undefined;
  const completed: PlantFollowUp[] = [];
  for (const event of events) {
    const raw = event.analysis?.rawResult;
    const date = event.date;
    const base = new Date(`${localDay(date)}T12:00:00`);
    const make = (reason: PlantFollowUpReason, dueAt: string): PlantFollowUp => ({
      id: `derived-photo:${event.id}`, plantId: plant.id, reason, taskType: "add_photo",
      dueAt, status: "scheduled", completedPhotoIds: [], createdAt: date
    });
    if (raw?.analysisMode === "plant_checkin") {
      const result = classifyPlantCheckinResult(raw);
      const reason = active?.reason ?? event.reason ?? "stable";
      const nextReason = nextReasonAfterPhotoCheck(reason, raw, completed, milestones.filter((m) => localDay((m.eventDate ?? m.createdAt)) <= localDay(date)), base);
      completed.unshift({
        ...(active ?? make(reason, localDay(date))),
        status: "completed", result, updatedAt: date,
        summary: raw.photoComparison?.message, comparison: raw.photoComparison
      });
      active = make(nextReason, nextFollowUpDate(nextReason, result, base));
    } else if (event.reason && (!active || isRecoveryFollowUpReason(event.reason) || !isRecoveryFollowUpReason(active.reason))) {
      active = make(event.reason, dueAtForFollowUp(event.reason, base));
    }
  }
  return [...(active ? [active] : []), ...completed];
}

export function photoTaskCopy(reason: PlantFollowUpReason | undefined, locale: "en" | "ru", days: number) {
  const ru = locale === "ru";
  const title = reason === "stable" ? (ru ? "Плановая проверка" : "Routine check")
    : reason === "species_uncertain" ? (ru ? "Уточнение вида" : "Species identification")
    : reason === "after_repotting" ? (ru ? "После пересадки" : "After repotting")
    : reason === "after_pruning" ? (ru ? "После обрезки" : "After pruning")
    : (ru ? "Восстановление" : "Recovery");
  const timing = days <= 0 ? (ru ? "Сегодня добавь новое фото" : "Add a new photo today")
    : ru ? `Добавь новое фото через ${days} дн.` : `Add a new photo in ${days} day${days === 1 ? "" : "s"}`;
  return { title, timing };
}

// Postgres and PostgREST report a missing relation differently. Never
// downgrade permissions, column errors or failed requests to an empty list.
export function missingPhotoSchedule(error: { code?: string; message?: string } | null) {
  return (error?.code === "42P01" || error?.code === "PGRST205") &&
    /\bplant_follow_ups\b/.test(error.message ?? "");
}
