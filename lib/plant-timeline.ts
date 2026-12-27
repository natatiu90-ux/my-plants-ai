import { localDay } from "./date-format";
import { translated, wrongLanguage } from "./analysis-locale";
import { photoTaskCopy } from "./plant-follow-ups";
import type { TranslationKey } from "@/i18n/dictionaries";
import type { PlantAnalysisRecord, PlantCareEvent, PlantFollowUp, PlantMilestone, PlantPhoto } from "@/types/plant";

export type PlantTimelineEventKind =
  | "plant_added"
  | "watering"
  | "soil_check"
  | "repotting"
  | "watering_unknown"
  | "repotting_unknown"
  | "pruning"
  | "photo_added"
  | "checkin_completed"
  | "followup_scheduled"
  | "followup_completed"
  | "diagnosis_updated";

export type PlantTimelineEventOrigin =
  | "plant_milestones"
  | "care_events"
  | "plant_analyses"
  | "plant_follow_ups"
  | "plant_photos";

export type PlantTimelineEvent = {
  id: string;
  plantId: string;
  kind: PlantTimelineEventKind;
  occurredAt: string | null;
  sortAt: string;
  title: string;
  body?: string;
  payload?: Record<string, unknown>;
  origin: PlantTimelineEventOrigin;
};

type TimelineInput = {
  locale?: "en" | "ru";
  plantId: string;
  milestones?: PlantMilestone[];
  careEvents?: PlantCareEvent[];
  analyses?: PlantAnalysisRecord[];
  followUps?: PlantFollowUp[];
  photos?: PlantPhoto[];
};

function dateKey(value: string | null | undefined) {
  if (!value) return null;
  return localDay(value);
}

function sortAt(value: string | null | undefined, fallback?: string | null) {
  return value ?? fallback ?? "0000-01-01T00:00:00.000Z";
}

function milestoneKind(milestone: PlantMilestone): PlantTimelineEventKind | null {
  if (milestone.type === "plant_added") return "plant_added";
  if (milestone.type === "watered") return "watering";
  if (milestone.type === "soil_checked") return "soil_check";
  if (milestone.type === "repotted") return "repotting";
  if (milestone.type === "watering_unknown") return "watering_unknown";
  if (milestone.type === "repotting_unknown") return "repotting_unknown";
  if (milestone.type === "pruned") return "pruning";
  if (milestone.type === "follow_up_completed") return "followup_completed";
  if (milestone.type === "damaged" || milestone.type === "recovered" || milestone.type === "treatment_started" || milestone.type === "treatment_completed") {
    return "diagnosis_updated";
  }
  return null;
}

function milestoneTitle(kind: PlantTimelineEventKind, milestone: PlantMilestone): TranslationKey | string {
  if (milestone.customTitle) return milestone.customTitle;
  if (milestone.titleKey) return milestone.titleKey;
  if (kind === "watering") return "milestones.watered.title";
  if (kind === "soil_check") return "milestones.soil_checked.title";
  if (kind === "repotting") return "milestones.repotted.title";
  if (kind === "watering_unknown") return "milestones.watering_unknown.title";
  if (kind === "repotting_unknown") return "milestones.repotting_unknown.title";
  if (kind === "pruning") return "milestones.pruned.title";
  if (kind === "followup_completed" || kind === "checkin_completed") return "milestones.follow_up_completed.title";
  if (kind === "plant_added") return "milestones.plant_added.title";
  return "milestones.custom_note.title";
}

function milestoneBody(kind: PlantTimelineEventKind, milestone: PlantMilestone): TranslationKey | string | undefined {
  if (milestone.note) return milestone.note;
  if (milestone.customDescription) return milestone.customDescription;
  if (milestone.descriptionKey) return milestone.descriptionKey;
  if (kind === "watering") return "milestones.watered.description";
  if (kind === "soil_check") return "milestones.soil_checked.description";
  if (kind === "repotting") return "milestones.repotted.description";
  if (kind === "watering_unknown") return "milestones.watering_unknown.description";
  if (kind === "repotting_unknown") return "milestones.repotting_unknown.description";
  if (kind === "pruning") return "milestones.pruned.description";
  if (kind === "followup_completed" || kind === "checkin_completed") return "milestones.follow_up_completed.description";
  if (kind === "plant_added") return "milestones.custom_note.description";
  return undefined;
}

function milestoneToEvent(milestone: PlantMilestone): PlantTimelineEvent | null {
  const kind = milestoneKind(milestone);
  if (!kind) return null;
  return {
    id: `plant_milestones:${milestone.id}`,
    plantId: milestone.plantId,
    kind,
    occurredAt: milestone.eventDate,
    sortAt: careSort(milestone.eventDate, milestone.createdAt),
    title: milestoneTitle(kind, milestone),
    body: milestoneBody(kind, milestone),
    origin: "plant_milestones",
    payload: { milestone }
  };
}

function careEventToEvent(event: PlantCareEvent): PlantTimelineEvent | null {
  const kind =
    event.type === "watered"
      ? "watering"
      : event.type === "soil_checked"
        ? "soil_check"
        : event.type === "follow_up_completed"
          ? "followup_completed"
          : null;
  if (!kind) return null;
  const eventDate = dateKey(event.createdAt);
  const title =
    kind === "watering"
      ? "milestones.watered.title"
      : kind === "soil_check"
        ? "milestones.soil_checked.title"
        : "milestones.follow_up_completed.title";
  const body =
    kind === "watering"
      ? "milestones.watered.description"
      : kind === "soil_check"
        ? "milestones.soil_checked.description"
        : "milestones.follow_up_completed.description";
  return {
    id: `care_events:${event.id}`,
    plantId: event.plantId,
    kind,
    occurredAt: eventDate,
    sortAt: careSort(eventDate, event.metadata?.recordedAt ?? event.createdAt),
    title,
    body,
    origin: "care_events",
    payload: { careEvent: event }
  };
}

function recorded(item: PlantPhoto | PlantAnalysisRecord) {
  return item.recordedAt ?? item.createdAt;
}

function photoToEvent(photos: PlantPhoto[]): PlantTimelineEvent | null {
  const [firstPhoto] = photos;
  if (!firstPhoto) return null;
  const newestPhoto = photos.reduce((newest, photo) => (recorded(photo).localeCompare(recorded(newest)) > 0 ? photo : newest), firstPhoto);
  const occurredAt = dateKey(recorded(newestPhoto));
  const photoIds = photos.map((photo) => photo.id).sort();
  return {
    id: `plant_photos:${photoIds.join("+")}`,
    plantId: newestPhoto.plantId,
    kind: "photo_added",
    occurredAt,
    sortAt: sortAt(recorded(newestPhoto)),
    title: photos.length > 1 ? "history.photos_added" : "history.photo_added",
    origin: "plant_photos",
    payload: { photoIds, photoCount: photos.length, photoType: newestPhoto.type, isCover: photos.some((photo) => photo.isCover) }
  };
}

function photoToEvents(photos: PlantPhoto[] = []): PlantTimelineEvent[] {
  const sorted = [...photos].sort((a, b) => recorded(a).localeCompare(recorded(b)));
  const groups: PlantPhoto[][] = [];
  const groupingWindowMs = 5 * 60 * 1000;

  for (const photo of sorted) {
    const lastGroup = groups[groups.length - 1];
    const lastPhoto = lastGroup?.[lastGroup.length - 1];
    const lastTime = lastPhoto ? new Date(recorded(lastPhoto)).getTime() : Number.NaN;
    const currentTime = new Date(recorded(photo)).getTime();
    const sameBatch =
      lastGroup &&
      lastPhoto?.plantId === photo.plantId &&
      Number.isFinite(lastTime) &&
      Number.isFinite(currentTime) &&
      currentTime - lastTime <= groupingWindowMs;

    if (sameBatch) {
      lastGroup.push(photo);
    } else {
      groups.push([photo]);
    }
  }

  return groups.map(photoToEvent).filter((event): event is PlantTimelineEvent => Boolean(event));
}

function followUpToEvents(followUp: PlantFollowUp, locale: "en" | "ru"): PlantTimelineEvent[] {
  const scheduled: PlantTimelineEvent = {
    id: `plant_follow_ups:${followUp.id}:scheduled`,
    plantId: followUp.plantId,
    kind: "followup_scheduled",
    occurredAt: dateKey(followUp.dueAt),
    sortAt: sortAt(followUp.dueAt, followUp.createdAt),
    title: photoTaskCopy(followUp.reason, locale, 0).title,
    body: `followUps.reason.${followUp.reason}`,
    origin: "plant_follow_ups",
    payload: { followUpId: followUp.id, reason: followUp.reason, taskType: followUp.taskType, status: followUp.status }
  };

  if (followUp.status !== "completed") {
    return [scheduled];
  }

  return [
    scheduled,
    {
      id: `plant_follow_ups:${followUp.id}:completed`,
      plantId: followUp.plantId,
      kind: "followup_completed",
      occurredAt: dateKey(followUp.updatedAt ?? followUp.createdAt),
      sortAt: sortAt(followUp.updatedAt ?? followUp.createdAt),
      title: translated(followUp.timelineEntry?.title,locale) || "milestones.follow_up_completed.title",
      body: translated(followUp.timelineEntry?.body,locale) || translated(followUp.summary,locale) || "milestones.follow_up_completed.description",
      origin: "plant_follow_ups",
      payload: { followUpId: followUp.id, result: followUp.result, summary: followUp.summary, comparison: followUp.comparison }
    }
  ];
}

function analysisToEvent(analysis: PlantAnalysisRecord, locale: "en" | "ru"): PlantTimelineEvent | null {
  const raw = analysis.rawResult;
  const mode = raw && typeof raw === "object" ? raw.analysisMode : null;
  if (mode !== "plant_checkin") {
    return null;
  }

  return {
    id: `plant_analyses:${analysis.id}`,
    plantId: analysis.plantId,
    kind: "checkin_completed",
    occurredAt: dateKey(recorded(analysis)),
    sortAt: sortAt(recorded(analysis)),
    title: "milestones.follow_up_completed.title",
    body: translated(raw?.photoComparison?.message,locale) || translated(analysis.summary,locale) || "milestones.follow_up_completed.description",
    origin: "plant_analyses",
    payload: { analysisId: analysis.id, condition: analysis.condition, photoComparison: raw?.photoComparison }
  };
}

function careSort(day: string | null, recorded: string) {
  // Preserve the chosen calendar day even for backdated actions.
  if (!day) return recorded;
  const time = new Date(recorded);
  if (!recorded.includes("T") || !Number.isFinite(time.getTime())) return day + "T00:00:00";
  const [year, month, date] = day.split("-").map(Number);
  time.setFullYear(year, month - 1, date);
  return time.toISOString();
}

function distinctEvents(events: PlantTimelineEvent[]) {
  const unique = new Map(events.map(e => [e.kind === "repotting_unknown" || e.kind === "watering_unknown" ? e.kind : e.id, e]));
  const matched = new Set<string>();
  const legacy: PlantTimelineEvent[] = [];
  for (const e of Array.from(unique.values())) {
    if (e.origin !== "care_events" || !["watering","soil_check"].includes(e.kind)) continue;
    const metadata = (e.payload?.careEvent as PlantCareEvent).metadata;
    if (metadata?.source === "direct_water") continue;
    if (!metadata?.milestoneId) { legacy.push(e); continue; }
    const pair = unique.get("plant_milestones:" + metadata.milestoneId);
    if (pair && pair.kind === e.kind) {
      matched.add(pair.id);
      unique.delete(e.id);
    }
  }
  // Old rows lack a link. Match at most one care row per milestone, never
  // collapse two checks or two waterings from the same source by day.
  const available = new Map<string,number>();
  const group = (e:PlantTimelineEvent) => e.kind + "/" + e.occurredAt?.slice(0,10);
  for (const e of Array.from(unique.values())) {
    if (e.origin === "plant_milestones" && !matched.has(e.id) && e.occurredAt)
      available.set(group(e), (available.get(group(e)) ?? 0)+1);
  }
  for (const e of legacy) {
    const n = available.get(group(e)) ?? 0;
    if (n) { unique.delete(e.id); available.set(group(e),n-1); }
  }
  return Array.from(unique.values());
}

export function buildPlantTimeline(input: TimelineInput): PlantTimelineEvent[] {
  const locale = input.locale ?? "ru";
  const candidates = [
    ...(input.milestones ?? []).map(m => {
      if (m.type === "follow_up_completed" && m.photoId) {
        const match = input.followUps?.find(f=>f.plantId===m.plantId && f.completedPhotoIds?.includes(m.photoId!));
        if (match) return null; // the bilingual follow-up already represents this entry
      }
      if (!m.isManual && (m.type === "follow_up_completed" || m.type === "soil_checked") && m.note && wrongLanguage(m.note,locale)) {
        return milestoneToEvent({...m,note:undefined});
      }
      return milestoneToEvent(m);
    }),
    ...(input.careEvents ?? []).map(careEventToEvent),
    ...(input.analyses ?? []).map(a => analysisToEvent(a, locale)),
    ...(input.followUps ?? []).flatMap(f => followUpToEvents(f, locale)),
    ...photoToEvents(input.photos)
  ].filter((event): event is PlantTimelineEvent => Boolean(event && event.plantId === input.plantId));

  return distinctEvents(candidates).sort((a, b) => {
    const byDate = Date.parse(b.sortAt) - Date.parse(a.sortAt) || 0;
    if (byDate !== 0) return byDate;
    const byKind = a.kind.localeCompare(b.kind);
    if (byKind !== 0) return byKind;
    return a.id.localeCompare(b.id);
  });
}

