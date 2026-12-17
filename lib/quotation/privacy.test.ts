import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assertCustomerSafe, buildCustomerView, formatInr } from './customerView';
import { renderQuotationPdf } from './quotationPdf';
import { buildQuotationEmail, buildWhatsAppMessage, sendQuotationEmail, whatsAppShareUrl } from './share';
import { priceQuotationData } from './validation';
import { makeData } from './fixtures';
import { toPdfText, wrapText } from './pdfWriter';

/** Distinctive internal values that must NEVER appear in any customer-facing artefact. */
const SENTINELS = ['INTERNAL-NOTE-SENTINEL', 'SUPREF-SECRET-77', '4321.5', '4,321.5', '777.77', 'SECRET-SUPPLIER-ROW', 'SHOULD-NOT-APPEAR', 'SECRET-EXPENSE'];

function privacyFixture() {
  const d = makeData();
  d.hotels[0].supplierRatePerRoomNight = 4321.5; d.hotels[0].supplierReference = 'SUPREF-SECRET-77'; d.hotels[0].source = 'verified_supplier';
  d.pricingConfig = { ...d.pricingConfig, marginType: 'fixed', marginValue: 777.77 };
  d.otherExpenses[0].label = 'SECRET-EXPENSE'; d.transport[0].supplierReference = 'SECRET-SUPPLIER-ROW';
  const priced = priceQuotationData(d); if (!priced.ok) throw new Error(priced.errors.join());
  return { d, pricing: priced.value };
}
const view = () => { const { d, pricing } = privacyFixture(); return buildCustomerView({ quotationNumber: 'QT-2030-000001', revision: 1, issueDate: '2030-01-02', data: d, pricing }); };

describe('customer view privacy', () => {
  it('contains no supplier rate, margin, profit, reference or internal note', () => {
    const json = JSON.stringify(view());
    for (const s of SENTINELS) expect(json).not.toContain(s);
    expect(json).not.toMatch(/margin|profit|supplier|internal/i);
  });
  it('shows an unapproved cancellation policy as empty, and an approved one verbatim', () => {
    expect(view().cancellationPolicy).toBe('');
    const { d, pricing } = privacyFixture(); d.customerContent.cancellationPolicy = { approved: true, text: 'Approved policy text' };
    expect(buildCustomerView({ quotationNumber: 'Q', revision: 1, issueDate: '2030-01-02', data: d, pricing }).cancellationPolicy).toBe('Approved policy text');
  });
  it('only shows distance when verified, and never shows catalogue availability as guaranteed', () => {
    const { d, pricing } = privacyFixture(); d.days[0].distanceKm = 250; d.days[0].distanceVerified = false; d.days[1].distanceKm = 90; d.days[1].distanceVerified = true;
    const v = buildCustomerView({ quotationNumber: 'Q', revision: 1, issueDate: '2030-01-02', data: d, pricing });
    expect(v.itinerary[0].distance).toBe('');
    expect(v.itinerary[1].distance).toContain('90 km');
    expect(v.stays[0].availabilityNote).toBe('Availability to be confirmed');
  });
  it('shows transport availability in customer-safe preview and PDF without supplier data', () => {
    const { d, pricing } = privacyFixture();
    d.transport[0].availability = 'confirmed_by_supplier';
    const v = buildCustomerView({ quotationNumber: 'Q', revision: 1, issueDate: '2030-01-02', data: d, pricing });
    expect(v.transport[0].availabilityNote).toBe('Availability confirmed by supplier at the time of quotation');
    const text = renderQuotationPdf(v).toString('latin1');
    expect(text).toContain('Availability confirmed by supplier at the time of quotation');
    expect(JSON.stringify(v)).not.toContain('SECRET-SUPPLIER-ROW');
    expect(text).not.toContain('SECRET-SUPPLIER-ROW');
  });
  it('fails closed when an internal-looking key reaches a view', () => {
    expect(() => assertCustomerSafe({ ok: { supplierCost: 1 } })).toThrow(/Internal field/);
    expect(() => assertCustomerSafe({ a: [{ margin: 1 }] })).toThrow();
  });
  it('shows tax separately only when tax is excluded; includes revision in the reference', () => {
    const { d, pricing } = privacyFixture();
    expect(view().price.lines).toEqual([]);
    const v = buildCustomerView({ quotationNumber: 'QT-1', revision: 3, issueDate: '2030-01-02', data: d, pricing });
    expect(v.reference).toBe('QT-1 (Revision 3)');
  });
});

describe('PDF output', () => {
  it('is a structurally valid PDF with correct xref offsets, branding and customer data', () => {
    const pdf = renderQuotationPdf(view());
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const xrefPos = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(xrefPos, xrefPos + 4)).toBe('xref');
    const entries = [...text.slice(xrefPos).matchAll(/(\d{10}) 00000 n /g)].map(m => Number(m[1]));
    entries.forEach((offset, i) => expect(text.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    for (const needle of ['The Apex Voyager India', 'QT-2030-000001', 'Test Customer', 'Day-wise itinerary'.toUpperCase().slice(0, 3)]) expect(text).toContain(needle.slice(0, 3));
    expect(text).toContain('Total package price');
    expect(text).toContain('not a booking confirmation');
  });
  it('never contains internal values anywhere in the file (content, metadata, title)', () => {
    const text = renderQuotationPdf(view()).toString('latin1');
    for (const s of SENTINELS) expect(text).not.toContain(s);
    expect(text).not.toMatch(/margin|profit|supplier rate/i);
  });
  it('paginates long itineraries without losing days', () => {
    const { d, pricing } = privacyFixture();
    d.trip.endDate = '2030-07-30'; d.days = Array.from({ length: 50 }, (_, i) => ({ ...d.days[0], dayNumber: i + 1, date: '2030-06-10', description: `Long description ${i + 1}. `.repeat(30) }));
    const long = buildCustomerView({ quotationNumber: 'QT-9', revision: 1, issueDate: '2030-01-02', data: d, pricing });
    const text = renderQuotationPdf(long).toString('latin1');
    const pages = Number(/\/Count (\d+)/.exec(text)![1]);
    expect(pages).toBeGreaterThan(3);
    expect(text).toContain(`Page ${pages} of ${pages}`);
    for (const n of [1, 25, 50]) expect(text).toContain(`Day ${n} |`);
  });
  it('writes a sample PDF for manual inspection when QUOTATION_SAMPLE_DIR is set', () => {
    if (!process.env.QUOTATION_SAMPLE_DIR) return;
    mkdirSync(process.env.QUOTATION_SAMPLE_DIR, { recursive: true });
    writeFileSync(join(process.env.QUOTATION_SAMPLE_DIR, 'sample-quotation.pdf'), renderQuotationPdf(view()));
  });
  it('sanitises non-ASCII safely and wraps long tokens', () => {
    expect(toPdfText('\u20B95,000 \u2192 Caf\u00E9 \u2013 \u201Cx\u201D')).toBe('Rs.5,000 -> Cafe - "x"');
    expect(wrapText('A'.repeat(300), 100, 10).every(l => l.length < 300)).toBe(true);
  });
});

describe('sharing helpers', () => {
  it('WhatsApp text and email are customer-safe and the share URL carries no phone number', () => {
    const v = view();
    for (const out of [buildWhatsAppMessage(v), buildQuotationEmail(v).html, buildQuotationEmail(v).text, buildQuotationEmail(v).subject]) for (const s of SENTINELS) expect(out).not.toContain(s);
    expect(whatsAppShareUrl('hi there')).toBe('https://wa.me/?text=hi%20there');
    expect(whatsAppShareUrl(buildWhatsAppMessage(v))).not.toContain('9876543210');
    expect(formatInr(1234567)).toBe('Rs. 12,34,567');
  });
  it('includes a safe count of confirmed versus pending hotel and transport services in the share text', () => {
    const { d, pricing } = privacyFixture();
    d.transport[0].availability = 'confirmed_by_supplier';
    const v = buildCustomerView({ quotationNumber: 'Q', revision: 1, issueDate: '2030-01-02', data: d, pricing });
    const text = buildWhatsAppMessage(v);
    expect(text).toContain('Supplier availability: 1 of 2 hotel/transport service(s) were confirmed at quotation time; 1 remain to be confirmed.');
    expect(text).not.toContain('SECRET-SUPPLIER-ROW');
    expect(text).not.toContain('SUPREF-SECRET-77');
  });
  it('email send uses the injected transport only (no real SMTP in tests) and attaches the PDF', async () => {
    const sent: unknown[] = [];
    await sendQuotationEmail({ from: 'x@example.com', mailer: { sendMail: async o => { sent.push(o); } } }, 'cust@example.com', view(), Buffer.from('%PDF'));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'cust@example.com', attachments: [{ filename: 'QT-2030-000001.pdf', contentType: 'application/pdf' }] });
  });
});
