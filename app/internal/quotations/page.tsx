import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import QuotationList from './QuotationList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Quotations — Internal', robots: { index: false, follow: false } };

export default async function QuotationsPage() {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  return <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6"><QuotationList /></main>;
}
