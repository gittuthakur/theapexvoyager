import { NextResponse, after } from 'next/server';
import { connectDB } from '@/lib/mongodb';
import { BookingRequest, type BookingRequestType } from '@/models/BookingRequest';
import { generateBookingId } from '@/lib/bookingId';
import { sendBookingConfirmationEmails, type BookingConfirmationEmailInput } from '@/lib/mailer';
import { getPackageBySlug } from '@/lib/packages';
import { getExperienceBySlug } from '@/lib/experiences';
import { getExpertBySlug } from '@/lib/experts';
import { calculateBookingPrice, isValidPrice, type BookingConfig } from '@/lib/pricing';
import { normalizeTripPlannerJourney } from '@/lib/tripPlannerRequest';
import { STAY_TYPE_OPTIONS, TRANSPORT_MODES, EXPERIENCE_OPTIONS } from '@/config/tripPlanner.config';
import { validateJourneyTravelDate } from '@/lib/dateValidation';
import { limitPublicForm, isContactPhone } from '@/lib/publicFormRequest';
import { mirrorLegacyLead } from '@/services/leads/lead.service';
import { bookingRequestToLeadPayload } from '@/lib/leadLegacyMapping';
import { MAX_JOURNEY_TRAVELLERS, validateJourneyTravellerCounts } from '@/services/booking/journeyQuote.service';

// 'stay' removed 2026-09: The Apex Voyager India has no booking/pricing agreement with
// any Stay property, and no real UI caller ever sent this type anyway (it was reachable
// but orphaned — see git history) — a `type: 'stay'` request now fails closed with the
// same generic 400 any other unrecognized type already gets.
const VALID_TYPES: BookingRequestType[] = ['journey', 'tour', 'experience', 'transport', 'expert'];

// A `type: 'journey'` request means one of two structurally different things — a
// catalog Journey Detail booking (PackageBookingModal.tsx, tied to a real Journey
// document via `details.slug`) or a Trip Planner-generated request (ChoiceCard.tsx,
// a client-composed tier with no catalog document behind it at all). Explicit and
// default-deny: an unrecognized `details.source` is rejected outright, and an absent
// one keeps the original, fully-hardened catalog behavior — only an exact
// `'trip-planner'` value opts into the separate (still server-priced) path below. This
// is deliberately the opposite of inferring the source from payload shape (e.g.
// "missing slug => trip planner"), which would let a catalog-shaped attack simply drop
// `slug` to escape the catalog path's authority checks.
const JOURNEY_SOURCES = new Set(['catalog', 'trip-planner']);

// Every real caller (PackageBookingModal, HotelBookingModal, the shared
// BookingRequestModal used by Journeys/Transport/Experts) sends a flat-ish `details`
// object of at most ~8 keys, with at most one small array (add-ons, experience ids) or
// — the trip planner's richest case — one level of {params: {...8 flat keys, 1 array},
// breakdown: [{label, amount}, ...]}. These limits are set well above every observed
// real shape, not tuned to be tight, so they can't reject a legitimate payload.
const MAX_DETAILS_DEPTH = 4;
const MAX_DETAILS_KEYS = 40;
const MAX_DETAILS_ARRAY_LENGTH = 100;
const MAX_DETAILS_STRING_LENGTH = 2000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Deliberately the same practical, no-comment/no-quoted-string pattern browsers use for
// <input type="email"> — besides being a reasonable format check, it structurally can't
// contain the parenthesised/nested address syntax that Nodemailer's addressparser DoS
// advisory (GHSA-rcmh-qjqh-p98v, reachable here since `email` flows straight into a
// `to:` field) or its address-interpretation-conflict advisory (GHSA-mm7p-fcc7-pg87)
// depend on — so this closes both regardless of the installed Nodemailer version.
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/** Rejects a `details` payload shaped for abuse (unbounded size, dangerous keys) while
 *  accepting every real caller's shape — see the shapes surveyed above. `depth` counts
 *  container levels only (the root object is depth 0, its values depth 1, and so on) —
 *  a value itself never increments depth, only descending into an object/array does. */
function isSafeDetailsShape(value: unknown, depth: number): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return typeof value !== 'string' || value.length <= MAX_DETAILS_STRING_LENGTH;
  }
  if (depth >= MAX_DETAILS_DEPTH) return false;
  if (Array.isArray(value)) {
    return value.length <= MAX_DETAILS_ARRAY_LENGTH && value.every((item) => isSafeDetailsShape(item, depth + 1));
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    if (keys.length > MAX_DETAILS_KEYS) return false;
    return keys.every(
      (key) => !FORBIDDEN_KEYS.has(key) && !key.startsWith('$') && isSafeDetailsShape((value as Record<string, unknown>)[key], depth + 1)
    );
  }
  // Functions/symbols/undefined can't arrive via JSON.parse, but reject on principle.
  return false;
}

const MAX_BODY_BYTES = 100_000;

type BodyReadResult = { ok: true; text: string } | { ok: false };

/** Reads the request body incrementally, counting real bytes as they arrive instead of
 *  trusting the `Content-Length` header (which a non-browser client can omit, lie about,
 *  or send via chunked transfer-encoding without). Aborts and cancels the stream the
 *  moment the limit is crossed, so an oversized body is never fully buffered or handed
 *  to JSON.parse. */
async function readBodyWithLimit(request: Request, maxBytes: number): Promise<BodyReadResult> {
  if (!request.body) return { ok: true, text: '' };

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false };
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(combined) };
}

// A new lead may be analysed by the AI Lead Agent in after() (<= ~20s worst case, services/leads/leadAnalysis.service.ts); after() work counts against this limit.
export const maxDuration = 60;

// Saves a booking/enquiry request under a human-readable reference ID before the
// browser is redirected to wa.me — the record of intent (and the ID shown to the
// visitor) even if they never actually send the prefilled WhatsApp message. Mirrors
// the save-then-redirect shape already used by /api/inquiries.
export async function POST(request: Request) {
  try {
    const limited = limitPublicForm(request, '/api/booking-requests');
    if (limited) return limited;
    // Content-Length is only ever an optional fast-path — a non-browser client can omit
    // it, understate it, or use chunked transfer-encoding with no length header at all,
    // so it must never be the only thing standing between an oversized body and
    // JSON.parse. Real enforcement is readBodyWithLimit's byte-counted stream read below,
    // which works identically whether or not this header is present or accurate.
    const contentLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }

    const bodyRead = await readBodyWithLimit(request, MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      return NextResponse.json({ error: 'Request body too large' }, { status: 413 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches the shape
    // request.json() used to return; every field below is still narrowed before use.
    let body: any = null;
    try {
      body = bodyRead.text ? JSON.parse(bodyRead.text) : null;
    } catch {
      body = null;
    }

    const type = body?.type;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const itemName = typeof body?.itemName === 'string' ? body.itemName.trim() : '';
    const destination = typeof body?.destination === 'string' ? body.destination.trim() : undefined;
    const dates = typeof body?.dates === 'string' ? body.dates.trim() : undefined;
    const travelers = typeof body?.travelers === 'string' ? body.travelers.trim() : undefined;

    // email/details are typed leniently above only for name/phone/itemName — those are
    // *required*, so a wrong type already fails the empty-string check below. email and
    // details are optional, so the same "coerce a wrong type to undefined" approach would
    // silently accept (and drop) a malformed value instead of rejecting it — a caller
    // passing e.g. email: 12345 or details: "oops" gets no error and no indication their
    // field was ignored. Both are validated explicitly instead: present-and-wrong-type is
    // a 400, absent-or-null is treated as "not provided".
    const rawEmail = body?.email;
    if (rawEmail !== undefined && typeof rawEmail !== 'string') {
      return NextResponse.json({ error: 'email must be a string' }, { status: 400 });
    }
    const email = typeof rawEmail === 'string' ? rawEmail.trim() : undefined;

    const rawDetails = body?.details;
    const detailsIsPlainObject = rawDetails !== null && typeof rawDetails === 'object' && !Array.isArray(rawDetails);
    if (rawDetails !== undefined && rawDetails !== null && !detailsIsPlainObject) {
      return NextResponse.json({ error: 'details must be an object' }, { status: 400 });
    }
    const details = detailsIsPlainObject ? rawDetails : undefined;

    if (!VALID_TYPES.includes(type)) {
      return NextResponse.json({ error: `type must be one of: ${VALID_TYPES.join(', ')}` }, { status: 400 });
    }
    if (!name || name.length > 200 || !isContactPhone(phone) || phone.length > 30) {
      return NextResponse.json({ error: 'Name and phone are required' }, { status: 400 });
    }
    if (!itemName) {
      return NextResponse.json({ error: 'itemName is required' }, { status: 400 });
    }
    // Optional — an absent/undefined email is valid; a present-but-malformed one isn't.
    if (email && (email.length > 200 || !EMAIL_PATTERN.test(email))) {
      return NextResponse.json({ error: 'email must be a valid email address' }, { status: 400 });
    }
    if (details !== undefined && !isSafeDetailsShape(details, 0)) {
      return NextResponse.json({ error: 'details payload is too large or deeply nested' }, { status: 400 });
    }

    // A journey booking's price/name/option labels are entirely client-computed (see
    // PackageBookingModal.tsx's calculateBookingPrice() call) — none of that is
    // trustworthy on its own, since a client can send any total, any itemName, any
    // slug. Re-derive every one of those from the Journey's own MongoDB document and
    // the SAME calculateBookingPrice() formula the client used, so what's actually
    // persisted always reflects the authoritative catalogue rather than whatever the
    // request claimed. Scoped to `type === 'journey'` only — `experience` and `expert`
    // below have their own equivalent hardening; only `stay`/`tour`/`transport` still
    // keep their original, unchanged (client-trusting) behavior.
    let resolvedItemName = itemName;
    let resolvedDestination = destination;
    let journeyDetails: Record<string, unknown> | undefined = details;
    let emailExtras: Partial<BookingConfirmationEmailInput> = {};

    if (type === 'journey') {
      const rawSource = typeof details?.source === 'string' ? details.source : undefined;
      if (rawSource !== undefined && !JOURNEY_SOURCES.has(rawSource)) {
        return NextResponse.json({ error: `details.source must be one of: ${[...JOURNEY_SOURCES].join(', ')}` }, { status: 400 });
      }
      const journeySource = rawSource === 'trip-planner' ? 'trip-planner' : 'catalog';

      if (journeySource === 'trip-planner') {
        // Trip Planner requests (ChoiceCard.tsx) aren't tied to any catalog Journey
        // document — there's no slug, no stay/transport/pace *options list* to validate
        // an id against. What they DO have is `details.params`, the same flat primitive
        // shape lib/tripPlannerPricing.ts's priceJourney() already prices client-side —
        // so the server re-runs that exact pure function against server-normalized
        // inputs, the same authority principle as the catalog branch below, just against
        // a different (non-DB) source of truth.
        const rawParams = details?.params;
        if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
          return NextResponse.json({ error: 'details.params is required for trip-planner journey requests' }, { status: 400 });
        }

        // See lib/tripPlannerRequest.ts for the full normalization contract — every
        // stay/transport/experience id is allow-listed, every count is clamped, price is
        // always re-derived via priceJourney(), and pickup/drop/notes are bounded,
        // informational-only strings that never affect price.
        const { params: normalizedParams, tier, notes, priced } = normalizeTripPlannerJourney(
          rawParams as Record<string, unknown>,
          details?.tier,
          details?.notes
        );

        // No resolvedItemName/resolvedDestination re-derivation here — unlike catalog,
        // there is no authoritative document to derive them from. itemName/destination
        // stay exactly what the client sent (already required, non-empty strings by the
        // checks above); only the price-bearing fields below are server-recalculated.
        journeyDetails = {
          ...details,
          source: 'trip-planner',
          tier,
          params: normalizedParams,
          breakdown: priced.breakdown,
          total: priced.total,
          perPerson: priced.perPerson,
          notes
        };

        emailExtras = {
          stayLabel: STAY_TYPE_OPTIONS.find((option) => option.id === normalizedParams.stayTypeId)?.label,
          transportLabel: TRANSPORT_MODES.find((option) => option.id === normalizedParams.transportModeId)?.label,
          addOns: normalizedParams.experienceIds.map((id) => EXPERIENCE_OPTIONS.find((option) => option.id === id)?.label ?? id),
          total: priced.total,
          pickupLocation: normalizedParams.pickup,
          dropLocation: normalizedParams.drop,
          notes
        };
      } else {
        const slug = typeof details?.slug === 'string' ? details.slug : undefined;
        if (!slug) {
          return NextResponse.json({ error: 'details.slug is required for journey bookings' }, { status: 400 });
        }

        const pkg = await getPackageBySlug(slug);
        if (!pkg) {
          return NextResponse.json({ error: 'Journey not found' }, { status: 404 });
        }

        // Validated before anything is persisted — a missing/malformed/impossible/past date
        // must reject with no BookingRequest.create(), no reference, and no email, same as
        // every other pre-persistence validation failure above. Same two-message contract
        // as before this was extracted to lib/dateValidation.ts (Phase 9B) — only the
        // format/calendar check and the past-date check moved, not their wording.
        const travelDateRaw = typeof details?.travelDate === 'string' ? details.travelDate.trim() : '';
        const dateResult = validateJourneyTravelDate(travelDateRaw);
        if (!dateResult.valid) {
          const message = dateResult.reason === 'PAST_DATE' ? 'travelDate cannot be in the past' : 'travelDate must be a valid date (YYYY-MM-DD)';
          return NextResponse.json({ error: message }, { status: 400 });
        }

        // Phase 9B hardening: previously an out-of-range/malformed adults or children
        // value was silently coerced to a safe default (Number(...) + a floor/min check)
        // and the booking still succeeded — never rejected. That is an intentional,
        // explicitly-requested change here: a genuine request (a real integer within
        // range, exactly what PackageBookingModal.tsx always sends) behaves identically;
        // anything else — a float, a negative number, a boolean, a numeric string, or a
        // combined total over the cap — now rejects with 400 instead of being silently
        // reinterpreted. See services/booking/journeyQuote.service.ts's
        // validateJourneyTravellerCounts, the single shared source of this rule (also
        // used by the new quote service) so the limit is never a second, drifting copy.
        const travellerResult = validateJourneyTravellerCounts(details?.adults, details?.children);
        if (!travellerResult.valid) {
          return NextResponse.json(
            {
              error: `adults must be a whole number from 1 to ${MAX_JOURNEY_TRAVELLERS}, children from 0 to ${MAX_JOURNEY_TRAVELLERS - 1}, and adults + children must not exceed ${MAX_JOURNEY_TRAVELLERS}`
            },
            { status: 400 }
          );
        }

        const requestedStayId = typeof details?.stayOptionId === 'string' ? details.stayOptionId : undefined;
        const requestedTransportId = typeof details?.transportOptionId === 'string' ? details.transportOptionId : undefined;
        const requestedPaceId = typeof details?.paceId === 'string' ? details.paceId : undefined;
        const requestedAddOnIds = Array.isArray(details?.addOnIds)
          ? details.addOnIds.filter((id: unknown): id is string => typeof id === 'string')
          : [];

        const config: BookingConfig = {
          adults: travellerResult.adults,
          children: travellerResult.children,
          travelDate: travelDateRaw,
          // Only a stay/transport/pace/add-on id that actually belongs to THIS journey is
          // honored — anything else (missing, or copied from a different journey) falls
          // back to the same "first option" default calculateBookingPrice() itself already
          // uses when a config field doesn't match, never a client-invented option.
          stayOptionId: pkg.stayOptions?.some((option) => option.id === requestedStayId)
            ? (requestedStayId as string)
            : (pkg.stayOptions?.[0]?.id ?? ''),
          transportOptionId: pkg.transportOptions?.some((option) => option.id === requestedTransportId)
            ? requestedTransportId
            : undefined,
          paceId: pkg.pace?.some((option) => option.id === requestedPaceId) ? requestedPaceId : undefined,
          addOnIds: requestedAddOnIds.filter((id: string) => pkg.addOns?.some((option) => option.id === id))
        };

        const breakdown = calculateBookingPrice(pkg, config);

        resolvedItemName = pkg.name;
        resolvedDestination = pkg.destination;
        journeyDetails = {
          ...details,
          source: 'catalog',
          slug: pkg.slug,
          adults: config.adults,
          children: config.children,
          stayOptionId: config.stayOptionId,
          transportOptionId: config.transportOptionId,
          paceId: config.paceId,
          addOnIds: config.addOnIds,
          stayLabel: pkg.stayOptions?.find((option) => option.id === config.stayOptionId)?.label,
          transportLabel: pkg.transportOptions?.find((option) => option.id === config.transportOptionId)?.label,
          paceLabel: pkg.pace?.find((option) => option.id === config.paceId)?.label,
          addOns: pkg.addOns?.filter((option) => config.addOnIds.includes(option.id)).map((option) => option.label),
          total: breakdown.total
        };

        // Same authority principle as the persisted record above — the email reflects the
        // server-recalculated breakdown, never the client-computed values the request
        // arrived with. pickupLocation/specialRequest have no authoritative re-derivation
        // (free text, not price/identity data); journeyDetails passes both through from
        // `details` unchanged (see the spread above), so reading them straight off `details`
        // gives the identical value that ends up persisted.
        emailExtras = {
          stayLabel: breakdown.stayLabel,
          transportLabel: breakdown.transportLabel,
          paceLabel: breakdown.paceLabel,
          addOns: breakdown.addOnLines.map((line) => line.label),
          total: breakdown.total,
          pickupLocation: typeof details?.pickupLocation === 'string' ? details.pickupLocation : undefined,
          specialRequest: typeof details?.specialRequest === 'string' ? details.specialRequest : undefined
        };
      }
    } else if (type === 'experience') {
      // Same authority principle as the journey/catalog branch above — a client can
      // send any slug/title/location/price, so none of that is trustworthy on its own.
      // Re-derive identity from the Experience's own MongoDB document; a missing or
      // unresolvable slug rejects outright rather than persisting a client-fabricated
      // "experience" booking. There is no established per-request "total" semantics for
      // an Experience (no traveller count is collected/validated here, unlike journey's
      // adults/children), so this deliberately does not invent one — only the
      // authoritative per-person `price` already shown on the detail page is carried
      // through, and only when it's genuinely valid.
      const slug = typeof details?.slug === 'string' ? details.slug.trim() : '';
      if (!slug) {
        return NextResponse.json({ error: 'Experience slug is required' }, { status: 400 });
      }

      const experience = await getExperienceBySlug(slug);
      if (!experience) {
        return NextResponse.json({ error: 'Experience not found' }, { status: 404 });
      }

      resolvedItemName = experience.title;
      resolvedDestination = experience.location;
      // Built entirely from server-resolved fields rather than spreading the client's
      // `details` — Experience has no established customer-choice sub-fields (unlike
      // journey's stayOptionId/transportOptionId/addOnIds) worth preserving, so this is
      // the smallest surface that guarantees no client-supplied key of any name can
      // survive into the persisted record as if it were authoritative.
      journeyDetails = {
        source: 'experience',
        slug: experience.slug,
        title: experience.title,
        location: experience.location,
        price: isValidPrice(experience.price) ? experience.price : undefined
      };
    } else if (type === 'expert') {
      // Same authority principle as the experience branch above — a client can send any
      // itemName/destination/expertise claiming to be "an expert," and previously nothing
      // here checked whether that expert existed, was active, or was even meant to be
      // publicly visible at all (Travel Experts Phase 1 finding F1). `details.slug` is now
      // required and resolved against getExpertBySlug(), which itself enforces
      // `active && publiclyListed` (see lib/experts.ts) — so a hidden/placeholder/removed
      // Expert's old slug 404s here exactly like an unknown one, never silently
      // resurrecting a non-public profile through the booking flow.
      const slug = typeof details?.slug === 'string' ? details.slug.trim() : '';
      if (!slug) {
        return NextResponse.json({ error: 'Expert slug is required' }, { status: 400 });
      }

      const expert = await getExpertBySlug(slug);
      if (!expert) {
        return NextResponse.json({ error: 'Expert not found' }, { status: 404 });
      }

      resolvedItemName = expert.name;
      resolvedDestination = destination;
      // Expert identity (name/role/travelStyles/expertise) is always server-derived from
      // the resolved document, never taken from the client's `details` — the same
      // "smallest surface that guarantees no client-supplied key can survive as if it
      // were authoritative" principle as the experience branch above. `destination` stays
      // client-supplied: unlike Experience (one fixed `location`), an Expert can cover
      // several destinations, and the customer picked which one they actually asked
      // about — that's genuine customer input, not a claim about the expert's identity.
      // The handful of trip-planner preference fields below are similarly genuine
      // customer input (what THEY want), not anything about the expert, so they're
      // allowlisted through by name/type rather than spreading `details` wholesale.
      const allowedCustomerField = (key: string): string | undefined => {
        const value = (details as Record<string, unknown> | undefined)?.[key];
        return typeof value === 'string' ? value.slice(0, MAX_DETAILS_STRING_LENGTH) : undefined;
      };
      journeyDetails = {
        source: 'expert',
        slug: expert.slug,
        name: expert.name,
        role: expert.role,
        travelStyles: expert.travelStyles,
        expertise: expert.expertise,
        travellerType: allowedCustomerField('travellerType'),
        tripType: allowedCustomerField('tripType'),
        budget: allowedCustomerField('budget'),
        needHelpWith: allowedCustomerField('needHelpWith'),
        requirements: allowedCustomerField('requirements')
      };
    }

    await connectDB();
    const referenceId = await generateBookingId();

    // See models/BookingRequest.ts for the `details.transportStatus` convention this
    // seeds — a future internal tool can advance it through a richer lifecycle without
    // this shared model's own `status` needing to fork per domain.
    const enrichedDetails = type === 'transport' ? { ...journeyDetails, transportStatus: 'REQUESTED' } : journeyDetails;

    const bookingRequest = await BookingRequest.create({
      referenceId,
      type,
      name: name.slice(0, 200),
      phone: phone.slice(0, 30),
      email: email?.slice(0, 200),
      itemName: resolvedItemName.slice(0, 200),
      destination: resolvedDestination?.slice(0, 200),
      dates: dates?.slice(0, 100),
      travelers: travelers?.slice(0, 100),
      details: enrichedDetails
    });

    // Canonical CRM copy — best-effort, never changes this response (see mirrorLegacyLead).
    await mirrorLegacyLead(bookingRequestToLeadPayload(
      {
        referenceId: bookingRequest.referenceId, type, name: bookingRequest.name, phone: bookingRequest.phone, email: bookingRequest.email,
        itemName: bookingRequest.itemName, destination: bookingRequest.destination, travelers: bookingRequest.travelers, details: enrichedDetails
      },
      body?.attribution
    ));

    // Scheduled for after the response is sent — the visitor gets their reference ID (and
    // is about to be redirected to WhatsApp) immediately, without waiting on SMTP, which
    // can take seconds when slow or misconfigured. sendBookingConfirmationEmails never
    // throws (see lib/mailer.ts), so there's nothing here to catch.
    after(() =>
      sendBookingConfirmationEmails({
        referenceId: bookingRequest.referenceId,
        type,
        name: bookingRequest.name,
        email: bookingRequest.email,
        phone: bookingRequest.phone,
        itemName: bookingRequest.itemName,
        destination: bookingRequest.destination,
        dates: bookingRequest.dates,
        travelers: bookingRequest.travelers,
        ...emailExtras
      })
    );

    return NextResponse.json({ referenceId: bookingRequest.referenceId }, { status: 201 });
  } catch (error) {
    console.error('Failed to save booking request');
    return NextResponse.json({ error: 'Failed to save booking request' }, { status: 500 });
  }
}
