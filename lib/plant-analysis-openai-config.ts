export const DEFAULT_PLANT_ANALYSIS_MODEL = "gpt-6.1-terra";

const legacyModel = /^gpt-5-mini(?:-2025-08-07)?$/;
const reasoningEfforts = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
const responseVerbosities = new Set(["low", "medium", "high"]);

export function resolvePlantAnalysisConfig(env: {
  OPENAI_MODEL?: string;
  OPENAI_REASONING_EFFORT?: string;
  OPENAI_RESPONSE_VERBOSITY?: string;
}) {
  const configuredModel = env.OPENAI_MODEL?.trim() || DEFAULT_PLANT_ANALYSIS_MODEL;
  const model = legacyModel.test(configuredModel) ? DEFAULT_PLANT_ANALYSIS_MODEL : configuredModel;
  const effort = env.OPENAI_REASONING_EFFORT?.trim() || "low";
  const reasoningEffort = reasoningEfforts.has(effort) && !(model.startsWith("gpt-6") && effort === "minimal") ? effort : "low";
  const verbosity = env.OPENAI_RESPONSE_VERBOSITY?.trim() || "low";
  return {
    model,
    reasoningEffort,
    responseVerbosity: responseVerbosities.has(verbosity) ? verbosity : "low"
  };
}

export function parsePlantAnalysisOutput(response: { status?: string | null; output_text?: string | null; incomplete_details?: { reason?: string | null } | null }) {
  if (response.status !== "completed") {
    throw new Error(`OpenAI analysis did not complete: ${response.status ?? "unknown"} (${response.incomplete_details?.reason ?? "no reason"})`);
  }
  if (!response.output_text?.trim()) {
    throw new Error("OpenAI analysis returned no structured text.");
  }
  const parsed = JSON.parse(response.output_text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("OpenAI analysis returned a non-object JSON result.");
  }
  return parsed;
}
