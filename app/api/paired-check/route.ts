import { createHash } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { sendCarePush, pushErrorCode } from "@/lib/push-server";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const ids = new URL(request.url).searchParams.get("pair") || "";
  if (process.env.VERCEL_ENV !== "preview" || Date.now()>Date.parse("2026-12-29T19:35:00Z") ||
      createHash("sha256").update(ids).digest("hex") !== "d88f64df130c2d02f249805b55c9bd3da426707b7240349ef820a3f36e41e848") return new Response(null,{status:404});
  const db=createSupabaseAdminClient();
  const results=[];
  for(const id of ids.split(",")){
    const {data:d,error}=await db.from("notification_deliveries").update({error_code:"claimed"}).eq("id",id)
      .eq("status","pending").is("error_code",null).in("notification_type",["test_photo","test_soil"]).select("*").maybeSingle();
    if(!d){results.push(error?.code||"already claimed");continue}
    const {data:s}=await db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("id",d.subscription_id).eq("user_id",d.user_id).is("disabled_at",null).maybeSingle();
    if(!s || !s.endpoint.startsWith("https://web.push.apple.com/")){results.push("inactive");continue}
    const photo=d.notification_type==="test_photo";
    let status=0;
    try{
      const response=await sendCarePush(s,{
        title:photo?"Тест · Фото Плюши":"Тест · Почва Плюши",
        body:photo?"Нажми, чтобы открыть добавление фото.":"Нажми, чтобы открыть проверку почвы.",
        plantId:d.plant_id,deliveryId:id,url:"/plants/"+d.plant_id+"?action="+(photo?"add_photo":"check_soil"),
        tag:(photo?"plant-photo-":"plant-care-")+d.plant_id
      });
      status=response.statusCode;
    } catch(e){status=Number(pushErrorCode(e))||0}
    const ok=status>=200&&status<300;
    const {error:err}=await db.from("notification_deliveries").update({status:ok?"sent":"failed",sent_at:ok?new Date().toISOString():null,error_code:ok?null:String(status)}).eq("id",id);
    results.push([d.notification_type,status,err?.code]);
  }
  return Response.json({results},{headers:{"Cache-Control":"no-store"}});
}