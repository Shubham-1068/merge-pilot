import type { Category, Decision, GateResult } from './model.js';
export function decide(category: Category | undefined, rules: GateResult, safety: GateResult, protectedHit: boolean, confidence = 1, minConfidence = 0.8): Decision {
  if (category !== 'NON_FUNCTIONAL') return { outcome:'AWAITING_REVIEW', reasons:[category === 'FUNCTIONAL' ? 'Functional changes require maintainer review.' : 'Uncertain classification is treated as functional.'] };
  const a = rules.verdict === 'APPROVE' && !rules.error;
  const b = safety.verdict === 'APPROVE' && !safety.error && confidence >= minConfidence;
  const reasons = [...rules.reasons, ...safety.reasons];
  if (rules.error || safety.error) return { outcome:'SPLIT_REVIEW', reasons:[...reasons,'A gate errored; automatic merge is disabled.'] };
  if (protectedHit) return { outcome:a || b ? 'SPLIT_REVIEW':'BLOCKED', reasons:[...reasons,'Protected path changed.'] };
  if (a && b) return { outcome:'AUTO_MERGE', reasons };
  if (!a && !b) return { outcome:'BLOCKED', reasons };
  return { outcome:'SPLIT_REVIEW', reasons };
}

