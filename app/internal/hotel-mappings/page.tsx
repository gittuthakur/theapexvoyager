import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { isLocalDevelopment } from '@/lib/env';
import { getMappingCandidates } from '@/services/pricing/hotelMappingRegistry.service';
import { HBX_DESTINATION_MAPPINGS } from '@/config/hbxDestinations.config';
import { connectDB } from '@/lib/mongodb';
import { PlaceCache } from '@/models/PlaceCache';
import HotelMappingReviewClient from './HotelMappingReviewClient';
import { serializeMapping } from './serializeMapping';

export const dynamic = 'force-dynamic';

// noindex/nofollow is defense-in-depth only — the real protection is the notFound()
// guard below, not this metadata. A search engine that somehow reached this URL in a
// real deployment would still get a genuine 404 response, never this page's content.
export const metadata: Metadata = {
  title: 'Hotel Mapping Review (Internal)',
  robots: { index: false, follow: false }
};

/**
 * Local-development-only internal tool — never a customer-facing page, and never
 * reachable by hiding its nav link alone. Guarded here at the server-component level
 * with `notFound()`, the same isLocalDevelopment() convention every other internal
 * surface in this app already uses (lib/internalRouteGuard.ts's app/api/internal/*
 * routes): every real hosting deployment sets NODE_ENV to 'production' (lib/env.ts's
 * own doc comment), so a request for this route in any real deployment gets Next's
 * genuine 404 page, not this component's markup — the guard runs before any data is
 * fetched or rendered, not just before some UI is hidden.
 */
export default async function HotelMappingReviewPage() {
  if (!isLocalDevelopment()) {
    notFound();
  }

  const [pending, confirmed, rejected, disabled] = await Promise.all([
    getMappingCandidates({ status: 'PENDING_REVIEW' }),
    getMappingCandidates({ status: 'CONFIRMED' }),
    getMappingCandidates({ status: 'REJECTED' }),
    getMappingCandidates({ status: 'DISABLED' })
  ]);

  // The Google business name is not stored on a mapping: read it from the live source (PlaceCache) for the places on screen.
  const placeIds = [...new Set([...pending, ...confirmed, ...rejected, ...disabled].map((row) => row.googlePlaceId))];
  const nameByPlaceId = new Map<string, string>();
  if (placeIds.length > 0) {
    await connectDB();
    for (const doc of await PlaceCache.find({ placeId: { $in: placeIds } }, { placeId: 1, name: 1 }).lean()) {
      if (doc.placeId && doc.name && !nameByPlaceId.has(doc.placeId)) nameByPlaceId.set(doc.placeId, doc.name);
    }
  }
  const serialize = (row: (typeof pending)[number]) => serializeMapping(row, nameByPlaceId);

  return (
    <HotelMappingReviewClient
      pending={pending.map(serialize)}
      confirmed={confirmed.map(serialize)}
      rejected={rejected.map(serialize)}
      disabled={disabled.map(serialize)}
      destinations={HBX_DESTINATION_MAPPINGS.map((mapping) => ({ slug: mapping.slug, hbxName: mapping.hbxName }))}
    />
  );
}
