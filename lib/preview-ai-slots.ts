export type StoredSlot = { name: string; created_at: string };
export const hour = 3600000;
export const reuseMs = 5 * 60000;

// All callers competing for the next sequence number must create the exact
// same object with upsert disabled. Only the successful writer may call AI.
export function planSlot(files: StoredSlot[], key: string, now: number) {
  const age = (f: StoredSlot) => now - Date.parse(f.created_at);
  if (files.some(f => !Number.isFinite(age(f)))) throw new Error("invalid_guard_timestamp");
  const locks = files.filter(f => /^\d+\.lock$/.test(f.name));
  const cached = files.find(f => f.name.endsWith("." + key + ".ok") && age(f) < reuseMs);
  if (cached) return { kind: "cached" as const, file: cached.name };
  const last = Math.max(0, ...locks.map(f => Number(f.name.split(".")[0])));
  if (locks.some(f => age(f) < reuseMs && !files.some(x => x.name.startsWith(f.name.split(".")[0]+".") && /\.(ok|fail)$/.test(x.name)))) {
    return { kind: "pending" as const };
  }
  if (locks.filter(f => age(f) < hour).length >= 20) return { kind: "limited" as const };
  return { kind: "new" as const, slot: String(last+1), expired: files.filter(f => age(f) > hour * 2).map(f=>f.name) };
}

// A deployment must never share objects or encryption contexts across environments.
export function guardBucket(env?: string, branch?: string) {
  if (env === "production") return "my-plants-production-ai-v1";
  if (env === "preview" && (branch === "fix/ai-analysis-terra-preview" || branch ==="preview/mobile-care-p0")) return "my-plants-preview-ai-v1";
  return null;
}

// Keep rate-limit records for the whole window plus a grace period.
export function expiredObjects(files: StoredSlot[], now: number) {
  return files.filter(file => /^\d+\.(?:lock|[a-f0-9]{64}\.(?:ok|fail))$/.test(file.name) &&
    now - Date.parse(file.created_at) > 2 * hour).map(file => file.name);
}

