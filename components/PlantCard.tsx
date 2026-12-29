"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { usePlantStore } from "@/data/PlantStore";
import { formatRelativeDate } from "@/lib/date-format";
import { eligiblePrimaryCareAction } from "@/lib/plant-action-eligibility";
import type { HomeRow } from "@/lib/home-feed";
import { plantCommonName, plantDisplayName } from "@/lib/plant-display";
import { logNavigationEvent, startNavigationLog } from "@/lib/navigation-performance";
import { PhotoImage } from "./PhotoImage";

import { useCarePresentation, taskStyle } from "./useCarePresentation";

export function PlantCard({row,coverPhotoUrl}: {row: HomeRow; coverPhotoUrl: string}) {
  const {locale,t} = useI18n();
  const {waterPlant, getPlantHypothesisResolutions} = usePlantStore();
  const {plant,tasks,nextDate,nextPhoto} = row;
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const name = plantDisplayName(plant,t("plants.unknownName"));
  const species = plantCommonName(plant);
  const url = "/plants/" + plant.id;
  const ru = locale === "ru";
  const {labels,badge,tone,explanation} = useCarePresentation(row);
  async function confirmWater() {
    if (lock.current) return;
    if (eligiblePrimaryCareAction(plant,getPlantHypothesisResolutions(plant.id),new Date()) !== "water") {
      setError(ru ? "Сначала проверь почву ещё раз." : "Please check the soil again first.");
      return;
    }
    lock.current = true;
    setSaving(true);
    try {
      await waterPlant(plant.id);
      dialog.current?.close();
    } catch {
      setError(ru ? "Не удалось подтвердить запись полива. Проверь историю растения." : "Could not confirm watering. Check the plant history.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }
  return (
    <article id={`plant-card-${plant.id}`} className="overflow-hidden rounded-[28px] bg-[#fffefa] shadow-soft">
      <Link href={url} className="block focus-visible:outline-offset-[-3px]" onClick={() => {
        startNavigationLog("detail", plant.id, "plant_card_tapped");
        startNavigationLog("detail", plant.id, "detail_navigation_started");
      }}>
        <div className="relative h-[224px] overflow-hidden bg-[#ebe9e1]">
          <PhotoImage src={coverPhotoUrl} onLoad={() => logNavigationEvent("detail", plant.id, "cover_thumbnail_ready")}
            alt="" className="h-full w-full object-cover" />
          <div className="absolute inset-x-0 bottom-0 h-[60px] bg-gradient-to-b from-transparent to-[#fffefa]" />
          <span className={`absolute bottom-3.5 left-4 rounded-full px-3 py-1.5 text-[12.5px] font-extrabold leading-4 shadow-sm ${tone}`}>{badge}</span>
        </div>
        <div className="px-5 pb-4 pt-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="min-w-0 font-rounded text-2xl font-extrabold leading-tight text-ink [overflow-wrap:anywhere]">{name}</h2>
            {species && species !== name && <span className="max-w-[46%] truncate text-sm font-semibold text-[#686659]" title={species}>{species}</span>}
          </div>
          <p className="mt-2 text-[15px] font-semibold leading-[22px] text-[#494a42]">{explanation}</p>
          {!tasks.length && nextDate && <p className="mt-4 border-t border-[#ebe8df] pt-3 text-sm font-bold text-[#235e43]">
            {nextPhoto ? labels.add_photo : labels.check_soil} {formatRelativeDate(nextDate,locale,"")}
          </p>}
        </div>
      </Link>
      {tasks.length > 0 && <div className="grid gap-1.5 px-4 pb-4">
        {tasks.map(task => {
          const props = {className:`flex min-h-11 items-center justify-between gap-2 rounded-2xl px-4 py-2 text-left text-sm font-extrabold ${taskStyle[task]}`, "aria-label":labels[task]+" · "+name};
          const content = <>{labels[task]}<ChevronRight size={18} aria-hidden /></>;
          return task === "water"
            ? <button key={task} type="button" {...props} onClick={() => {setError("");dialog.current?.showModal();}}>{content}</button>
            : <Link key={task} {...props} href={task === "review" ? url : url+"?action="+task}>{content}</Link>;
        })}
      </div>}
      <dialog ref={dialog} aria-label={labels.water+" · "+name} onCancel={event => { if (saving) event.preventDefault(); }}
        className="fixed inset-x-0 bottom-4 top-auto mx-auto w-[calc(100%-32px)] max-w-[390px] rounded-[28px] bg-[#fffaf3] p-5 text-ink shadow-soft backdrop:bg-black/20 backdrop:backdrop-blur-sm">
        <h2 className="break-words font-rounded text-2xl font-extrabold">{name}</h2>
        <p className="my-4 font-semibold">{ru ? "Почва сухая. Отметь полив, когда польёшь растение." : "The soil is dry. Confirm once you’ve watered the plant."}</p>
        {error && <p role="alert" className="mb-3 text-[#8e362d]">{error}</p>}
        <button type="button" disabled={saving || !!error} onClick={confirmWater} className="min-h-12 w-full rounded-[18px] bg-gradient-to-br from-[#92cc90] to-[#6ba369] font-extrabold text-ink disabled:opacity-60">{saving ? t("checkSoil.saving") : t("checkSoil.iWatered")}</button>
        <button type="button" disabled={saving} onClick={() => dialog.current?.close()} className="mt-2 min-h-12 w-full font-bold text-[#686659]">{t("checkSoil.notNow")}</button>
      </dialog>
    </article>
  );
}
