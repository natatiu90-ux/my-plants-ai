"use client";
import { supabase } from "@/lib/supabase/client";

export async function requestPlantAnalysis(body: FormData, signal?: AbortSignal) {
  const sessionResult = await supabase?.auth.getSession();
  const token = sessionResult?.data.session?.access_token;
  if (!token) throw new Error("plant_analysis_auth_required");
  return fetch("/api/analyze-plant", { method: "POST", body, signal, headers: { Authorization: `Bearer ${token}` } });
}
