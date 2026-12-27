import { DEFAULT_PLANT_ANALYSIS_MODEL, resolvePlantAnalysisConfig, parsePlantAnalysisOutput } from "./plant-analysis-openai-config";

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`);
}
function rejects(fn: () => unknown) {
  try { fn(); } catch { return; }
  throw new Error("Expected function to reject the invalid response.");
}

equal(resolvePlantAnalysisConfig({}).model, DEFAULT_PLANT_ANALYSIS_MODEL);
equal(resolvePlantAnalysisConfig({ OPENAI_MODEL: "  " }).model, DEFAULT_PLANT_ANALYSIS_MODEL);
equal(resolvePlantAnalysisConfig({ OPENAI_MODEL: "gpt-5-mini" }).model, DEFAULT_PLANT_ANALYSIS_MODEL);
equal(resolvePlantAnalysisConfig({ OPENAI_MODEL: "gpt-5-mini-2025-08-07" }).model, DEFAULT_PLANT_ANALYSIS_MODEL);
equal(resolvePlantAnalysisConfig({ OPENAI_REASONING_EFFORT: "minimal" }).reasoningEffort, "low");
equal(resolvePlantAnalysisConfig({ OPENAI_REASONING_EFFORT: "invalid" }).reasoningEffort, "low");
equal(resolvePlantAnalysisConfig({ OPENAI_REASONING_EFFORT: "none" }).reasoningEffort, "none");
equal(resolvePlantAnalysisConfig({ OPENAI_MODEL: "custom-model", OPENAI_REASONING_EFFORT: "medium" }).model, "custom-model");
equal(resolvePlantAnalysisConfig({ OPENAI_RESPONSE_VERBOSITY: "invalid" }).responseVerbosity, "low");
equal(parsePlantAnalysisOutput({status: "completed", output_text: '{"detectedSpecies":"Croton"}'}).detectedSpecies, "Croton");
rejects(() => parsePlantAnalysisOutput({status: "incomplete", output_text: '{"a":1}', incomplete_details: {reason:"max_output_tokens"}}));
rejects(() => parsePlantAnalysisOutput({status: "completed", output_text: ""}));
rejects(() => parsePlantAnalysisOutput({status: "completed", output_text: "null"}));
rejects(() => parsePlantAnalysisOutput({status: "completed", output_text: "[]"}));
rejects(() => parsePlantAnalysisOutput({status: "completed", output_text: "not JSON"}));
