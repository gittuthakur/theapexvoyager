'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { buildSupplierAvailabilityRequest, supplierMailtoUrl, supplierWhatsAppUrl } from '@/lib/supplier/requestMessage';
import { api, errorText } from './supplierClient';

interface Props {
  supplier: any;
  rate: any;
  availability: any;
  onSent: () => void;
}

/**
 * Owner-controlled helper. Opening/copying only prepares a message; it never sends one.
 * The Owner must explicitly confirm that the supplier was contacted before the status changes.
 */
export function SupplierRequestComposer({ supplier, rate, availability, onSent }: Props) {
  const [messageState, setMessageState] = useState('');
  const [messagePrepared, setMessagePrepared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = buildSupplierAvailabilityRequest({ supplier, rate, availability });
  const whatsappUrl = supplierWhatsAppUrl(supplier.phone, request.message);
  const emailUrl = supplierMailtoUrl(supplier.email, request.subject, request.message);

  const copy = async () => {
    setError('');
    try {
      await navigator.clipboard.writeText(request.message);
      setMessagePrepared(true);
      setMessageState('Message copied. Send it to the supplier, then record the enquiry below.');
    } catch {
      setError('Clipboard access is unavailable. Select and copy the message manually.');
    }
  };

  const markSent = async () => {
    if (!window.confirm('Have you actually sent this enquiry to the supplier? Only confirm after sending it.')) return;
    setBusy(true);
    setError('');
    const result = await api(`/api/internal/supplier-management/${supplier.id}/availability/${availability.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ recordVersion: availability.recordVersion, to: 'inquiry_sent' })
    });
    setBusy(false);
    if (result.ok) {
      setMessageState('Enquiry recorded as sent. Availability is still awaiting the supplier response.');
      onSent();
    } else {
      setError(errorText(result));
    }
  };

  return (
    <details className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-apex-700">Prepare supplier availability enquiry</summary>
      <p className="mt-1 text-xs text-slate-600">This prepares a message only. Nothing is sent automatically, and the service is not confirmed by opening or copying it.</p>
      <label htmlFor={`supplier-request-${availability.id}`} className="mt-3 block text-sm font-medium text-slate-700">Supplier message</label>
      <textarea
        id={`supplier-request-${availability.id}`}
        readOnly
        rows={12}
        className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm"
        value={request.message}
      />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" className="min-h-11" onClick={() => void copy()}>Copy message</Button>
        {whatsappUrl ? <a className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50" href={whatsappUrl} target="_blank" rel="noopener noreferrer" onClick={() => { setMessagePrepared(true); setMessageState('WhatsApp compose opened. Review and send the message yourself.'); }}>Open WhatsApp</a> : null}
        {emailUrl ? <a className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50" href={emailUrl} onClick={() => { setMessagePrepared(true); setMessageState('Email compose opened. Review and send the message yourself.'); }}>Open email</a> : null}
        <Button size="sm" className="min-h-11" disabled={busy || !messagePrepared} onClick={() => void markSent()}>{busy ? 'Recording…' : 'I sent this enquiry'}</Button>
      </div>
      {messageState ? <p role="status" className="mt-2 text-sm text-slate-700">{messageState}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p> : null}
    </details>
  );
}
