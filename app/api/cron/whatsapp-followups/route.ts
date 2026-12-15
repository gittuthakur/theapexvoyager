import { NextResponse } from "next/server";
import { sendDueWhatsAppFollowUps } from "@/services/whatsapp/whatsapp.service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && request.headers.get("authorization") === `Bearer ${secret}`);
}

/** One daily bounded run. No customer details or message bodies are returned. */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  try {
    const result = await sendDueWhatsAppFollowUps();
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ ok: false, error: "WhatsApp follow-up run unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
