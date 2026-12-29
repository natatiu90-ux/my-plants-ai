import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getUserFromRequest } from "@/lib/supabase/server";

function normalizeTime(value: unknown) {
  return typeof value === "string" && /^\d{2}:\d{2}$/.test(value) ? value : null;
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ok:false},{status:401});
  const db = createSupabaseAdminClient();
  const [prefs, excluded] = await Promise.all([
    db.from("user_settings").select("care_notifications_enabled,preferred_notification_time,quiet_hours_start,quiet_hours_end").eq("user_id",user.id).maybeSingle(),
    db.from("plants").select("id").eq("user_id",user.id).eq("notification_enabled",false).limit(1)
  ]);
  if (prefs.error || excluded.error) return NextResponse.json({ok:false},{status:500});
  return NextResponse.json({
    enabled: Boolean(prefs.data?.care_notifications_enabled),
    partial: Boolean(prefs.data?.care_notifications_enabled && excluded.data?.length),
    time: prefs.data?.preferred_notification_time?.slice(0,5) ?? "09:00",
    start: prefs.data ? prefs.data.quiet_hours_start?.slice(0,5) ?? "" : "22:00",
    end: prefs.data ? prefs.data.quiet_hours_end?.slice(0,5) ?? "" : "08:00"
  },{headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as {
    enabled?: boolean;
    preferredTime?: string;
    quietHoursStart?: string | null;
    quietHoursEnd?: string | null;
    timezone?: string;
    locale?: string;
  } | null;
  if (typeof body?.enabled === "boolean") {
    const db = createSupabaseAdminClient();
    // Turning the account switch on without a browser subscription is only
    // allowed for an already active account migrating from individual settings.
    const { data, error } = await db.from("user_settings")
      .update({care_notifications_enabled:body.enabled})
      .eq("user_id",user.id).eq("care_notifications_enabled",true).select("user_id").maybeSingle();
    return NextResponse.json({ok:!!data && !error},{status:error?500:data?200:409});
  }
  const preferredTime = normalizeTime(body?.preferredTime) ?? "09:00";

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from("user_settings").upsert(
    {
      user_id: user.id,
      preferred_notification_time: preferredTime,
      quiet_hours_start: normalizeTime(body?.quietHoursStart),
      quiet_hours_end: normalizeTime(body?.quietHoursEnd),
      timezone: body?.timezone ?? null,
      notification_locale: body?.locale ?? null
    },
    { onConflict: "user_id" }
  );

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
