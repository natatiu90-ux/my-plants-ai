"use client";

import { Check } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { summaryText } from "@/lib/home-feed";

export function AttentionBanner({count,total,partial}: { count: number; total: number; partial: boolean }) {
  const { locale } = useI18n();
  const ru = locale === "ru";
  return (
    <section className="px-5 pt-5" role="status">
      <div className={`flex min-h-[54px] items-center gap-2 rounded-[18px] px-[18px] py-3 text-[15px] font-extrabold ${total || partial ? "bg-[#fff0d4] text-[#775319]" : "bg-[#e0f0df] text-[#235e43]"}`}>
        {!total && !partial && <Check size={18} aria-hidden />}
        {partial ? (ru ? "Часть данных не загрузилась. Список дел может быть неполным." : "Some care data could not load. Tasks may be missing.") : summaryText(total,count,ru)}
      </div>
    </section>
  );
}
