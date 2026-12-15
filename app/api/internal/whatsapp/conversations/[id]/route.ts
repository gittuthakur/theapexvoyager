import { internalJson, readInternalJson } from "@/lib/leadsAccess";
import { requireAdmin } from "@/lib/adminGuard";
import { updateWhatsAppConversation } from "@/services/whatsapp/whatsapp.service";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  try {
    const body = await readInternalJson(request);
    if (Object.keys(body).length !== 1 || !["resume_ai", "handoff", "close"].includes(String(body.action))) {
      return internalJson({ error: "Invalid action" }, 400);
    }
    const result = await updateWhatsAppConversation((await params).id, body.action as "resume_ai" | "handoff" | "close", auth.identity.email);
    return result.ok ? internalJson({ ok: true }) : internalJson({ error: result.error }, result.status);
  } catch {
    return internalJson({ error: "Invalid request" }, 400);
  }
}
