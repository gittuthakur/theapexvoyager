import { formatInr, type CustomerQuotationView } from './customerView';
import { PAGE, PdfBuilder, wrapText } from './pdfWriter';

const BLUE: [number, number, number] = [0.145, 0.388, 0.922]; // apex-500 #2563eb
const fmtDate = (iso: string) => { if (!iso) return ''; const d = new Date(`${iso}T00:00:00Z`); return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }); };

/**
 * Customer PDF. Accepts ONLY the CustomerQuotationView (typed allowlist) — it must never import
 * internal quotation/pricing types, so supplier rates, margin, profit and internal notes cannot be rendered.
 */
export function renderQuotationPdf(view: CustomerQuotationView): Buffer {
  const pdf = new PdfBuilder(`Quotation ${view.reference}`, (b, ops, page, total) => {
    b.rawRect(ops, 0, PAGE.height - PAGE.headerHeight, PAGE.width, PAGE.headerHeight, BLUE);
    b.rawText(ops, view.agency.name, PAGE.margin, PAGE.height - 32, 17, true, [1, 1, 1]);
    b.rawText(ops, view.agency.tagline, PAGE.margin, PAGE.height - 48, 8.5, false, [0.86, 0.92, 1]);
    b.rawText(ops, 'QUOTATION', PAGE.width - PAGE.margin - 70, PAGE.height - 32, 11, true, [1, 1, 1]);
    b.rawLine(ops, PAGE.margin, PAGE.footerHeight, PAGE.width - PAGE.margin, PAGE.footerHeight, [0.74, 0.82, 0.98], 0.8);
    b.rawText(ops, `${view.agency.name}  |  ${view.agency.phone}  |  ${view.agency.email}`, PAGE.margin, PAGE.footerHeight - 14, 8, false, [0.4, 0.45, 0.55]);
    b.rawText(ops, `Quotation ${view.reference}  |  Page ${page} of ${total}`, PAGE.margin, PAGE.footerHeight - 26, 8, false, [0.4, 0.45, 0.55]);
  });

  pdf.paragraph(`Prepared for ${view.customer.name}`, { size: 16, bold: true, gap: 2 });
  pdf.paragraph(view.trip.route, { size: 10.5, color: BLUE, gap: 6 });
  pdf.row('Quotation reference', view.reference);
  pdf.row('Date of issue', fmtDate(view.issueDate));
  pdf.row('Valid until', fmtDate(view.validUntil));

  pdf.heading('Trip summary');
  pdf.row('Trip type', view.trip.tripTypeLabel);
  pdf.row('Travel dates', `${fmtDate(view.trip.startDate)} to ${fmtDate(view.trip.endDate)}`);
  pdf.row('Duration', `${view.trip.nights} nights / ${view.trip.days} days`);
  pdf.row('Travellers', `${view.trip.adults} adult${view.trip.adults === 1 ? '' : 's'}${view.trip.children ? `, ${view.trip.children} child${view.trip.children === 1 ? '' : 'ren'}` : ''}  |  ${view.trip.rooms} room${view.trip.rooms === 1 ? '' : 's'}`);
  if (view.trip.travelStyle) pdf.row('Travel style', view.trip.travelStyle);
  if (view.trip.specialRequirements) pdf.row('Special requirements', view.trip.specialRequirements);
  if (view.stops.length) pdf.row('Destinations', view.stops.map(s => `${s.name} (${fmtDate(s.arrivalDate)} - ${fmtDate(s.departureDate)})`).join('; '));

  if (view.itinerary.length) {
    pdf.heading('Day-wise itinerary');
    for (const day of view.itinerary) {
      // Keep a whole day together on one page when it fits (never split a short day across pages).
      const rows = (t: string, size: number, indent = 0) => wrapText(t, pdf.contentWidth - indent, size).length * size * 1.4;
      const estimate = 22 + rows(`${day.startLocation} ${day.destination} ${day.route} ${day.distance}`, 9.5) + (day.description ? rows(day.description, 10) : 0) + day.activities.reduce((n, a) => n + rows(a, 9.5, 14), 0) + [day.stay, day.meals, day.transport].filter(Boolean).length * 13.3;
      pdf.ensureSpace(Math.min(estimate, PAGE.height - PAGE.headerHeight - PAGE.footerHeight - 60));
      pdf.space(6);
      pdf.paragraph(`Day ${day.dayNumber}  |  ${fmtDate(day.date)}${day.destination ? `  |  ${day.destination}` : ''}`, { size: 10.5, bold: true, color: BLUE });
      const route = [day.startLocation && day.destination ? `${day.startLocation} to ${day.destination}` : day.route, day.route && day.startLocation ? day.route : '', day.distance].filter(Boolean).join('  |  ');
      if (route) pdf.paragraph(route, { size: 9.5, color: [0.35, 0.4, 0.5] });
      if (day.description) pdf.paragraph(day.description, { size: 10 });
      for (const a of day.activities) pdf.bullet(a, { size: 9.5 });
      const meta = [day.stay && `Stay: ${day.stay}`, day.meals && `Meals: ${day.meals}`, day.transport && `Transport: ${day.transport}`].filter(Boolean);
      for (const m of meta) pdf.paragraph(m, { size: 9.5, color: [0.35, 0.4, 0.5] });
    }
  }

  if (view.stays.length) {
    pdf.heading('Accommodation');
    for (const s of view.stays) {
      pdf.paragraph(`${s.property}${s.destination ? ` - ${s.destination}` : ''}`, { size: 10, bold: true });
      pdf.paragraph(`${s.roomCategory ? `${s.roomCategory}  |  ` : ''}${s.rooms} room${s.rooms === 1 ? '' : 's'}  |  ${s.nights} night${s.nights === 1 ? '' : 's'}  |  Meals: ${s.meals}`, { size: 9.5, color: [0.35, 0.4, 0.5] });
      pdf.paragraph(s.availabilityNote, { size: 9, color: [0.55, 0.4, 0.05], gap: 3 });
    }
  }
  if (view.transport.length) {
    pdf.heading('Transport');
    for (const t of view.transport) { pdf.bullet(`${t.count} x ${t.vehicle} for ${t.days} day${t.days === 1 ? '' : 's'}${t.route ? ` - ${t.route}` : ''}`); pdf.paragraph(t.availabilityNote, { size: 9, color: [0.55, 0.4, 0.05], gap: 3 }); }
  }
  if (view.services.length) { pdf.heading('Additional services'); view.services.forEach(s => pdf.bullet(s)); }
  if (view.inclusions.length) { pdf.heading('Inclusions'); view.inclusions.forEach(s => pdf.bullet(s)); }
  if (view.exclusions.length) { pdf.heading('Exclusions'); view.exclusions.forEach(s => pdf.bullet(s)); }

  pdf.heading('Package price');
  pdf.ensureSpace(90);
  pdf.space(4);
  for (const line of view.price.lines) pdf.amountRow(line.label, formatInr(line.amount));
  const headline = view.price.headlineAmount;
  pdf.amountRow(view.price.headlineLabel, formatInr(headline), true);
  if (view.price.headlineLabel.startsWith('Price per person')) pdf.amountRow(`Group total (${view.price.travellers} travellers)`, formatInr(view.price.groupTotal));
  else pdf.amountRow(`Per person${view.price.perPersonIsIndicative ? ' (indicative)' : ''}`, formatInr(view.price.perPerson));
  pdf.space(4);
  pdf.paragraph(view.price.taxNote, { size: 9, color: [0.35, 0.4, 0.5], gap: 2 });

  if (view.paymentTerms) { pdf.heading('Payment terms'); pdf.paragraph(view.paymentTerms); }
  if (view.cancellationPolicy) { pdf.heading('Cancellation policy'); pdf.paragraph(view.cancellationPolicy); }
  if (view.importantNotes.length) { pdf.heading('Important notes'); view.importantNotes.forEach(n => pdf.bullet(n)); }

  pdf.heading('Availability and validity');
  pdf.paragraph(view.disclaimer, { size: 9.5 });
  pdf.heading('Contact');
  pdf.paragraph(`${view.agency.name}  |  ${view.agency.phone}  |  ${view.agency.email}  |  ${view.agency.website}`, { size: 9.5 });
  return pdf.build();
}
