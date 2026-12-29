"use client";

import { Fragment } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { HomeRow } from "@/lib/home-feed";
import { usePlantStore } from "@/data/PlantStore";
import { PlantCard } from "./PlantCard";

export function PlantList({ rows }: { rows: HomeRow[] }) {
  const { getCoverPhoto } = usePlantStore();
  const { locale } = useI18n();
  const later = rows.findIndex(row => !row.tasks.length);
  return (
    <section className="flex flex-col gap-6 px-5 pt-4">
      {rows.map((row,index) => {
        const cover = getCoverPhoto(row.plant.id);
        return (
          <Fragment key={row.plant.id}>
            {index === later && <h2 className="-mb-3 pt-1 font-rounded text-xl font-extrabold leading-[26px] text-ink">{locale === "ru" ? "Позже" : "Later"}</h2>}
            <PlantCard row={row} coverPhotoUrl={cover?.thumbnailUrl ?? cover?.url ?? "/plants/martha.png"} />
          </Fragment>
        );
      })}
    </section>
  );
}
