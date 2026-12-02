# Google Places storage compliance

What this site stores of Google Places content, how long, what it shows and how it attributes it, and what is still undecided. The rules and every field
classification are also in code (`lib/googlePlacesRetention.ts`, `lib/photoPersistenceGuard.ts`) and pinned by tests that fail when a field is added without a
decision; this page is the human summary.

## Where the rules come from

Read on 2026-12-01 from the Places API policies page and the Place Photos page (quotes are Google's words):
- https://developers.google.com/maps/documentation/places/web-service/policies
- https://developers.google.com/maps/documentation/places/web-service/place-photos
- https://cloud.google.com/maps-platform/terms/maps-service-terms: **the page body did not load when fetched, so nothing here is taken from it.** Where the policies page says content may be cached
  "only as expressly permitted under the Google Maps Platform Service Specific Terms", the exceptions in those terms are **unverified**, and this site does not assume any.

| Topic | What Google says |
|---|---|
| Place IDs | "You can therefore store place ID values indefinitely." |
| Latitude and longitude | May be cached "for up to 30 consecutive calendar days, after which you must delete the cached coordinates". |
| Photo names | "You cannot cache a photo name. Also, the name can expire." |
| Other content | Prohibited: "copy and save business names, addresses, or user reviews". Cache or store Google Maps Content "only as expressly permitted under the ... Service Specific Terms". Recommended: "Store exempt identifiers such as the place ID to fetch fresh details when a user interacts with a place." Ratings and review counts are not mentioned individually; the general rule applies to them. |
| Attribution without a Google map | "Attribution should take the form of the Google Maps logo whenever possible." "In cases where space is limited, the text Google Maps is acceptable." |
| Logo | Height 16 to 19dp; clear space 10dp left, right, top and 5dp bottom; the outlined logo on a busy background (a map or image), the plain logo on a plain background; do not modify it or distort it; keep an accessible contrast; "Include an accessibility label with the text Google Maps". |
| Text form | White, #1F1F1F or #5E5E5E; 12sp minimum, 16sp maximum; "Don't wrap Google Maps onto multiple lines". |
| Placement | "Position attribution near the top or bottom of the content, and within the same visual container." |
| Photo credit | "You must always credit the author when displaying photos or reviews": the author's avatar, name and profile link, "when space allows". |
| Source photo | "End-users must always have access to view the individual source photo ... on Google Maps using the provided googleMapsUri." |
| Thumbnails | "If space is limited (such as in a gallery or for thumbnails), the author attribution can be omitted", provided "the user is able to access a larger version of the image" that carries the full attribution. |
| Reporting | `flagContentUri` is under "Enable content reporting (recommended)". |

## Every stored Google-derived field and its treatment

`PlaceCache` (one document per place per destination and category)

| Field | Class | Treatment |
|---|---|---|
| `placeId` | Place ID | kept indefinitely |
| `latitude`, `longitude` | coordinates | **expire 29 days after `coordinatesCachedAt`** (Google's limit is 30): hidden on read, deleted by the daily job |
| `coordinatesCachedAt` | clock | set when the refresh writes the coordinates; not a TTL index (it would delete the Place ID with the document) |
| `photos` | photo reference | never stored (enforce mode); older values dropped on read and by the migration |
| `name`, `formattedAddress` | other Google content | **NOT changed. Prohibited-category content (business names, addresses). Open decision, see "PlaceCache" below.** |
| `rating`, `userRatingCount`, `types`, `googleMapsUri`, `websiteUri` | other Google content | **NOT changed. Open decision.** |
| `slug`, `locationClassification`, `stayType` | derived from Google content or from our query | follow the content they derive from |
| `customPrice`, `destinationSlug`, `searchLocation` | first-party | kept |

`HotelProviderMapping` (a supplier hotel linked to a Google Place by a human reviewer)

| Field | Class | Treatment |
|---|---|---|
| `googlePlaceId` | Place ID | kept indefinitely; it is the key of the mapping |
| `providerHotelId`, `providerHotelName`, `providerDestinationCode`, `providerLatitude`, `providerLongitude` | supplier (HBX) data | kept; not Google data |
| `status`, `confirmedBy`, `confirmedAt`, `destinationSlug`, `provider` | first-party | kept |
| `googleLatitude`, `googleLongitude` | coordinates | **expire 29 days after `googleCoordinatesCachedAt`** (Google's limit is 30) |
| `googleCoordinatesCachedAt` | clock | **inherits the time the coordinates were fetched from Google** (the PlaceCache clock), never the time they were copied, so a copy cannot outlive its source |
| `distanceMeters` | derived from the coordinates | expires with them (otherwise a lasting trace of a coordinate) |
| `googleHotelName` | Google business name | **no longer written**; stored copies are unset by the migration. The review screen reads the name from PlaceCache at display time. |
| `nameSimilarity`, `hasCoordinateAnomaly` | derived scores | **kept as evidence.** A score and a boolean from which no Google text or coordinate can be recovered. This is a judgement call, not a Google permission. |

A confirmed mapping keeps working with only the Place ID and the supplier hotel id: pricing reads `googlePlaceId`, `provider`, `providerHotelId` and `status` and nothing else.

`DestinationSearchCache`: `results` holds normalised Google attraction results (title, address, rating, review count, Place ID) with photo references removed and no coordinates. A TTL index deletes
each document 30 days after `updatedAt`. This bounds it to 30 days but does not make storing names and addresses permitted (same open decision as PlaceCache).

`Destination` is curated first-party content. Its optional Google enrichment fields (`formattedAddress`, `rating`, `userRatingCount`, `lastSyncedAt`, `source`) are not written by anything in this repository.
A Google photo reference in `photos` is removed by the guard and the migration. Whether production holds enrichment values was not read.

`ExcludedPlace.propertyName` is typed by an administrator; if it was copied from Google it falls under the same open decision (minor).

## Coordinates: the 30-day limit, enforced at 29 days

- The stays refresh sets `coordinatesCachedAt` to the moment it writes coordinates, and only then. A record with no clock (older data) is judged by `updatedAt`, then `createdAt`; with no timestamp the coordinates count as expired.
  The boundary counts as expired: 29 days old is deleted, 29 days minus a millisecond is kept.
- **Why 29 and not 30.** Google says "up to 30 consecutive calendar days" and does not say how days are counted. A record held 30 x 24 hours can touch **31** calendar dates (fetched 23:59 on day 1, still held at 23:59 on day 31); held 29 x 24 hours it touches at most 30 in any fixed-offset time zone at any time of day. `lib/googlePlacesRetention.test.ts` computes both. A daylight-saving change inside the window can move this by an hour; `COORDINATE_SAFETY_MARGIN_DAYS` can be raised for more margin. This only shortens retention; it never extends it. **Still unknown:** whether Google counts from the fetch or from the start of the day, and whether copies in another table (mapping rows) are covered; the mapping rows inherit the original clock, which is the conservative reading.
- Read side: `toStay`, the HBX candidate generator and the mapping review screen never return expired coordinates, even before deletion.
- Deletion: the daily refresh job calls `runCoordinateCleanup`, which unsets `latitude`, `longitude`, `coordinatesCachedAt` on expired PlaceCache records **and** `googleLatitude`, `googleLongitude`, `googleCoordinatesCachedAt`,
  `distanceMeters` on expired mapping rows. Place IDs and everything else stay. There is no TTL index.
- Mapping rows with no clock are judged by `createdAt` first: it is never later than the real fetch, so such a row can only expire earlier than strictly necessary, never later.
- `GOOGLE_PLACE_COORDINATES_RETENTION=off` (explicit) disables the read rule and the job, for an emergency only.

### HBX hotel matching and expired or missing coordinates
- A match needs a name score of at least 0.82 **and** a distance of at most 300 m. With no usable Google coordinates there is no distance, so a pair can never reach `high_confidence`.
- Nothing is ever confirmed automatically: candidate generation only creates `PENDING_REVIEW` rows; `confirmMapping` is a human action.
- When a stay's coordinates are missing or expired, a candidate is stored for review **only if the name alone is a strong match (0.82 or more)**; weaker pairs are skipped and counted (`skippedNoCoordinateEvidence`),
  so expiring coordinates cannot flood the review queue with name-only guesses. The review screen labels such a row "No Google coordinates: name-only evidence" and never "Strong candidate".
- Effect to expect: as stays' coordinates expire (they are refreshed only within the daily budget), fewer new candidates are generated and each one rests on name evidence. Already confirmed mappings and pricing are unaffected.
- Optional later improvement (not built, an owner decision because it adds Google calls): fetch fresh coordinates for the sampled stays at generation time instead of relying on stored ones.

## PlaceCache: the other Google content (open)

**Requirement.** Google lists business names and addresses as content that may not be copied and saved, and says other content may be cached only as the Service Specific Terms expressly permit. Those terms could not be read, so no
permission is assumed for `name`, `formattedAddress`, `rating`, `userRatingCount`, `types`, `googleMapsUri`, `websiteUri` (or for `slug` and `locationClassification`, which are computed from them). Google's own recommendation is to
store the Place ID and fetch fresh details when a user interacts with a place.

**Why nothing was removed.** The stays listing, the search, the public URLs and the HBX matching are all built from these fields. Removing them is an architecture change, not a cleanup.

**A compliant implementation (proposal, in phases, each shippable on its own):**
1. **First-party catalogue keyed by Place ID.** Add our own fields next to the Place ID: an owner-written display name, our own slug, our own category, our own short description and our own area text, written by us (not copied from Google).
   Listing, search and URLs read only these. This removes the need to store Google's name and address for the catalogue. (Needs an editorial pass for the thousands of existing rows: a one-off, owner-led task.)
2. **Fresh Place Details on demand.** Rating, review count, website, Maps link and any Google description are fetched from Place Details when a property page is opened (with the in-flight sharing already used for photos, nothing kept afterwards),
   and the Google Maps logo and source link are shown. On a listing page, show first-party data only (no rating) or accept a Place Details call per card; Place Details has no batch form, so 24 cards would be 24 calls per page view.
3. **Stop writing the Google fields.** Once 1 and 2 are live, `staysRefresh` stops storing the Google-content fields, the guard drops them on write, and the migration unsets them.
4. **Discovery without storing content.** The refresh job keeps using Text Search to discover Place IDs and new places; it writes the Place ID and our own fields only.

Alternatives: **B2** a written confirmation or contract exception from Google for caching these fields (then document it here and add the expiry it requires); **B3** keep as is, knowingly out of line.
Cost and latency of phase 2 depend on traffic and Google pricing, which are not estimated here.

## Photo attribution: what is shown where

| Surface | Author and profile link | Link to the photo on Google Maps | Report link | Google Maps logo |
|---|---|---|---|---|
| Stay detail gallery, main image and lightbox | yes (avatar when supplied) | yes | when supplied | yes (official asset) |
| Stay detail thumbnails | no (the enlarged view carries it) | no | no | no |
| **Stay listing card** (a card-size photo that links to the property page) | **no, by the thumbnail allowance** | **reachable on the property page** | no | yes, one per card, same container |
| Destination hero | yes | yes ("View photo on Google Maps") | when supplied | **yes: the official outlined logo** in the same container |
| Destination and popular-destination cards | yes | yes ("Google Maps" link, 12px, one line) | when supplied | text form (space is limited) |
| Region "Nearby to Explore" tiles and section | yes | yes | when supplied | yes, in the section (official asset) |

**Stay listing card.** Google allows the author line to be omitted on a thumbnail "provided that the user is able to access a larger version of the image" that has the full attribution. The card links to the property page, whose gallery shows each photo
with author, profile link, the individual photo link and the logo. For that to hold, the card may only show a photo the gallery can show with its link: `/api/places/photo/by-place` now answers 404 (the card shows its placeholder) for a
Stay card request whose photo has no `googleMapsUri`, and a test pins that the card route and the gallery agree on which photos exist. Whether a card-size listing photo counts as a "thumbnail" is **our reading, not Google's statement**;
if it is not accepted, the alternative is a visible credit line on the card, which can only be built from the same response that carries the image (a client-side fetch of that response), with a layout and speed cost. No extra Google call per card is made either way.

**Destination hero and cards.** The previous 11px text-only credit did not meet the 12sp minimum for the text form. Now: cards and tiles use the text form at 12px on one line; the hero (roomy) uses the official logo.

## Existing data: the migration (never run by anyone yet)

`npm run db:google-places-retention` (`scripts/googlePlacesRetentionMigration.ts`; rules in `lib/googlePlacesRetentionSafety.ts`, tested in `scripts/googlePlacesRetentionMigration.cli.integration.test.ts` on throwaway databases).

What it changes: Google photo references (PlaceCache, DestinationSearchCache, Destination); the stored Google business name on mapping rows; a real clock for coordinates that have none; coordinates 29 days old or older (PlaceCache, and mapping rows with their distance).
What it never changes: Place IDs, any other field, any first-party, curated or supplier value, any document's existence. Other Google content is counted and reported as "decision required", never touched.

Safety gates:
- **Dry run is the default** and only reads. The connection string is never printed: only host and database name.
- **Anything not provably local is production and is blocked, even for a dry run**, unless `--allow-remote-target=<host>/<database>` names it exactly. (A target is local only if every host is a loopback address; every `mongodb+srv` address is remote.)
- **A loopback address is not proof of a local database** (an SSH tunnel or port-forward to production is also `localhost`). After connecting, the script asks the server its own hostname (read-only `hostInfo`). If that is not this machine's hostname, or the server cannot answer, the target is treated as **remote** and every production gate applies. A legitimate database in a container or VM can be acknowledged with `GOOGLE_PLACES_MIGRATION_LOCAL_SERVER_HOSTNAME=<the exact hostname the script reports>`. This can only make the script stricter. Limitation: a tunnel to a database whose hostname equals this machine's cannot be told apart; the snapshot, `--expect-counts` and `--confirm-database` gates still apply.
- **The connection string is parsed so credentials cannot leak into the printed label:** everything before the last `@` is discarded as credentials before any host is read (so an unencoded `@` in a password cannot print part of it); a host or database name that does not look like one is refused without being echoed.
- **Apply** needs `--apply --confirm-database=<name> --snapshot-id=<id> --manifest=<new file> --expect-counts=<every collection:count>`. The counts must equal what is in the database: that proves the right database and a complete restore. The manifest and the rehearsal record are never overwritten.
- **Rehearsal on a restored snapshot (local):** also `--restored-from-snapshot=<same id>`; add `--rehearsal-out=<new file>`. After applying, the script re-reports and requires 0 planned changes (idempotency on the real data).
- **Production apply (remote)** additionally needs `--allow-remote-target`, `--production-gate=APPLY-TO-PRODUCTION:<host>/<database>:<snapshot id>` (spelled out so it cannot be copied from this page) and `--rehearsal-record=<file>`: a rehearsal of
  **this exact version of the migration code**, on a local restored snapshot, that passed, under 14 days old.
- `GOOGLE_PLACES_MIGRATION_TREAT_ALL_TARGETS_AS_REMOTE=1` makes even a local target count as remote. It can only make the script stricter.

Procedure:
1. Take a snapshot of the production database; note its id.
2. Restore it into a scratch MongoDB **on your own machine**; note the document counts of the four collections.
3. Run the rehearsal there: `npx tsx scripts/googlePlacesRetentionMigration.ts --apply --confirm-database=<scratch db> --snapshot-id=<id> --restored-from-snapshot=<id> --manifest=<new> --expect-counts=<counts> --rehearsal-out=<new>`.
4. Review the dry-run report and the result. Only then consider production, with a fresh snapshot, the production gate and the rehearsal record.

Rollback: restore from the snapshot (ideally into a scratch database first, then copy back only what you need). A restored photo name is expired and may not be cached; restored coordinates must be deleted again at 29 days; a restored business name should not be re-saved.
The manifest lists changed document ids and field **names** only, never a value.

## Open questions for the owner
1. PlaceCache business names and addresses (and ratings, types, links): choose phase 1 to 4 above, a Google exception, or knowingly accept.
2. Is a card-size Stay listing photo a "thumbnail" under Google's attribution allowance? If not, build the visible credit line.
3. `nameSimilarity` and `hasCoordinateAnomaly` on mapping rows: accept as non-recoverable derived scores, or drop them.
4. Fetch fresh coordinates for HBX candidate generation (adds Google calls) versus the name-only rule now in place.
5. Whether production holds Google enrichment values in `Destination`, and whether `ExcludedPlace.propertyName` was copied from Google.
6. The Service Specific Terms page must be read by a person: it may contain an exception that changes any of the above.
7. **Outlined Google Maps logo size.** Measured (`components/ui/GoogleMapsLogoGeometry.test.ts`, tied to each file's SHA-256): the plain logos are 98x18 and the logo fills the file; the outlined files are 105x22 with the logo 18 high inside a 2px outline per side. All are rendered at their canvas size, never scaled or modified. Google's page says 16 to 19dp but not whether the outline counts: if it does, 22 exceeds 19 and scaling to 19 would shrink the logo to about 15.5 (under 16), so **no single size satisfies both readings**. Compliance of the outlined variant is **not claimed**; the owner or Google must say which reading applies.
8. The `translate="no"` attribute is set on every "Google Maps" credit link (hero, cards, Region tiles), as Google's text guidance asks.
