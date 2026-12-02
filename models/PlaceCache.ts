import mongoose, { Schema, type Document } from 'mongoose';
import { STAY_TYPES, type StayType } from '@/types/stay';
import { registerPhotoPersistenceGuard } from '@/lib/photoPersistenceHooks';

const { model, models } = mongoose;

// One document per real-world place (unique on placeId), tagged with which
// destination + accommodation category it was found under.
//
// PHASE 1 CHANGE (2026-09 Google Places cost-control audit): this collection previously
// carried a `expireAfterSeconds: 30 days` TTL index on `updatedAt`, so an unrefreshed
// place would be physically deleted a month after its last write. That made sense when a
// public cache MISS silently fell back to a live Google call (deleting an entry just
// meant "it'll be refetched on the next visitor"). Now that lib/stays.ts's public read
// path is Mongo-only and Google is only ever called by the controlled daily refresh job
// (lib/staysRefresh.ts, via app/api/cron/refresh-stays/route.ts), a TTL delete would mean
// a single missed/failed refresh cycle makes real, previously-published catalogue data
// vanish from the live site for no visitor-facing reason — exactly what Part 4 of the
// Phase 1 brief prohibits. Freshness is now tracked separately, via this document's own
// `updatedAt` (still bumped by every successful refresh write) and the refresh run's own
// audit trail (models/StaysRefreshRun.ts) — never by deleting the record itself.
//
// DEPLOYMENT NOTE: Mongoose does not alter an EXISTING index's options on reconnect —
// removing `expireAfterSeconds` here only changes what a brand-new deployment/index build
// creates. The already-live MongoDB deployment's `updatedAt_1` TTL index must be dropped
// out-of-band (e.g. `db.placecaches.dropIndex('updatedAt_1')` via the Mongo shell/Atlas
// UI) for this change to take effect there — see the Phase 1 report's "remaining risks"
// section. This was intentionally NOT done from this session (no live database access;
// Part 0 of the audit this phase followed was explicitly read-only about MongoDB).
export interface PlaceCacheDocument extends Document {
  placeId: string;
  name: string;
  slug: string;
  stayType: StayType;
  formattedAddress?: string;
  latitude?: number;
  longitude?: number;
  /** When latitude/longitude were fetched from Google. Google allows caching them for at most 30 days (lib/googlePlacesRetention.ts). */
  coordinatesCachedAt?: Date;
  rating?: number;
  userRatingCount?: number;
  photos: string[];
  customPrice?: number;
  destinationSlug: string;
  /** The exact location string this row was fetched for (lib/stays.ts's `location`
   *  param — e.g. "Sangla" for the Kinnaur/Chitkul/Sangla Valley destinations that all
   *  legitimately search the same real town under Phase B's canonical mapping). Part of
   *  the read/write key alongside destinationSlug+stayType so that if a destination's
   *  canonical search location ever changes (as several did in Phase B), old rows fetched
   *  under the previous location text are never silently served as if still valid —
   *  a fresh fetch under the new location text simply misses the cache instead. */
  searchLocation: string;
  /** Google's raw place `types` (e.g. "lodging", "hotel"). */
  types?: string[];
  googleMapsUri?: string;
  websiteUri?: string;
  /** See lib/placeLocationSafety.ts — a 'wrong-location' result is filtered out before
   *  it ever reaches this collection, so only the three "shown" values are ever stored. */
  locationClassification: 'exact' | 'nearby' | 'access-base';
  createdAt: Date;
  updatedAt: Date;
}

const PlaceCacheSchema = new Schema<PlaceCacheDocument>(
  {
    placeId: { type: String, required: true },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    stayType: { type: String, enum: STAY_TYPES, required: true },
    formattedAddress: { type: String },
    latitude: { type: Number },
    longitude: { type: Number },
    coordinatesCachedAt: { type: Date },
    rating: { type: Number },
    userRatingCount: { type: Number },
    photos: { type: [String], default: [] },
    customPrice: { type: Number },
    destinationSlug: { type: String, required: true },
    searchLocation: { type: String, required: true },
    types: { type: [String] },
    googleMapsUri: { type: String },
    websiteUri: { type: String },
    locationClassification: { type: String, enum: ['exact', 'nearby', 'access-base'], required: true }
  },
  { timestamps: true }
);

// Chokepoint for Google photo references (lib/photoPersistenceHooks.ts): while GOOGLE_PHOTO_PERSISTENCE_MODE is enforce (the default) no Mongoose
// write on this model (create/save, insertMany, bulkWrite, updateOne/updateMany, findOneAndUpdate, findOneAndReplace, replaceOne) stores a
// Google-origin photo URL or photo name, at any path or operator. The raw driver is NOT covered: do not write through Model.collection.
registerPhotoPersistenceGuard(PlaceCacheSchema);

// NOT unique on `placeId` alone: two different destinations can legitimately search the
// same real town under Phase B's canonical mapping (e.g. Kinnaur and Sangla Valley both
// resolve to "Sangla") and both are entitled to cache the same real Google place under
// their own destinationSlug — a standalone-unique placeId index would let the second
// destination's upsert silently overwrite (and hide from the first destination) a place
// both should independently see.
PlaceCacheSchema.index({ placeId: 1, destinationSlug: 1, stayType: 1 }, { unique: true });
// Supports the read path: PlaceCache.find({ destinationSlug, stayType, searchLocation }).
PlaceCacheSchema.index({ destinationSlug: 1, stayType: 1, searchLocation: 1 });
// Supports the daily coordinate cleanup (lib/googlePlacesRetention.ts). NOT a TTL index: a TTL index would delete the whole document, and the Place ID must survive.
PlaceCacheSchema.index({ coordinatesCachedAt: 1 }, { sparse: true });

// `models.PlaceCache` survives Next.js dev hot-reloads — without this guard, re-running
// this module would call `model()` on an already-registered name and throw.
export const PlaceCache = models.PlaceCache ?? model<PlaceCacheDocument>('PlaceCache', PlaceCacheSchema);
