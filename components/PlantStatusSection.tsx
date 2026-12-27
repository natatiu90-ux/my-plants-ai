"use client";

import { StatusBadge } from "./StatusBadge";
import { useI18n } from "@/i18n/I18nProvider";
import type { DerivedCareActionState } from "@/lib/plant-action-eligibility";
import { derivePlantHealthStatus } from "@/lib/plant-health-status";
import { plantCommonName } from "@/lib/plant-display";
import { speciesDetailLabel, userProvidedSpeciesFromPlant } from "@/lib/plant-detail-recovery-presentation";
import { speciesLearningStateFromAnalysis } from "@/lib/species-learning";
import type { Plant, PlantAnalysisRecord, PlantFollowUp, PlantMilestone } from "@/types/plant";

export function PlantStatusSection({
  plant,
  careActionState,
  analysis,
  healthAnalysis,
  milestones,
  followUps = [],
  hasActiveQuestion = false
}: {
  plant: Plant;
  careActionState: DerivedCareActionState | null;
  analysis?: PlantAnalysisRecord;
  healthAnalysis?: PlantAnalysisRecord;
  milestones: PlantMilestone[];
  followUps?: PlantFollowUp[];
  hasActiveQuestion?: boolean;
}) {
  const { t } = useI18n();
  const speciesLearningState = speciesLearningStateFromAnalysis(analysis);
  const userProvidedSpecies = userProvidedSpeciesFromPlant(plant, analysis);
  const speciesLabel = speciesDetailLabel({ fallbackName: plantCommonName(plant), speciesLearningState, userProvidedSpecies });
  const commonName = speciesLabel.labelKey ? t(speciesLabel.labelKey) : speciesLabel.labelText ?? "";
  const healthStatus = derivePlantHealthStatus({ plant, analysis: healthAnalysis ?? analysis, milestones, followUps, careActionState });
  const message = careActionState && (careActionState.isActionable || careActionState.status === "upcoming" || careActionState.status === "completed") ? t(careActionState.detailMessageKey, careActionState.detailMessageParams) : hasActiveQuestion ? t("plantAnalysis.needsOneFact") : t(healthStatus.messageKey);

  return (
    <section className="mt-4 min-w-0 rounded-[28px] bg-[#fffaf3] p-5 shadow-soft">
      {commonName ? <p className="text-[13px] font-medium italic leading-5 text-[#8a8378] [overflow-wrap:anywhere]">{commonName}</p> : null}
      {plant.scientificName ? <p className="mt-0.5 text-[13px] italic leading-5 text-[#9a9286] [overflow-wrap:anywhere]">{plant.scientificName}</p> : null}
      <div className="mt-3">
        <StatusBadge label={t(healthStatus.labelKey)} status={healthStatus.status} />
      </div>
      <p className="mt-4 text-[15px] font-medium leading-6 text-[#4a4a54] [overflow-wrap:anywhere]">{message}</p>
    </section>
  );
}

