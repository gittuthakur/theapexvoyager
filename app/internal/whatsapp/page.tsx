import { redirect } from "next/navigation";
import { getAdminFromCookies } from "@/lib/adminGuard";
import WhatsAppInbox from "./WhatsAppInbox";

export const dynamic = "force-dynamic";
export const metadata = { title: "WhatsApp Inbox — Internal", robots: { index: false, follow: false } };

export default async function WhatsAppInboxPage() {
  const admin = await getAdminFromCookies(["OWNER"]);
  if (!admin) redirect("/internal/login");
  return <WhatsAppInbox adminEmail={admin.email} />;
}
