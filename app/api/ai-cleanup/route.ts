import { sweepExpiredAI } from "@/lib/preview-ai-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ok:false},{status:401});
  }
  try {
    return Response.json({ok:true,removed:await sweepExpiredAI()});
  } catch {
    return Response.json({ok:false},{status:503});
  }
}
