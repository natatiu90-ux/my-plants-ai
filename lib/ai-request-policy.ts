import { createHash } from "node:crypto";

type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } } | null | undefined;
export function analysisUsage(model: string, usage: Usage) {
  const input = usage?.input_tokens ?? null;
  const output = usage?.output_tokens ?? null;
  const cached = Math.min(input ?? 0, Math.max(0, usage?.input_tokens_details?.cached_tokens ?? 0));
  const estimatedCostUsd = /^gpt-6\.1-terra(?:$|-)/.test(model) && input !== null && output !== null
    ? ((input - cached) + cached * 0.05 + output * 5) / 1_000_000 : null;
  return { inputTokens: input, outputTokens: output, cachedInputTokens: cached, reasoningTokens: usage?.output_tokens_details?.reasoning_tokens ?? null, estimatedCostUsd };
}

// Per-user, per-content key, not client file names or transient upload IDs.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  const obj = value as Record<string,unknown>;
  return Object.fromEntries(Object.keys(obj).sort().map(key => {
    let v = obj[key];
    if (typeof v === "string" && ["environmentContext","previousAnalysis","recentCareEvents","userProvidedSpecies","comparisonTargetPhotoIds"].includes(key)) {
      try { v = JSON.parse(v); } catch { /* Preserve free text. */ }
    }
    return [key,canonical(v)];
  }));
}
export async function analysisRequestKey(userId: string, version: string, context: unknown, files: File[]) {
  const hash = createHash("sha256").update(JSON.stringify([userId, version, canonical(context)]));
  for (const file of files) hash.update(createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest());
  return hash.digest("hex");
}

type Result = Record<string, unknown>;
type Entry = { expires: number; pending: boolean; result?: Result; owner: string };
export function createAnalysisRequestGuard(options: { ttlMs?: number; limit?: number; windowMs?: number; now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? 5 * 60_000;
  const windowMs = options.windowMs ?? 60 * 60_000;
  const limit = options.limit ?? 20;
  const entries = new Map<string, Entry>();
  const calls = new Map<string, number[]>();
  return {
    begin(owner: string, key: string): { kind: "new" | "pending" | "limited"; slot?: string } | { kind: "cached"; result: Result } {
      const t = now();
      entries.forEach((value, id) => { if (value.expires <= t) entries.delete(id); });
      calls.forEach((values, id) => { const recent = values.filter(v => v > t - windowMs); if (recent.length) calls.set(id, recent); else calls.delete(id); });
      const entry = entries.get(key);
      if (entry?.owner === owner) {
        if (entry.result) return { kind: "cached", result: entry.result };
        if (entry.pending) return { kind: "pending" };
      }
      const history = calls.get(owner) ?? [];
      if (history.length >= limit || entries.size >= 500 || calls.size >= 5000 ||
        Array.from(entries.values()).some(value => value.owner === owner && value.pending)) return { kind: "limited" };
      entries.set(key, { owner, expires: t + ttl, pending: true });
      calls.set(owner, [...history, t]);
      return { kind: "new" };
    },
    complete(key: string, result: Result) {
      const entry = entries.get(key);
      if (entry) entries.set(key, { ...entry, pending: false, result, expires: now() + ttl });
    },
    fail(key: string) { entries.delete(key); }
  };
}
export const analysisRequestGuard = createAnalysisRequestGuard();
