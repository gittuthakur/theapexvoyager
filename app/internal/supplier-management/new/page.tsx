import { redirect } from 'next/navigation';
import { getAdminFromCookies } from '@/lib/adminGuard';
import SupplierForm from '../SupplierForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'New supplier — Internal', robots: { index: false, follow: false } };

export default async function NewSupplierPage() {
  const admin = await getAdminFromCookies(['OWNER']);
  if (!admin) redirect('/internal/login');
  return <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6"><SupplierForm /></main>;
}
