"use client";

import { useState, useEffect } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { toDateKey } from "@/lib/date-format";
import type { FeedTask, HomeRow } from "@/lib/home-feed";

export function useCareDay() {
  const [day, setDay] = useState(() => toDateKey(new Date()));
  useEffect(() => {
    const refresh = () => setDay(toDateKey(new Date()));
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return day;
}

const rose = "bg-[#fbe1dc] text-[#8e362d]";
const gold = "bg-[#fcebc9] text-[#725016]";
const blue = "bg-[#e8eaf9] text-[#414f83]";
const green = "bg-[#e2f1e2] text-[#265e40]";
export const taskStyle = { water: rose, review: rose, check_soil: gold, add_photo: blue };

export function useCarePresentation(row: HomeRow) {
  const {locale,t} = useI18n();
  const {plant,health,tasks,photo,nextPhoto} = row;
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
  return {labels,badge,tone,recovery,explanation:explanation()};
}
