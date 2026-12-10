import type { AnalysisStatus, MissingField, Qualification } from '@/lib/leadAgent/types';

/** Browser-safe shape of a lead's analysis. Contains NO lock tokens, attempt counters, error codes, prompts, model names or provider diagnostics. */
export interface AiAnalysisView {
  status: AnalysisStatus;
  qualification?: Qualification;
  score?: number;
  confidence?: number;
  summary?: string;
  missingFields?: MissingField[];
  nextAction?: string;
  replyDraft?: string;
  analysedAt?: string;
  version?: number;
  usedFallbackText?: boolean;
  /** FAILED only: true while automatic retries remain (the UI says "will retry"), false once manual re-analysis is needed. */
  willRetry?: boolean;
}

interface StoredAnalysis {
  status?: string; attempts?: number;
  result?: { summary?: string; qualification?: string; score?: number; confidence?: number; missingFields?: string[]; nextAction?: string; replyDraft?: string; analysedAt?: Date | string; version?: number; usedFallbackText?: boolean };
}

export const MAX_AUTO_ATTEMPTS = 3;

export function toAiAnalysisView(stored: StoredAnalysis | undefined | null): AiAnalysisView | undefined {
  if (!stored?.status) return undefined;
  const r = stored.result;
  const view: AiAnalysisView = { status: stored.status as AnalysisStatus };
  if (stored.status === 'FAILED') view.willRetry = (stored.attempts ?? 0) < MAX_AUTO_ATTEMPTS;
  if (r && (stored.status === 'COMPLETED' || r.summary)) {
    Object.assign(view, {
      qualification: r.qualification, score: r.score, confidence: r.confidence, summary: r.summary, missingFields: [...(r.missingFields ?? [])],
      nextAction: r.nextAction, replyDraft: r.replyDraft, analysedAt: r.analysedAt ? new Date(r.analysedAt).toISOString() : undefined, version: r.version, usedFallbackText: r.usedFallbackText
    });
  }
  return JSON.parse(JSON.stringify(view)) as AiAnalysisView;
}
