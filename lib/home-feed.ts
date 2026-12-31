import {visualPlan} from './preview-memory'
import { deriveCareActionState } from "./plant-action-eligibility";
import { derivePlantHealthStatus } from "./plant-health-status";
import { activeFollowUpsForPlant, followUpIsDue } from "./plant-follow-ups";
import { toDateKey } from "./date-format";
import type { Plant, PlantAnalysisRecord, PlantFollowUp, PlantHypothesisResolution, PlantMilestone } from "@/types/plant";

export type FeedTask = "water" | "check_soil" | "add_photo" | "review";
type Context = {
  plant: Plant;
  analysis?: PlantAnalysisRecord;
  milestones: PlantMilestone[];
  followUps: PlantFollowUp[];
  resolutions: PlantHypothesisResolution[];
};

export function homeRow({plant, analysis, milestones, followUps, resolutions}: Context, now: Date) {
  const active = activeFollowUpsForPlant(followUps, plant.id, now);
  const existing = active.find(f => f.taskType === "add_photo");
  const plan = analysis?.plantId===plant.id ? visualPlan(analysis,now) : undefined;
  const photo:PlantFollowUp|undefined = plan?.due && (!existing || plan.due < existing.dueAt.slice(0,10))
    ? {id:"derived-photo:v4:"+analysis!.id,plantId:plant.id,reason:"stable",taskType:"add_photo",
       dueAt:plan.due,status:"scheduled",completedPhotoIds:[],createdAt:analysis!.createdAt}
    : existing;
  const care = deriveCareActionState(plant, resolutions, now, {photoFollowUps: active});
  // A routine reminder alone is not evidence that a plant is unwell.
  const health = derivePlantHealthStatus({plant, analysis, milestones, followUps, now,
    careActionState: care.actionType === "water" ? care : undefined});
  const tasks: FeedTask[] = [];
  if (care.isActionable && (care.actionType === "water" || care.actionType === "check_soil")) {
    tasks.push(care.actionType);
  }
  if (health.status === "action_needed" && !tasks.includes("water")) tasks.unshift("review");
  if (plan?.review && !tasks.includes("review")) {
    if (tasks.includes("water") || tasks.includes("check_soil")) tasks.push("review");
    else tasks.unshift("review");
  }
  if (care.actionType === "take_photo" || (photo && followUpIsDue(photo, now))) tasks.push("add_photo");
  const soilDate = care.status === "upcoming" ? care.dueAt?.slice(0,10) : undefined;
  const photoDate = photo?.dueAt.slice(0,10);
  const nextPhoto = Boolean(photoDate && (!soilDate || photoDate < soilDate));
  const nextDate = nextPhoto ? photoDate : soilDate;
  const first = tasks[0];
  const priority = !first ? 3 : first === "check_soil" ? 1 : first === "add_photo" ? 2 : 0;
  const due = !first ? nextDate : first === "review" ? toDateKey(now)
    : first === "add_photo" ? photoDate : care.dueAt?.slice(0,10);
  return {plant, health, tasks, priority, photo, nextDate, nextPhoto, care,
    futurePhoto: photoDate && photoDate > toDateKey(now) ? photoDate : undefined,
    futureSoil: plant.nextCheckAt && plant.nextCheckAt.slice(0,10) > toDateKey(now) &&
      plant.careScheduleStatus !== "paused" && !tasks.includes("water") && !tasks.includes("check_soil")
      ? plant.nextCheckAt.slice(0,10) : undefined,
    orderDate: due || (first ? toDateKey(now) : "9999-12-31")};
}

export type HomeRow = ReturnType<typeof homeRow>;
export function homeFeed(rows: HomeRow[]) {
  const sorted = [...rows].sort((a,b) => a.priority - b.priority || a.orderDate.localeCompare(b.orderDate));
  return {sorted, count: sorted.filter(row => row.tasks.length > 0).length,
    total: sorted.reduce((sum,row) => sum + row.tasks.length, 0)};
}

export function summaryText(total: number, count: number, ru: boolean) {
  if (!total) return ru ? "На сегодня всё готово" : "All done for today";
  if (!ru) return `Today: ${total} task${total === 1 ? "" : "s"} for ${count} plant${count === 1 ? "" : "s"}`;
  const form = new Intl.PluralRules("ru").select(total);
  return `Сегодня ${total} ${form === "one" ? "дело" : form === "few" ? "дела" : "дел"} для ${count} ${new Intl.PluralRules("ru").select(count) === "one" ? "растения" : "растений"}`;
}

export function detailAction(row: HomeRow): FeedTask | "remind" | null {
  return row.tasks[0] ?? (row.futurePhoto && row.nextPhoto ? "remind" : null);
}
