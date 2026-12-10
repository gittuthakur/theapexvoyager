import { fallbackNextAction, fallbackReply, fallbackSummary } from '@/lib/leadAgent/fallback';
import { isGrounded } from '@/lib/leadAgent/grounding';
import { parseModelAnalysis } from '@/lib/leadAgent/schema';
import { finalConfidence, finalScore, qualify, scoreDeterministic } from '@/lib/leadAgent/scoring';
import { AI_ANALYSIS_VERSION, type AiLeadInput, type AnalysisResult } from '@/lib/leadAgent/types';

/**
 * Combines the deterministic score with the (optional) validated model text. `modelText` is the raw model content or undefined.
 * Invalid / ungrounded model text is discarded wholesale (never partially trusted) and the deterministic text is used instead,
 * while the score, qualification and missing fields are ALWAYS the server's. Pure and synchronous.
 */
export function buildResult(input: AiLeadInput, modelText: string | undefined, now: Date = new Date()): AnalysisResult {
  const det = scoreDeterministic(input);
  const parsed = modelText ? parseModelAnalysis(modelText) : null;
  const grounded = parsed && [parsed.summary, parsed.nextAction, parsed.replyDraft].every(t => isGrounded(t, input)) && parsed.replyDraft.startsWith('Hi [Customer name]')
    ? parsed : null;
  const score = finalScore(det, grounded?.intent);
  const qualification = qualify(score, det);
  return {
    summary: grounded?.summary ?? fallbackSummary(input),
    qualification, score,
    confidence: finalConfidence(grounded?.confidence, det),
    missingFields: det.missingFields,
    nextAction: grounded?.nextAction ?? fallbackNextAction(qualification, det.missingFields),
    replyDraft: grounded?.replyDraft ?? fallbackReply(input, det.missingFields),
    analysedAt: now.toISOString(),
    version: AI_ANALYSIS_VERSION,
    usedFallbackText: !grounded
  };
}
