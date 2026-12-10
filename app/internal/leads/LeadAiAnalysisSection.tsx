'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { MISSING_FIELD_LABEL, type MissingField, type Qualification } from '@/lib/leadAgent/types';
import type { InternalLead } from '@/services/leads/lead.service';

const TONE: Record<Qualification, string> = {
  HOT: 'bg-rose-100 text-rose-800', WARM: 'bg-amber-100 text-amber-800', COLD: 'bg-sky-100 text-sky-800', NEEDS_INFO: 'bg-slate-200 text-slate-800'
};
const LABEL: Record<Qualification, string> = { HOT: 'Hot', WARM: 'Warm', COLD: 'Cold', NEEDS_INFO: 'Needs info' };

/** "Apex AI Analysis" drawer section. Advisory only: it shows the analysis and offers an OWNER (re-)analyse action; it changes no lead status, price or booking data and sends nothing to the customer. */
export function LeadAiAnalysisSection({ analysis, busy, onAnalyse }: { analysis: InternalLead['aiAnalysis']; busy: boolean; onAnalyse: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const working = busy || pending || analysis?.status === 'PROCESSING';
  const hasResult = Boolean(analysis?.summary);
  async function run() { setPending(true); try { await onAnalyse(); } finally { setPending(false); } }
  async function copy() {
    if (!analysis?.replyDraft) return;
    try { await navigator.clipboard.writeText(analysis.replyDraft); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  }
  const state = !analysis ? 'Not analysed yet.'
    : analysis.status === 'PENDING' ? 'Analysis is queued and will run shortly.'
    : analysis.status === 'PROCESSING' ? 'Analysis is running…'
    : analysis.status === 'FAILED' ? (analysis.willRetry ? 'The last attempt failed. It will be retried automatically.' : 'Automatic attempts failed. Use Re-analyse to try again.')
    : null;
  return <section className="space-y-3 border-b border-slate-200 pb-5" data-testid="ai-analysis" aria-label="Apex AI Analysis">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Apex AI Analysis</h3>
      <Button type="button" size="sm" className="min-h-11" disabled={working} onClick={() => void run()}>{working ? 'Analysing…' : hasResult ? 'Re-analyse' : 'Analyse'}</Button>
    </div>
    {state && <p role="status" className="text-sm text-slate-600">{state}</p>}
    {hasResult && analysis && <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {analysis.qualification && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[analysis.qualification]}`} data-testid="ai-qualification">{LABEL[analysis.qualification]}</span>}
        {typeof analysis.score === 'number' && <span className="font-semibold tabular-nums" data-testid="ai-score">Score {analysis.score}/100</span>}
        {typeof analysis.confidence === 'number' && <span className="text-slate-600">Confidence {Math.round(analysis.confidence * 100)}%</span>}
      </div>
      <div><p className="text-xs uppercase tracking-wide text-slate-500">Summary</p><p className="break-words">{analysis.summary}</p></div>
      <div><p className="text-xs uppercase tracking-wide text-slate-500">Missing information</p>{analysis.missingFields?.length ? <ul className="list-disc pl-5">{analysis.missingFields.map((f: MissingField) => <li key={f}>{MISSING_FIELD_LABEL[f] ?? f}</li>)}</ul> : <p>Nothing important is missing.</p>}</div>
      <div><p className="text-xs uppercase tracking-wide text-slate-500">Recommended next action</p><p className="break-words">{analysis.nextAction}</p></div>
      <div className="space-y-2"><p className="text-xs uppercase tracking-wide text-slate-500">Suggested reply (draft - not sent)</p><p className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="ai-reply-draft">{analysis.replyDraft}</p>
        <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy draft'}</Button></div>
      <p className="text-xs text-slate-500">{analysis.analysedAt ? `Last analysed ${new Date(analysis.analysedAt).toLocaleString('en-IN')}` : ''}{analysis.usedFallbackText ? ' · Rule-based wording (AI text was unavailable or not verifiable)' : ''}. AI suggestions are advisory: verify dates, prices and availability before replying.</p>
    </div>}
  </section>;
}
