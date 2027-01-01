"use client";
import { waitForAdmission } from "./analysis-wait";
import { supabase } from "@/lib/supabase/client";

export async function requestPlantAnalysis(body: FormData, signal?: AbortSignal, flowId?:string|null) {
  const sessionResult = await supabase?.auth.getSession();
  const token = sessionResult?.data.session?.access_token;
  if (!token) throw new Error("plant_analysis_auth_required");
  return waitForAdmission(() => fetch("/api/analyze-plant", { method: "POST", body, signal, headers: { ...(flowId?{"x-analytics-flow":flowId}:{}), Authorization: `Bearer ${token}` } }), signal);
}
