import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import SupplierDashboard from './SupplierDashboard';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Supplier management — Internal', robots: { index: false, follow: false } };

export default async function SupplierManagementPage() {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  return <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"><SupplierDashboard /></main>;
}
