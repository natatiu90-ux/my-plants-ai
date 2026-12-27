type RpcError = { code?: string; message?: string; details?: string };
type RpcResult = { data: unknown; error: RpcError | null };
type RevisionRpc = (args: Record<string, unknown>) => PromiseLike<RpcResult>;

export const legacyRevisionMetadataKey = "__recommendationRevision";

// Older deployments may still expose the seven-argument transactional RPC.
export async function persistRecommendationRevision(rpc: RevisionRpc, args: Record<string, unknown>) {
  async function call(payload: Record<string, unknown>) {
    let result = await rpc(payload);
    if (result.error?.code === "23505" && (result.error.message ?? "").includes("plant_recommendation_revisions_one_current_idx")) result = await rpc(payload);
    return result;
  }

  let { data, error } = await call(args);
  if (error?.code === "PGRST202") {
    const legacy = await call({
      target_plant_id: args.target_plant_id,
      source_analysis_id: args.source_analysis_id,
      recommendations_input: args.recommendations_input,
      structured_result_input: args.structured_result_input,
      reason_input: args.reason_text_input,
      changed_context_input: args.changed_context_input,
      context_snapshot_input: {
        ...(args.context_snapshot_input as Record<string, unknown>),
        [legacyRevisionMetadataKey]: {
          reasonType: args.reason_type_input,
          promptVersion: args.prompt_version_input,
          recommendationVersion: args.recommendation_version_input,
          modelVersion: args.model_version_input,
          impactLevel: args.impact_level_input,
          changeSummary: args.change_summary_input
        }
      }
    });
    data = legacy.data;
    error = legacy.error;
  }
  if (error) throw new Error(`recommendation_revision_save_failed [${error.code ?? "unknown"}]: ${error.message ?? "Unknown database error"}`);
  if (typeof data === "string" && data) return { created: true, unchanged: false, revisionId: data };
  const result = data as { created?: unknown; unchanged?: unknown; revision_id?: unknown } | null;
  if (!result || typeof result.revision_id !== "string") throw new Error("recommendation_revision_id_missing");
  return { created: result.created === true, unchanged: result.unchanged === true, revisionId: result.revision_id };
}
