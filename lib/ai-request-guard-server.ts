import { beginShared, finishShared, sharedGuard } from "./preview-ai-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { analysisRequestGuard } from "./ai-request-policy";

type Admission = ReturnType<typeof analysisRequestGuard.begin>;

// An isolated DB must have the guard migration applied before enabling this.
// When enabled, fail closed; never silently bypass limits after an RPC error.
export async function beginAnalysisRequest(owner: string, key: string): Promise<Admission> {
  if (sharedGuard) return beginShared(owner,key);
  if (process.env.PLANT_AI_DURABLE_GUARD !== "true") return analysisRequestGuard.begin(owner, key);
  const { data, error } = await createSupabaseAdminClient().rpc("plant_ai_begin", { p_owner: owner, p_key: key });
  if (error || !data || !["new", "pending", "limited", "cached"].includes(data.kind)) throw new Error("ai_request_guard_unavailable");
  return data as Admission;
}
export async function finishAnalysisRequest(owner: string, key: string, result?: Record<string, unknown>, slot?: string) {
  if (sharedGuard) { if (!slot) throw new Error("missing_shared_slot"); return finishShared(owner,key,slot,result); }
  if (process.env.PLANT_AI_DURABLE_GUARD !== "true") {
    if (result) analysisRequestGuard.complete(key, result);
    else analysisRequestGuard.fail(key);
    return;
  }
  const { error } = await createSupabaseAdminClient().rpc("plant_ai_finish", { p_owner: owner, p_key: key, p_result: result ?? null });
  if (error) console.warn("ai_request_guard_finish_failed", { code: error.code });
}
