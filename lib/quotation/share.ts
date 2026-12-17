import nodemailer from 'nodemailer';
import { formatInr, type CustomerQuotationView } from './customerView';

/** Customer-facing sharing helpers. Input is ONLY the safe CustomerQuotationView. Nothing here sends on import. */

const fmt = (iso: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function buildWhatsAppMessage(view: CustomerQuotationView): string {
  const p = view.price;
  const supplierServices = [...view.stays, ...view.transport];
  const confirmedServices = supplierServices.filter(s => s.availabilityNote.startsWith('Availability confirmed by supplier')).length;
  const availabilitySummary = supplierServices.length
    ? `Supplier availability: ${confirmedServices} of ${supplierServices.length} hotel/transport service(s) were confirmed at quotation time; ${supplierServices.length - confirmedServices} remain to be confirmed.`
    : '';
  return [
    `Hello ${view.customer.name},`,
    '',
    `Thank you for your interest in travelling with ${view.agency.name}. Here is your quotation ${view.reference}.`,
    '',
    `Trip: ${view.trip.route}`,
    `Dates: ${fmt(view.trip.startDate)} to ${fmt(view.trip.endDate)} (${view.trip.nights}N/${view.trip.days}D)`,
    `Travellers: ${view.trip.adults} adult(s)${view.trip.children ? `, ${view.trip.children} child(ren)` : ''}`,
    ...(availabilitySummary ? [availabilitySummary] : []),
    `${p.headlineLabel}: ${formatInr(p.headlineAmount, '₹')}`,
    `${p.taxNote}`,
    `Valid until: ${fmt(view.validUntil)}`,
    '',
    'The detailed itinerary is in the attached PDF. This is not a booking confirmation; availability and prices are subject to confirmation.',
    '',
    `${view.agency.name} | ${view.agency.phone}`
  ].join('\n');
}

/** Opens WhatsApp with the text prefilled. Deliberately carries no recipient phone number. */
export const whatsAppShareUrl = (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`;

export function buildQuotationEmail(view: CustomerQuotationView): { subject: string; html: string; text: string } {
  const text = buildWhatsAppMessage(view).replace(/^Hello/, 'Dear').replace('Thank you for your interest in travelling with', 'Thank you for choosing');
  const html = `<div style="font-family:Arial,sans-serif;color:#1e293b"><h2 style="color:#2563eb">${escapeHtml(view.agency.name)}</h2>${text.split('\n').map(l => (l ? `<p style="margin:6px 0">${escapeHtml(l)}</p>` : '<br/>')).join('')}</div>`;
  return { subject: `Your travel quotation ${view.reference} — ${view.agency.name}`, html, text };
}

/** Real SMTP send. Callers must opt in explicitly; tests inject a fake transport instead. */
export function createSmtpTransport(env: NodeJS.ProcessEnv = process.env) {
  if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS) return null;
  const port = Number(env.SMTP_PORT ?? 587);
  return { from: env.SMTP_USER, mailer: nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000 }) };
}

export interface MailSender { sendMail(options: { from: string; to: string; subject: string; html: string; text: string; attachments: Array<{ filename: string; content: Buffer; contentType: string }> }): Promise<unknown> }

export async function sendQuotationEmail(transport: { from: string; mailer: MailSender }, to: string, view: CustomerQuotationView, pdf: Buffer): Promise<void> {
  const mail = buildQuotationEmail(view);
  const filename = `${view.reference.replace(/[^A-Za-z0-9-]+/g, '_')}.pdf`;
  await transport.mailer.sendMail({ from: `${view.agency.name} <${transport.from}>`, to, subject: mail.subject, html: mail.html, text: mail.text, attachments: [{ filename, content: pdf, contentType: 'application/pdf' }] });
}
