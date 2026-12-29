import type { Plant, PlantAnalysisRecord, PlantCareEvent, PlantMilestone } from "@/types/plant";
import { isNormalPigmentationObservation } from "./plant-visual-evidence";

const result = (value?: string) => ["dry","slightly_damp","very_wet","not_sure"].includes(value ?? "") ? value : null;

// The caller supplies currentSoil's normalized plant. Never reuse a pre-watering reading.
export function careEvidence(plant: Plant, milestones: PlantMilestone[], events: PlantCareEvent[], today: string, action?: string, phase?: string) {
  const watered = plant.lastWateredAt?.slice(0,10);
  const checked = plant.lastSoilCheckedAt?.slice(0,10);
  const recent = milestones.filter(m => m.plantId === plant.id && m.eventDate && m.eventDate <= today)
    .map(m => ({ type: m.type, date: m.eventDate! })).sort((a,b) => b.date.localeCompare(a.date));
  const history = events.filter(e => e.plantId === plant.id && e.createdAt.slice(0,10) <= today)
    .map(e => ({ type: e.type, date: e.createdAt, ...(e.type === "soil_checked" ? { result: result(e.metadata?.result) } : {}) }))
    .sort((a,b) => b.date.localeCompare(a.date)).slice(0,6);
  return {
    today, action, phase, lastWatered: watered ?? null, lastRepotted: recent.find(m => m.type === "repotted")?.date ?? null,
    currentSoil: checked === today && (!watered || watered <= checked) ? result(plant.lastSoilResult) : null,
    lastCheck: checked ? { date: checked, result: result(plant.lastSoilResult) } : null,
    milestones: recent.slice(0,6), history
  };
}

// Use keywords only for ordering. Never rewrite a sentence into a diagnosis.
export function positiveClauses(text: string) {
  return text.split(/[,;.!?]|\s+(?:но|but|however|однако)\s+/i)
    .filter(s => !/(?:^|\s)(?:не|нет|без|никаких|отсутствуют|отсутствует|no|none|not|without|never|can't|don't|avoid|cannot|unlikely)(?:\s|$)/i.test(s.trim())).join(" ");
}

export function evidenceRank(text: string) {
  const positive = positiveClauses(text);
  if (!positive.trim()) return 0;
  if (/поник|увяда|вян|опада|опал|пятн|пожелт|желте|мягк|гнил|повреж|ожог|сухие (?:края|кончики|участки)|сморщ|истонч|shrivel|wrinkl|curl|скруч|вредител|паути|dry (?:brown )?(?:edges|tips|patches)|brown edges|droop|wilt|spot|lesion|mushy|soften|rotting|yellowing|leaf drop|damage|pest|scorch/i.test(positive)) return 3;
  if (isNormalPigmentationObservation(text)) return 0;
  return /новый рост|новы[ей] ли|new (leaf|leaves|growth)/i.test(positive) ? 2 : 1;
}

export function rankedEvidence(items: string[]) {
  return Array.from(new Set(items.map(item => item.trim()).filter(Boolean))).sort((a,b) => evidenceRank(b)-evidenceRank(a));
}

export function nonWaterAdvice(text: string) {
  return !/полив|полей|полить|вод[аыуеой]|влажност[ьи] (?:почв|грунт)|почв|грунт|орош|увлажни|просох|пересад|пересаж|water|soil|substrate|drench|repot|transplant/i.test(text);
}

// Display-only overlay. No mutation of the decision, stored analysis or next prompt.
export function visualEvidence(plan?: PlantAnalysisRecord, latest?: PlantAnalysisRecord) {
  if (!plan || !latest || latest.plantId !== plan.plantId || latest.id === plan.id ||
      !(Date.parse(latest.createdAt) > Date.parse(plan.createdAt)) || latest.rawResult?.analysisMode !== "plant_checkin" ||
      !(latest.rawResult.checkinResult === "unclear" || latest.rawResult.photoComparison?.reliableComparison === false)) return plan;
  const date = latest.createdAt.slice(0,10);
  const caveat = { ru: "Фото от " + date + ". Надёжно сравнить снимки не удалось. Сохраняем прежний план.",
    en: "Photo from " + date + ". Comparison is uncertain. Keeping the previous plan." };
  return { ...plan, rawResult: { ...plan.rawResult, comparisonNotice: caveat, visibleObservations: latest.rawResult.visibleObservations ?? [] } };
}
