"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { PlantTimelineEvent } from "@/lib/plant-timeline";
import { CareHistoryItem } from "./CareHistoryItem";

export function CareHistory({ events, onAddEvent }: { events: PlantTimelineEvent[]; onAddEvent?: () => void }) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="mt-4 rounded-[28px] bg-[#fffaf3] p-4 shadow-soft">
      <div className="mb-3 flex min-w-0 items-center justify-between gap-2 px-1">
        <h2 className="min-w-0 flex-1 font-rounded text-xl font-extrabold leading-[26px] text-ink">{t("plantDetail.story")}</h2>
        {onAddEvent ? (
          <button
            type="button"
            onClick={onAddEvent}
            aria-label={t("story.addEventLabel")}
            title={t("story.addEventLabel")}
            className="flex size-10 shrink-0 items-center justify-center rounded-[16px] bg-[#ddf2dc] text-[#2d7a4f]"
          >
            <Plus aria-hidden="true" size={18} />
          </button>
        ) : null}
      </div>
      {events.length > 0 ? (
        <ol className="grid gap-3">
          {(expanded ? events : events.slice(0,3)).map((event) => (
            <CareHistoryItem key={event.id} event={event} />
          ))}
        </ol>
      ) : (
        <div className="rounded-[22px] bg-white/65 px-4 py-5">
          <p className="font-rounded text-lg font-extrabold text-[#4f4940]">{t("plantDetail.storyEmpty")}</p>
          <p className="mt-1 text-sm leading-5 text-[#776f64]">{t("plantDetail.storyEmptyDescription")}</p>
        </div>
      )}
      {events.length > 3 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="mt-3 min-h-12 w-full rounded-[18px] bg-[#ddf2dc] font-extrabold text-[#256541]">
        {locale === "ru" ? expanded ? "Свернуть" : "Вся история" : expanded ? "Show less" : "Full history"}
      </button>}
    </section>
  );
}
