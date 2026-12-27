import type { Plant, PlantAnalysisRecord, PlantFollowUp, PlantMilestone } from "@/types/plant";
import { canFinishRecovery, classifyPlantCheckinResult, hasActiveRecoveryFollowUp, hasRecentRecoveryMilestone } from "./plant-follow-ups";

export function deriveRepeatedPhotoStatus(input: {
  previousPlant: Plant;
  previousAnalysis?: PlantAnalysisRecord | null;
  incomingCondition?: Plant["status"] | null;
  incomingRawResult?: unknown;
  followUps?: PlantFollowUp[];
  now?: Date;
  milestones?: PlantMilestone[];
}): Plant["status"] {
  const previous = input.previousPlant.status;
  const raw = input.incomingRawResult && typeof input.incomingRawResult === "object" ? input.incomingRawResult as Record<string, unknown> : {};
  const result = classifyPlantCheckinResult(raw);
  // An inconclusive comparison is not evidence that recovery has failed.
  // Preserve genuine new visual concerns, but not a request for another photo.
  if (result === "unclear" && raw.nextAction === "take_photo") return previous;
  if (input.incomingCondition === "needs_attention" || raw.plantStatus === "needs_attention" || raw.plantStatus === "action_needed" || result === "worse") return "needs_attention";
  if (result === "unclear") return previous;
  const followUps = input.followUps ?? [];
  const milestones = input.milestones ?? [];
  const recovery = hasActiveRecoveryFollowUp(followUps) || hasRecentRecoveryMilestone(milestones, input.now) || previous === "needs_attention" ||
    ["adapting", "action_needed", "needs_attention"].includes(input.previousAnalysis?.rawResult?.plantStatus ?? "");
  if (recovery) {
    if (canFinishRecovery(raw, followUps, milestones, input.now)) return "healthy";
    if (raw.plantStatus === "healthy" || result === "improved") return "check_soon";
    return previous === "needs_attention" ? previous : "check_soon";
  }
  return input.incomingCondition ?? previous;
}

export function shouldSuppressHealthyCheckinStatus(input: {
  plant: Plant;
  analysis?: PlantAnalysisRecord | null;
  now?: Date;
  milestones?: PlantMilestone[];
  followUps?: PlantFollowUp[];
}) {
  return input.analysis?.rawResult?.analysisMode === "plant_checkin" && input.analysis.rawResult.plantStatus === "healthy" &&
    (hasActiveRecoveryFollowUp(input.followUps ?? []) || hasRecentRecoveryMilestone(input.milestones ?? [], input.now));
}

