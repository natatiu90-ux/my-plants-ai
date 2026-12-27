import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { planSlot, guardBucket, expiredObjects } from "./preview-ai-slots";

const bucket = guardBucket(process.env.VERCEL_ENV, process.env.VERCEL_GIT_COMMIT_REF) ?? "";
export const sharedGuard = Boolean(bucket);
const derive = (owner:string) => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!)
  .update(bucket + "/" + owner).digest();

async function privateStore() {
  if (!bucket) throw new Error("missing_guard_environment");
  const storage = createSupabaseAdminClient().storage;
  let info = await storage.getBucket(bucket);
  if (info.error && /not found/i.test(info.error.message)) {
    await storage.createBucket(bucket,{public:false,fileSizeLimit:1048576});
    info = await storage.getBucket(bucket);
  }
  if (info.error || info.data?.public !== false) throw new Error("shared_storage_unavailable");
  return storage.from(bucket);
}

export async function beginShared(owner:string,key:string) {
  const store = await privateStore();
  const folder = derive(owner).toString("hex");
  const {data,error} = await store.list(folder,{limit:1000});
  if (error || !data || data.length >= 1000) throw new Error("shared_list_failed");
  const plan = planSlot(data.map(f=>({name:f.name,created_at:f.created_at ?? ""})),key,Date.now());
  if (plan.kind === "cached") {
    const path = folder+"/"+plan.file;
    const read = await store.download(path);
    if (!read.data) throw new Error("shared_read_failed");
    const buffer = Buffer.from(await read.data.arrayBuffer());
    const decipher = createDecipheriv("aes-256-gcm",derive(owner + "/cache"),buffer.subarray(0,12));
    decipher.setAAD(Buffer.from(path));
    decipher.setAuthTag(buffer.subarray(12,28));
    const result = JSON.parse(Buffer.concat([decipher.update(buffer.subarray(28)),decipher.final()]).toString()) as Record<string,unknown>;
    return {kind:"cached" as const,result};
  }
  if (plan.kind !== "new") return plan;
  const lock = await store.upload(folder+"/"+plan.slot+".lock",Buffer.from("1"),{upsert:false,contentType:"application/octet-stream"});
  if (lock.error) {
    if (/duplicate|already exists/i.test(lock.error.message)) return {kind:"pending" as const};
    throw new Error("shared_lock_failed");
  }
  if (plan.expired.length) await store.remove(plan.expired.map(name=>folder+"/"+name));
  return {kind:"new" as const,slot:plan.slot};
}

export async function finishShared(owner:string,key:string,slot:string,result?:Record<string,unknown>) {
  const path = derive(owner).toString("hex")+"/"+slot+"."+key+(result?".ok":".fail");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",derive(owner+"/cache"),iv);
  cipher.setAAD(Buffer.from(path));
  const body = Buffer.concat([cipher.update(JSON.stringify(result ?? null)),cipher.final()]);
  const {error} = await createSupabaseAdminClient().storage.from(bucket).upload(path,
    Buffer.concat([iv,cipher.getAuthTag(),body]),{upsert:false,contentType:"application/octet-stream"});
  if(error) throw new Error("shared_finish_failed");
}

// Called independently of paid AI traffic by the authenticated daily job.
export async function sweepExpiredAI() {
  if (!sharedGuard) return 0;
  const store = await privateStore();
  const now = Date.now();
  let removed = 0;
  // Collect directory names before removing objects so offsets remain stable.
  const folders: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await store.list("", {limit:100, offset, sortBy:{column:"name",order:"asc"}});
    if (page.error || !page.data) throw Error("guard_directory_failed");
    for (const dir of page.data) if (/^[a-f0-9]{64}$/.test(dir.name)) folders.push(dir.name);
    if (page.data.length < 100) break;
  }
  for (const folder of folders) {
    const page = await store.list(folder,{limit:1000,sortBy:{column:"created_at",order:"asc"}});
    if (page.error || !page.data) throw Error("guard_list_failed");
    const names = expiredObjects(page.data.map(f=>({name:f.name,created_at:f.created_at ?? ""})),now);
    if (!names.length) continue;
    const result = await store.remove(names.map(name=>folder+"/"+name));
    if (result.error) throw Error("guard_cleanup_failed");
    removed += names.length;
  }
  return removed;
}
