"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { usePlantStore } from "@/data/PlantStore";
import { formatRelativeDate, toDateKey } from "@/lib/date-format";
import { eligiblePrimaryCareAction } from "@/lib/plant-action-eligibility";
import type { FeedTask, HomeRow } from "@/lib/home-feed";
import { plantCommonName, plantDisplayName } from "@/lib/plant-display";
import { logNavigationEvent, startNavigationLog } from "@/lib/navigation-performance";
import { PhotoImage } from "./PhotoImage";

const rose = "bg-[#fbe1dc] text-[#8e362d]";
const gold = "bg-[#fcebc9] text-[#725016]";
const blue = "bg-[#e8eaf9] text-[#414f83]";
const green = "bg-[#e2f1e2] text-[#265e40]";
const taskStyle = { water: rose, review: rose, check_soil: gold, add_photo: blue };

export function PlantCard({row,coverPhotoUrl}: {row: HomeRow; coverPhotoUrl: string}) {
  const {locale,t} = useI18n();
  const {waterPlant, getPlantHypothesisResolutions} = usePlantStore();
  const {plant,health,tasks,photo,nextDate,nextPhoto} = row;
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState("");
  const name = plantDisplayName(plant,t("plants.unknownName"));
  const species = plantCommonName(plant);
  const url = "/plants/" + plant.id;
  const ru = locale === "ru";
  const labels: Record<FeedTask,string> = ru
    ? {water:"Полить",check_soil:"Проверить почву",add_photo:"Добавить фото",review:"Посмотреть рекомендации"}
    : {water:"Water",check_soil:"Check soil",add_photo:"Add photo",review:"Review care advice"};
  const recovery = health.status === "adapting" && photo?.reason === "recovery_monitoring";
  const badge = recovery ? (ru ? "Восстанавливается" : "Recovering") : (ru
    ? {healthy:"Всё хорошо", adapting:"Адаптируется", watch:"Наблюдаем", needs_attention:"Нужно внимание", action_needed:"Нужен уход"}
    : {healthy:"Doing well", adapting:"Adapting", watch:"Monitoring", needs_attention:"Needs attention", action_needed:"Care needed"}
  )[health.status];
  const tone = recovery ? blue : {healthy:green,adapting:green,watch:blue,needs_attention:gold,action_needed:rose}[health.status];
  const today = toDateKey(new Date());
  const checked = plant.lastSoilCheckedAt?.slice(0,10) === today;
  const watered = plant.lastWateredAt?.slice(0,10) === today;
  const photoReason = photo ? t(`followUps.reason.${photo.reason}` as const) : t("careAction.photoDue");
  function explanation() {
    if (tasks[0] === "water") return ru ? "Почва сухая. По результату проверки пора полить." : "The soil is dry. Your check indicates it’s time to water.";
    if (tasks[0] === "review") return t("plantHealth.actionNeeded");
    if (tasks.includes("check_soil")) {
      if (tasks.includes("add_photo")) return photo?.reason === "after_repotting"
        ? (ru ? "После пересадки проверь влажность и сделай фото для сравнения." : "After repotting, check the soil and take a photo for comparison.")
        : (ru ? "Проверь влажность почвы и сделай фото для сравнения." : "Check the soil and take a photo for comparison.");
      return plant.lastSoilResult === "not_sure" ? t("careAction.soilCheckGuidance") : t("careAction.checkSoilDue");
    }
    if (watered) return tasks.length ? (ru ? "Полив записан. Осталось добавить фото." : "Watering saved. A photo is still due.") : t("toast.wateringSaved");
    if (checked && (plant.lastSoilResult === "slightly_damp" || plant.lastSoilResult === "very_wet")) {
      return (ru ? "Почва ещё влажная. Пока не поливай." : "The soil is still damp. Hold off on watering.") +
        (tasks.length ? (ru ? " Осталось добавить фото." : " A photo is still due.") : "");
    }
    if (tasks.includes("add_photo") || (nextPhoto && photo?.reason !== "stable")) return photoReason;
    if (checked) return ru ? "Проверка почвы сохранена." : "Soil check saved.";
    return t(health.messageKey);
  }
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
          <p className="mt-2 text-[15px] font-semibold leading-[22px] text-[#494a42]">{explanation()}</p>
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
