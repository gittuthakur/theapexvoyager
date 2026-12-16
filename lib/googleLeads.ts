import { createHash } from 'node:crypto';

export interface GoogleLeadCustomAnswer {
  columnId: string;
  columnName?: string;
  value: string;
}

export interface GoogleLeadProvenance {
  /** SHA-256 of Google's lead_id; the unhashed provider id is not retained. */
  leadIdHash: string;
  formId?: string;
  campaignId?: string;
  adGroupId?: string;
  creativeId?: string;
  assetGroupId?: string;
  gclid?: string;
  leadStage?: string;
  submittedAt?: Date;
  leadSource?: string;
  isTest: boolean;
  customAnswers: GoogleLeadCustomAnswer[];
}

export interface NormalizedGoogleLead {
  leadIdHash: string;
  payload: Record<string, unknown>;
}

const MAX_WEBHOOK_BYTES = 64_000;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

function cleanText(value: unknown, max = 500): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

function providerId(value: unknown): string | undefined {
  const text = typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? String(value)
    : cleanText(value, 32);
  return text && /^\d{1,32}$/.test(text) ? text : undefined;
}

function readDate(value: unknown): Date | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  let date: Date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    date = new Date(raw + 'T00:00:00.000Z');
  } else if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(raw)) {
    const [day, month, year] = raw.split(/[/-]/).map(Number);
    date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCDate() !== day || date.getUTCMonth() !== month - 1 || date.getUTCFullYear() !== year) return undefined;
  } else {
    return undefined;
  }
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function positiveCount(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,3}$/.test(value.trim())) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined;
}

function columnRows(value: unknown): GoogleLeadCustomAnswer[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 60).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const row = item as Record<string, unknown>;
    const columnId = cleanText(row.column_id, 120)?.toUpperCase();
    const answer = cleanText(row.string_value, 500);
    if (!columnId || !answer) return [];
    const columnName = cleanText(row.column_name, 120);
    return [{ columnId, ...(columnName ? { columnName } : {}), value: answer }];
  });
}

function first(rows: readonly GoogleLeadCustomAnswer[], ids: readonly string[], label?: RegExp): string | undefined {
  const match = rows.find((row) => ids.includes(row.columnId) || (label && label.test(row.columnName ?? '')));
  return match?.value;
}

function safeGclid(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value) ? value : undefined;
}

export function hashGoogleLeadId(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Validates only the provider fields needed by the CRM; unknown Google fields are ignored. */
export function normalizeGoogleLead(body: unknown): NormalizedGoogleLead | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const raw = body as Record<string, unknown>;
  const providerLeadId = cleanText(raw.lead_id, 256);
  if (!providerLeadId || providerLeadId.length > 256) return null;
  const rows = columnRows(raw.user_column_data);
  if (!Array.isArray(raw.user_column_data) || rows.length === 0) return null;

  const fullName = first(rows, ['FULL_NAME']);
  const firstName = first(rows, ['FIRST_NAME']);
  const lastName = first(rows, ['LAST_NAME']);
  const name = fullName ?? ([firstName, lastName].filter(Boolean).join(' ') || undefined);
  const email = first(rows, ['EMAIL', 'WORK_EMAIL']);
  const phone = first(rows, ['PHONE_NUMBER', 'WORK_PHONE']);
  const destination = first(rows, ['DESTINATION_CITY', 'DESTINATION_COUNTRY', 'PREFERRED_LOCATION'], /destination|preferred (?:travel )?location|where.*travel/i);
  const departureDate = readDate(first(rows, ['DEPARTURE_DATE'], /departure date|start date|travel date/i));
  const returnDate = readDate(first(rows, ['RETURN_DATE'], /return date|end date/i));
  const budget = first(rows, ['TRAVEL_BUDGET'], /travel budget|budget/i);
  const travellers = first(rows, ['NUMBER_OF_TRAVELERS'], /number of (?:travellers|travelers|people)|travellers|travelers/i);
  const adults = positiveCount(first(rows, ['NUMBER_OF_ADULTS'], /^adults?$/i));
  const children = positiveCount(first(rows, ['NUMBER_OF_CHILDREN'], /^children$/i));

  const campaignId = providerId(raw.campaign_id);
  const formId = providerId(raw.form_id);
  const adGroupId = providerId(raw.adgroup_id);
  const creativeId = providerId(raw.creative_id);
  const assetGroupId = providerId(raw.asset_group_id);
  const gclid = safeGclid(raw.gcl_id);
  const leadStage = cleanText(raw.lead_stage, 80);
  const leadSource = raw.lead_source === 'LEAD_FORM' || raw.lead_source === 'CONVERSATIONAL_AGENT'
    ? raw.lead_source
    : undefined;
  const submittedAtRaw = cleanText(raw.lead_submit_time, 40);
  const submittedAt = submittedAtRaw ? new Date(submittedAtRaw) : undefined;
  const validSubmittedAt = submittedAt && !Number.isNaN(submittedAt.getTime()) ? submittedAt : undefined;
  const isTest = raw.is_test === true;

  const sensitive = /^(?:FULL_NAME|FIRST_NAME|LAST_NAME|EMAIL|WORK_EMAIL|PHONE_NUMBER|WORK_PHONE|PHONE_NUMBER_VERIFIED|STREET_ADDRESS)$/;
  const customAnswers = rows.filter((row) => !sensitive.test(row.columnId)).slice(0, 40);
  const provenance: GoogleLeadProvenance = {
    leadIdHash: hashGoogleLeadId(providerLeadId),
    ...(formId ? { formId } : {}),
    ...(campaignId ? { campaignId } : {}),
    ...(adGroupId ? { adGroupId } : {}),
    ...(creativeId ? { creativeId } : {}),
    ...(assetGroupId ? { assetGroupId } : {}),
    ...(gclid ? { gclid } : {}),
    ...(leadStage ? { leadStage } : {}),
    ...(validSubmittedAt ? { submittedAt: validSubmittedAt } : {}),
    ...(leadSource ? { leadSource } : {}),
    isTest,
    customAnswers
  };

  const details = [
    'Google Ads lead form' + (isTest ? ' (TEST)' : ''),
    formId ? 'Form ID: ' + formId : undefined,
    campaignId ? 'Campaign ID: ' + campaignId : undefined,
    adGroupId ? 'Ad group ID: ' + adGroupId : undefined,
    creativeId ? 'Creative ID: ' + creativeId : undefined,
    assetGroupId ? 'Asset group ID: ' + assetGroupId : undefined,
    travellers ? 'Travellers: ' + travellers : undefined,
    ...customAnswers.map((row) => (row.columnName ?? row.columnId) + ': ' + row.value)
  ].filter(Boolean);

  return {
    leadIdHash: provenance.leadIdHash,
    payload: {
      name,
      phone,
      email,
      leadType: 'GENERAL',
      captureKind: 'GOOGLE_LEAD_AD',
      destination,
      travelStartDate: departureDate?.toISOString(),
      travelEndDate: returnDate?.toISOString(),
      adults,
      children,
      budget,
      message: details.join('\n').slice(0, 5000),
      attribution: {
        source: 'google',
        sourceDetail: isTest ? 'google-lead-form-test' : 'google-lead-form',
        utmSource: 'google',
        utmMedium: 'lead_form'
      },
      legacyRef: { model: 'GoogleLeadForm', id: provenance.leadIdHash },
      google: provenance
    }
  };
}

export function sanitizeGoogleProvenance(raw: unknown): GoogleLeadProvenance | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const leadIdHash = typeof r.leadIdHash === 'string' && /^[a-f0-9]{64}$/.test(r.leadIdHash) ? r.leadIdHash : undefined;
  if (!leadIdHash) return undefined;
  const id = (value: unknown) => providerId(value);
  const gclid = safeGclid(r.gclid);
  const submittedAt = r.submittedAt instanceof Date && !Number.isNaN(r.submittedAt.getTime())
    ? r.submittedAt
    : typeof r.submittedAt === 'string' && !Number.isNaN(Date.parse(r.submittedAt))
      ? new Date(r.submittedAt)
      : undefined;
  const customAnswers = Array.isArray(r.customAnswers) ? r.customAnswers.slice(0, 40).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const answer = item as Record<string, unknown>;
    const columnId = cleanText(answer.columnId, 120)?.toUpperCase();
    const value = cleanText(answer.value, 500);
    if (!columnId || !value || /^(?:FULL_NAME|FIRST_NAME|LAST_NAME|EMAIL|WORK_EMAIL|PHONE_NUMBER|WORK_PHONE|PHONE_NUMBER_VERIFIED|STREET_ADDRESS)$/.test(columnId)) return [];
    return [{ columnId, ...(cleanText(answer.columnName, 120) ? { columnName: cleanText(answer.columnName, 120)! } : {}), value }];
  }) : [];
  return {
    leadIdHash,
    ...(id(r.formId) ? { formId: id(r.formId) } : {}),
    ...(id(r.campaignId) ? { campaignId: id(r.campaignId) } : {}),
    ...(id(r.adGroupId) ? { adGroupId: id(r.adGroupId) } : {}),
    ...(id(r.creativeId) ? { creativeId: id(r.creativeId) } : {}),
    ...(id(r.assetGroupId) ? { assetGroupId: id(r.assetGroupId) } : {}),
    ...(gclid ? { gclid } : {}),
    ...(cleanText(r.leadStage, 80) ? { leadStage: cleanText(r.leadStage, 80)! } : {}),
    ...(submittedAt ? { submittedAt } : {}),
    ...(r.leadSource === 'LEAD_FORM' || r.leadSource === 'CONVERSATIONAL_AGENT' ? { leadSource: r.leadSource } : {}),
    isTest: r.isTest === true,
    customAnswers
  };
}

export const GOOGLE_WEBHOOK_MAX_BYTES = MAX_WEBHOOK_BYTES;
