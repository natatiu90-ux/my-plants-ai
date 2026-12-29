"use client";

import { ChevronRight } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { formatRelativeDate } from "@/lib/date-format";
import { plantCommonName } from "@/lib/plant-display";
import { speciesDetailLabel, userProvidedSpeciesFromPlant } from "@/lib/plant-detail-recovery-presentation";
import { speciesLearningStateFromAnalysis } from "@/lib/species-learning";
import type { PlantAnalysisRecord } from "@/types/plant";
import { detailAction, type FeedTask, type HomeRow } from "@/lib/home-feed";
import { taskStyle, useCarePresentation } from "./useCarePresentation";

export function PlantStatusSection({row,analysis,onTask}: {
  row: HomeRow;
  analysis?: PlantAnalysisRecord;
  onTask: (task:FeedTask)=>void;
}) {
  const {locale,t}=useI18n();
  const ru=locale==="ru";
  const {plant,tasks,health,futurePhoto,futureSoil}=row;
  const {badge,tone,labels,explanation}=useCarePresentation(row);
  const species=speciesDetailLabel({fallbackName:plantCommonName(plant),
    speciesLearningState:speciesLearningStateFromAnalysis(analysis),
    userProvidedSpecies:userProvidedSpeciesFromPlant(plant,analysis)});
  const later=[
    {date:futurePhoto,label:labels.add_photo},
    {date:futureSoil,label:labels.check_soil}
  ].filter(x=>x.date).sort((a,b)=>a.date!.localeCompare(b.date!));
  const primary=detailAction(row);
  const note=primary==="water" ? (ru?"Отметь полив, когда закончишь.":"Confirm once you’ve watered the plant.")
    :primary==="check_soil" ? (ru?"Проверь, влажная ли почва под верхним слоем.":"Check the moisture below the surface.")
    :primary==="review" ? labels.review
    :primary==="add_photo" ? (ru?"Сделай новое фото для сравнения.":"Take a new photo for comparison.")
    :(ru?"На сегодня дел нет.":"Nothing due today.");
  const pending=primary==="water" ? (ru?"После полива уточним дату проверки.":"Next check after watering.")
    :primary==="check_soil" ? (ru?"Дата следующей проверки зависит от влажности почвы.":"The next check depends on soil moisture.") : "";
  return <>
    <section className="mt-4 rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-extrabold text-[#49473e] [overflow-wrap:anywhere]">{species.labelKey?t(species.labelKey):species.labelText}</p>
        <span className={`rounded-full px-3 py-1.5 text-[13px] font-extrabold leading-[18px] ${tone}`}>{badge}</span>
      </div>
      {plant.scientificName && <p className="mt-1 text-sm font-medium leading-5 text-[#676157]">{plant.scientificName}</p>}
      <p className="mt-2 text-[15px] font-medium leading-[22px] text-[#494a42]">{health.status==="adapting" && row.photo?.reason==="after_repotting"
        ? (ru?"Растение привыкает к новому горшку после пересадки.":"The plant is adjusting to its new pot.") : explanation}</p>
    </section>
    <section className="mt-4 grid gap-2 rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
      <h2 className="font-rounded text-xl font-extrabold leading-[26px] text-ink">{ru?"Сегодня":"Today"}</h2>
      <p className="text-[15px] font-medium leading-[22px] text-[#494a42]">{note}</p>
      {tasks.slice(1).map(task=><button type="button" key={task} onClick={()=>onTask(task)}
        className={`flex min-h-11 items-center justify-between rounded-2xl px-4 text-sm font-extrabold ${taskStyle[task]}`}>
        {labels[task]}<ChevronRight size={18} aria-hidden /></button>)}
      {(later.length>0 || pending) && <div className="border-t border-[#ebe8df] pt-3">
        <p className="text-[13px] font-bold leading-[18px] text-[#676157]">{ru?"Позже":"Later"}</p>
        {later.map(x=><p key={x.label} className="mt-1 text-sm font-bold text-[#235e43]">{x.label} {formatRelativeDate(x.date,locale,"")}</p>)}
        {!later.length && <p className="mt-1 text-sm font-semibold text-[#625f56]">{pending}</p>}
      </div>}
    </section>
  </>;
}
