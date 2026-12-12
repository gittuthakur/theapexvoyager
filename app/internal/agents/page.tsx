import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import AgentControlRoom from './AgentControlRoom';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'AI Agent Control Room — Internal', robots: { index: false, follow: false } };

export default async function AgentControlRoomPage() {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  return <AgentControlRoom adminEmail={admin.email} />;
}
