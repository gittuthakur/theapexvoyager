import { internalJson } from "@/lib/leadsAccess";
import { requireAdmin } from "@/lib/adminGuard";
import { listWhatsAppConversations } from "@/services/whatsapp/whatsapp.service";

export const dynamic = "force-dynamic";

/** Owner-only inbox data; never exposes provider access tokens or webhook payloads. */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  try {
    const conversations = await listWhatsAppConversations();
    return internalJson({ conversations });
  } catch {
    return internalJson({ error: "Unable to read WhatsApp conversations" }, 503);
  }
}
