import { notFound, redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import SupplierDetail from '../SupplierDetail';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Supplier — Internal', robots: { index: false, follow: false } };

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) notFound();
  return <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6"><SupplierDetail id={id} /></main>;
}
