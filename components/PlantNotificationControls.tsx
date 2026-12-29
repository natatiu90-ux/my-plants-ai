"use client";

import { useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { usePlantStore } from "@/data/PlantStore";
import type { HomeRow } from "@/lib/home-feed";
import { formatRelativeDate } from "@/lib/date-format";
import type { Plant } from "@/types/plant";

export function PlantNotificationControls({ plant, row }: { plant: Plant; row: HomeRow }) {
  const { locale, t } = useI18n();
  const { updatePlantNotification } = usePlantStore();
  const [isSaving, setIsSaving] = useState(false);

  const toggleNotifications = async () => {
    setIsSaving(true);
    try {
      await updatePlantNotification(plant.id, !plant.notificationEnabled);
    } finally {
      setIsSaving(false);
    }
  };
  const ru=locale==="ru";
  const soil=row.tasks.includes("check_soil");
  const photo=row.tasks.includes("add_photo");
  const water=row.tasks.includes("water");
  const caption=soil && photo ? (ru?"Проверка почвы и фото":"Soil check and photo")
    :photo || (!soil && !water && row.nextPhoto) ? (ru?"Контрольное фото":"Follow-up photo")
    :t("notifications.nextSoilCheck");
  const nextCheckCopy=soil || photo ? (ru?"Сегодня":"Today")
    :water ? (ru?"Уточним после полива":"After watering")
    :formatRelativeDate(row.nextDate,locale,t("plantDetail.notYet"));

  return (
    <section className="mt-4 rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-rounded text-xl font-extrabold text-ink">{t("notifications.plantTitle")}</h2>
        </div>
        <button
          type="button"
          onClick={() => void toggleNotifications()}
          disabled={isSaving}
          className="flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[18px] bg-[#eef5e8] px-3 text-sm font-extrabold text-[#3f7d4f] disabled:opacity-60"
        >
          {plant.notificationEnabled ? <Bell aria-hidden="true" size={17} /> : <BellOff aria-hidden="true" size={17} />}
          {plant.notificationEnabled ? t("notifications.plantOn") : t("notifications.plantOff")}
        </button>
      </div>
      <div className="mt-4 rounded-[20px] bg-white/65 p-3">
        <p className="text-xs font-bold uppercase text-[#a09a90]">{caption}</p>
        <p className="mt-1 text-base font-extrabold leading-6 text-[#3f3b35] [overflow-wrap:anywhere]">{nextCheckCopy}</p>
      </div>
    </section>
  );
}
