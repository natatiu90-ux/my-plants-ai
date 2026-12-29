"use client";

import { Bell, Camera, Droplets, Sprout, BookOpen } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { detailAction, type HomeRow } from "@/lib/home-feed";
import { useCarePresentation } from "./useCarePresentation";

export function PrimaryCareAction({row,onAction,disabled}:{
  row:HomeRow;
  onAction:()=>void;
  disabled:boolean;
}) {
  const {locale}=useI18n();
  const {labels}=useCarePresentation(row);
  const action=detailAction(row);
  if (!action) return null;
  const Icon={water:Droplets,check_soil:Sprout,add_photo:Camera,review:BookOpen,remind:Bell}[action];
  const tone=action==="water" || action==="check_soil" ? "from-[#f0b96d] to-[#c9852e]" : "from-[#92cc90] to-[#528e55]";
  const label=action==="remind" ? (locale==="ru"?"Напомнить о фото":"Remind me about the photo")
    :action==="water" ? (locale==="ru"?"Полить растение":"Water plant") :labels[action];
  return <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 mx-auto w-full max-w-[430px] bg-gradient-to-t from-cream via-cream to-transparent px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-7">
    <button type="button" onClick={onAction} disabled={disabled}
      className={`pointer-events-auto flex min-h-[58px] w-full items-center justify-center gap-2 rounded-[22px] bg-gradient-to-br ${tone} px-4 text-base font-extrabold text-white shadow-fab active:translate-y-0.5 disabled:opacity-60`}>
      <Icon aria-hidden size={20}/>{label}
    </button>
  </div>;
}
