import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import CashfreeSandboxConsole from './CashfreeSandboxConsole';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Cashfree Sandbox Payments — Internal',
  robots: { index: false, follow: false }
};

export default async function CashfreeSandboxPage({ searchParams }: { searchParams: Promise<{ booking?: string; order_id?: string }> }) {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');

  const query = await searchParams;
  return (
    <main className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 sm:px-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wide text-apex-500">The Apex Voyager India · Owner only</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900 sm:text-3xl">Cashfree Sandbox Payments</h1>
        <p className="mt-2 text-sm text-slate-600">Create a test payment session for an existing pending booking, open Cashfree hosted checkout, and reconcile its result from Cashfree’s server API.</p>
      </header>
      <CashfreeSandboxConsole initialBookingReference={query.booking ?? ''} returnedOrderId={query.order_id ?? ''} />
    </main>
  );
}
