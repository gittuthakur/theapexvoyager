import { internalJson } from '@/lib/leadsAccess';
import { requireAdmin } from '@/lib/adminGuard';
import { connectDB } from '@/lib/mongodb';
import { escapeRegExp } from '@/lib/regex';
import { Hotel } from '@/models/Hotel';
import { VEHICLE_CATEGORIES } from '@/lib/quotation/types';

export const dynamic = 'force-dynamic';

/**
 * Stay discovery for the quotation builder. Every result is a CATALOGUE LISTING: it carries no supplier rate
 * (catalogue prices are not supplier costs) and no availability. Verified-supplier status can only be set by an
 * admin who records a supplier reference on the line.
 */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ('response' in auth) return auth.response;
  try {
    const q = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 60);
    let hotels: Array<{ name: string; destination: string; category: string; source: 'catalogue_listing' }> = [];
    if (q.length >= 2) {
      await connectDB();
      const rx = new RegExp(escapeRegExp(q), 'i');
      const rows = await Hotel.find({ $or: [{ title: rx }, { location: rx }] }).select('title location category').limit(15).lean() as Array<{ title: string; location: string; category: string }>;
      hotels = rows.map(h => ({ name: h.title, destination: h.location, category: h.category, source: 'catalogue_listing' }));
    }
    return internalJson({ hotels, vehicleCategories: VEHICLE_CATEGORIES });
  } catch {
    return internalJson({ error: 'Unable to search the catalogue' }, 503);
  }
}
