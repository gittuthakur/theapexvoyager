import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import QuotationBuilder from '../QuotationBuilder';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'New quotation — Internal', robots: { index: false, follow: false } };

/** Requires an authenticated OWNER session before anything renders. `?leadId=` prefills from a CRM lead (read-only). */
export default async function NewQuotationPage({ searchParams }: { searchParams: Promise<{ leadId?: string | string[] }> }) {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  const { leadId } = await searchParams;
  const lead = typeof leadId === 'string' && /^[a-f\d]{24}$/i.test(leadId) ? leadId : undefined;
  return <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6"><QuotationBuilder quotationId={null} leadId={lead} /></main>;
}
