import { escalation, visualPlan } from "./preview-memory";
import { visualPolicy } from "./recommendation-refresh";
import { isDueCareActionState } from "./plant-action-eligibility";
import { classifyPlantCheckinResult, followUpIsDue } from "./plant-follow-ups";
import { isNormalPigmentationObservation } from "./plant-visual-evidence";
import type { TranslationKey } from "@/i18n/dictionaries";
import type { DerivedCareActionState } from "@/lib/plant-action-eligibility";
import type { Plant, PlantAnalysisRecord, PlantFollowUp, PlantMilestone } from "@/types/plant";

import { hasActiveRecoveryFollowUp, hasRecentRecoveryMilestone } from "./plant-follow-ups";

export type PlantHealthStatus = "healthy" | "adapting" | "watch" | "needs_attention" | "action_needed";

export type DerivedPlantHealthStatus = {
  status: PlantHealthStatus;
  labelKey: TranslationKey;
  messageKey: TranslationKey;
  reason: string;
};

function localized(value: { en?: string | null; ru?: string | null } | undefined) {
  return [value?.en, value?.ru].filter(Boolean).join(" ");
}

function includesAny(text: string, words: string[]) {
  const value = text.toLocaleLowerCase();
  return words.some((word) => value.includes(word));
}

function daysSince(dateKey?: string | null, now = new Date()) {
  if (!dateKey) return null;
  const date = new Date(`${dateKey.slice(0, 10)}T12:00:00`);
  const today = new Date(now);
  today.setHours(12, 0, 0, 0);
  return Math.max(0, Math.round((today.getTime() - date.getTime()) / (24 * 60 * 60 * 1000)));
}

function recentMilestone(milestones: PlantMilestone[], types: PlantMilestone["type"][], maxDays: number, now?: Date) {
  return milestones.some((milestone) => types.includes(milestone.type) && milestone.eventDate && (daysSince(milestone.eventDate, now) ?? Number.POSITIVE_INFINITY) <= maxDays);
}

function rawPlantStatus(analysis?: PlantAnalysisRecord): PlantHealthStatus | null {
  const value = analysis?.rawResult?.plantStatus;
  if (value === "healthy" || value === "adapting" || value === "watch" || value === "needs_attention" || value === "action_needed") {
    return value;
  }
  return null;
}

function rawUrgency(analysis?: PlantAnalysisRecord) {
  const value = analysis?.rawResult?.urgency;
  if (value === "none" || value === "observe" || value === "soon" || value === "today") {
    return value;
  }
  return null;
}

function analysisText(analysis?: PlantAnalysisRecord) {
  if (!analysis) return "";
  const raw = analysis.rawResult;
  return [
    localized(analysis.summary),
    ...analysis.recommendations.map((item) => [item.en, item.ru].filter(Boolean).join(" ")),
    ...(raw?.visibleObservations ?? []).map(localized).filter((text) => !isNormalPigmentationObservation(text)),
    ...(raw?.careRightNow ?? []).map((item) => [localized(item.action), localized(item.reason)].join(" ")),
    localized(raw?.primaryAction),
    localized(raw?.actionTimeframe),
    localized(raw?.statusReason),
    localized(raw?.reasoning?.currentSituation),
    localized(raw?.reasoning?.diagnosisLogic),
    localized(raw?.reasoning?.whyThisMatters)
  ].join(" ");
}

function hasConcreteAction(analysis?: PlantAnalysisRecord) {
  const raw = analysis?.rawResult;
  const primaryAction = localized(raw?.primaryAction);
  const careActions = raw?.careRightNow?.map((item) => localized(item.action)).filter(Boolean) ?? [];
  const actions = [primaryAction, ...careActions].join(" ");
  if (!actions.trim()) return false;

  return includesAny(actions, [
    "water",
    "move",
    "check",
    "inspect",
    "isolate",
    "remove",
    "adjust",
    "перестав",
    "полей",
    "полить",
    "проверь",
    "осмотр",
    "изол",
    "убери",
    "сдвин"
  ]);
}

function isPassiveActionOnly(analysis?: PlantAnalysisRecord) {
  const text = analysisText(analysis);
  const hasPassive = includesAny(text, [
    "watch new growth",
    "keep observing",
    "nothing urgent",
    "no urgent",
    "wait for the soil to dry",
    "observe for",
    "наблюдай",
    "наблюдать",
    "ничего срочного",
    "не спеши",
    "подожди",
    "дождись"
  ]);
  const hasImmediateIntervention = includesAny(text, [
    "today",
    "now",
    "within 24",
    "immediately",
    "water now",
    "move",
    "isolate",
    "remove",
    "сегодня",
    "сейчас",
    "немедленно",
    "полей",
    "перестав",
    "изол",
    "убери"
  ]);
  return hasPassive && !hasImmediateIntervention;
}

export function alignPlantHealthStatusWithUrgency(status: PlantHealthStatus, analysis?: PlantAnalysisRecord): PlantHealthStatus {
  const urgency = rawUrgency(analysis);
  const concreteAction = hasConcreteAction(analysis);
  const passiveOnly = isPassiveActionOnly(analysis);

  if (status === "action_needed" && (urgency !== "today" || !concreteAction || passiveOnly)) {
    if (urgency === "soon" && concreteAction) return "needs_attention";
    if (passiveOnly || urgency === "observe") return "watch";
    return "needs_attention";
  }

  if (status === "needs_attention" && (!concreteAction || urgency === "none" || urgency === "observe")) {
    return passiveOnly || urgency === "observe" ? "watch" : "needs_attention";
  }

  if (status === "healthy" && analysis?.nextAction !== "check_soil" && analysis?.nextAction !== "take_photo" && analysis?.nextAction !== "water" && urgency === "today" && concreteAction) {
    return "action_needed";
  }

  if (status === "healthy" && analysis?.nextAction !== "check_soil" && analysis?.nextAction !== "take_photo" && analysis?.nextAction !== "water" && urgency === "soon" && concreteAction) {
    return "needs_attention";
  }

  return status;
}

function meaningfulConcern(analysis?: PlantAnalysisRecord) {
  const text = analysisText(analysis);
  return includesAny(text, [
    "yellow",
    "curl",
    "wilting",
    "pest",
    "disease",
    "rot",
    "very wet",
    "damage",
    "spreading",
    "decline",
    "желт",
    "скруч",
    "вян",
    "вредител",
    "болез",
    "гнил",
    "очень влаж",
    "повреж",
    "распростран",
    "ухудш"
  ]);
}

function minorObservation(analysis?: PlantAnalysisRecord) {
  const text = analysisText(analysis);
  return includesAny(text, [
    "watch",
    "monitor",
    "old mark",
    "dry edge",
    "brown edge",
    "minor",
    "slight",
    "new growth",
    "наблю",
    "стар",
    "сух",
    "корич",
    "небольш",
    "лёгк",
    "легк",
    "нов"
  ]);
}

function healthMeta(status: PlantHealthStatus, reason: string): DerivedPlantHealthStatus {
  if (status === "action_needed") {
    return { status, labelKey: "status.actionNeeded", messageKey: "plantHealth.actionNeeded", reason };
  }
  if (status === "needs_attention") {
    return { status, labelKey: "status.needsAttention", messageKey: "plantHealth.needsAttention", reason };
  }
  if (status === "watch") {
    return { status, labelKey: "status.watch", messageKey: "plantHealth.watch", reason };
  }
  if (status === "adapting") {
    return { status, labelKey: "status.adapting", messageKey: "plantHealth.adapting", reason };
  }
  return { status: "healthy", labelKey: "status.healthy", messageKey: "plantHealth.healthy", reason };
}

function baseHealthStatus(input: {
  plant: Plant;
  analysis?: PlantAnalysisRecord;
  careActionState?: DerivedCareActionState | null;
  now?: Date;
  milestones?: PlantMilestone[];
  followUps?: PlantFollowUp[];
}): DerivedPlantHealthStatus {
  const { plant, careActionState, milestones = [], followUps = [] } = input;
  const recoveryContext =
    hasActiveRecoveryFollowUp(followUps) || hasRecentRecoveryMilestone(milestones, input.now);
  const policy = visualPolicy(input.analysis, input.now, recoveryContext);
  const analysis = policy === "history" || policy === "stale" ? undefined : input.analysis;
  const aiStatus = rawPlantStatus(analysis);

  if (careActionState?.isActionable && careActionState.status === "due") {
    if (careActionState.actionType === "water") {
      return healthMeta("action_needed", "due_watering");
    }
    if (careActionState.actionType === "check_soil" || careActionState.actionType === "take_photo") {
      const independentlyUrgent = aiStatus && alignPlantHealthStatusWithUrgency(aiStatus, analysis) === "action_needed" &&
        analysis?.nextAction !== "water" && analysis?.nextAction !== "check_soil" && analysis?.nextAction !== "take_photo";
      return healthMeta(independentlyUrgent ? "action_needed" : "needs_attention", "due_care_check");
    }
  }

  if (careActionState?.status === "blocked" && careActionState.reason === "care_context_loading") {
    if (plant.status === "needs_attention") {
      return healthMeta("needs_attention", "persisted_status_during_care_context_loading");
    }
    if (plant.status === "check_soon") {
      return healthMeta("watch", "persisted_status_during_care_context_loading");
    }
  }

  // Photo quality alone is not worsening or an urgent care intervention.
  // The due photo task is separately represented in careActionState.
  if (analysis?.rawResult?.analysisMode === "plant_checkin" &&
      classifyPlantCheckinResult(analysis.rawResult) === "unclear" &&
      (analysis.nextAction === "take_photo" || analysis.rawResult.nextAction === "take_photo")) {
    if (plant.status === "needs_attention") return healthMeta("needs_attention", "persisted_concern");
    if (recoveryContext) return healthMeta("adapting", "unclear_photo_during_recovery");
    return healthMeta(plant.status === "healthy" ? "healthy" : "watch", "unclear_photo_no_new_health_evidence");
  }

  if (aiStatus === "healthy" && recoveryContext) {
    return healthMeta("adapting", "healthy_checkin_during_recovery");
  }

  if (aiStatus === "healthy" && plant.status === "needs_attention") return healthMeta("needs_attention", "persisted_concern");
  if (aiStatus === "healthy" && analysis?.rawResult?.analysisMode === "plant_checkin" && plant.status === "check_soon") return healthMeta("watch", "recovery_not_confirmed_complete");
  if (aiStatus) {
    const aligned = alignPlantHealthStatusWithUrgency(aiStatus, analysis);
    if (aligned === "action_needed" && analysis?.nextAction === "water" && careActionState?.actionType !== "water") return healthMeta("needs_attention", "watering_advice_requires_confirmation");
    return healthMeta(aligned, "analysis_plant_status");
  }

  if (analysis?.condition === "needs_attention") {
    return healthMeta("needs_attention", "legacy_needs_attention");
  }

  if (recoveryContext || recentMilestone(milestones, ["moved_home"], 21, input.now)) {
    return healthMeta("adapting", "recent_care_change");
  }

  if (analysis?.condition === "check_soon" || (meaningfulConcern(analysis) && minorObservation(analysis))) {
    return healthMeta("watch", "minor_observation");
  }

  if (plant.status === "check_soon" && meaningfulConcern(analysis)) {
    return healthMeta("watch", "legacy_check_soon_with_concern");
  }

  if (plant.status === "needs_attention") return healthMeta("needs_attention", "persisted_concern");
  if (plant.status !== "healthy" && analysis?.condition !== "healthy") return healthMeta("watch", "status_not_confirmed");
  return healthMeta("healthy", "confirmed_healthy");
}



export function derivePlantHealthStatus(input: Parameters<typeof baseHealthStatus>[0]): DerivedPlantHealthStatus {
  const result = baseHealthStatus(input);
  const now=input.now??new Date();
  const plan=input.analysis?.plantId===input.plant.id ? visualPlan(input.analysis,now):undefined;
  const careDue=input.careActionState?.isActionable && input.careActionState.status==="due";
  const protectedStatus=careDue||result.status==="action_needed"||result.reason==="unclear_photo_no_new_health_evidence"||
    (input.followUps??[]).some(f=>followUpIsDue(f,now));
  if(plan&&!protectedStatus){
    if(plan.overdue)return healthMeta("needs_attention","visual_followup_due");
    if(plan.answered&&!plan.review&&["watch","healthy","adapting"].includes(plan.status)){
      const recovering=hasActiveRecoveryFollowUp(input.followUps??[])||hasRecentRecoveryMilestone(input.milestones??[],now);
      return healthMeta(recovering?"adapting":plan.status as PlantHealthStatus,"visual_answer");
    }
  }
  const risk = plan && escalation(input.analysis, input.now ?? new Date());
  if (risk && result.status !== "action_needed" && result.reason !== "unclear_photo_no_new_health_evidence") {
    return healthMeta(risk, "preview_visual_check");
  }
  if (result.status === "healthy" && result.reason !== "unclear_photo_no_new_health_evidence" &&
      visualPolicy(input.analysis, input.now, false) !== "history" && visualPolicy(input.analysis, input.now, false) !== "stale" &&
      input.analysis?.rawResult?.hypotheses?.some(h => h.status === "supported" && (h.confidence ?? 0) >= 0.55 &&
        h.type !== "soil_condition" && h.type !== "repotting")) return healthMeta("watch", "supported_visual_concern");
  const care = input.careActionState;
  if (care && care.status !== "blocked" && result.status === "needs_attention" &&
      !plantNeedsAttentionToday(care, result.status, input.followUps ?? [], input.now)) {
    return healthMeta("watch", "monitor_without_due_task");
  }
  return result;
}

// A health badge can remain during recovery even when nothing is due today.
export function plantNeedsAttentionToday(care: DerivedCareActionState | undefined, health: PlantHealthStatus | undefined, followUps: PlantFollowUp[], now = new Date()) {
  return Boolean(care && isDueCareActionState(care)) || health === "action_needed" || followUps.some((followUp) => followUpIsDue(followUp, now));
}

export function showCareMessage(health: PlantHealthStatus, care?: DerivedCareActionState | null) {
  return Boolean(care && (care.isActionable || (health === "healthy" && (care.status === "upcoming" || care.status === "completed"))));
}
