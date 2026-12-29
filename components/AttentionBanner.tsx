"use client";

import { Check } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { SecondaryLoadState } from "@/data/PlantStore";
import { summaryText } from "@/lib/home-feed";

export function AttentionBanner({count,total,sources,onRetry}: {
  count: number;
  total: number;
  sources: SecondaryLoadState;
  onRetry: () => void;
}) {
  const { locale, t } = useI18n();
  const ru = locale === "ru";
  // Only dependencies of homeRow affect the completeness of today's list.
  const missing = [
    sources.analyses.errorMessage && (ru ? "анализы" : "analyses"),
    sources.milestones.errorMessage && (ru ? "события" : "milestones"),
    sources.hypothesisResolutions.errorMessage && (ru ? "ответы об уходе" : "care answers"),
    sources.followUps.errorMessage && (ru ? "контрольные фото" : "photo follow-ups")
  ].filter(Boolean);
  const partial = missing.length > 0;
  return (
    <section className="px-5 pt-5" role="status">
      <div className={`min-h-[54px] rounded-[18px] px-[18px] py-3 text-[15px] font-extrabold ${total || partial ? "bg-[#fff0d4] text-[#775319]" : "bg-[#e0f0df] text-[#235e43]"}`}>
        <div className="flex min-h-[30px] items-center gap-2 font-bold leading-[22px]">
          {!total && !partial && <Check size={18} aria-hidden />}
          {partial && !total ? (ru ? "Не все дела загрузились" : "Some tasks may be missing") : summaryText(total,count,ru)}
        </div>
        {partial && <>
          <p className="mt-1 text-sm font-semibold">
            {ru ? "Список может быть неполным. Не загрузились данные: " : "Tasks may be missing. Couldn’t load: "}{missing.join(", ")}.
          </p>
          <button type="button" className="min-h-11 text-sm font-extrabold underline" onClick={onRetry}>{t("common.tryAgain")}</button>
        </>}
      </div>
    </section>
  );
}
