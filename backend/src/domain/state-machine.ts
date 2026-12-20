import type { PrStatus } from './model.js';
const transitions: Record<PrStatus, readonly PrStatus[]> = { RECEIVED:['CLASSIFIED','CLOSED','STALE'], CLASSIFIED:['ANALYZING','AWAITING_REVIEW','CLOSED','STALE'], ANALYZING:['AUTO_MERGE_APPROVED','AWAITING_REVIEW','BLOCKED','CLOSED','STALE'], AUTO_MERGE_APPROVED:['MERGING','AWAITING_REVIEW','BLOCKED','STALE','CLOSED'], MERGING:['MERGED','AWAITING_REVIEW','BLOCKED','STALE','CLOSED'], MERGED:[], AWAITING_REVIEW:['MERGING','CLOSED','STALE'], BLOCKED:['ANALYZING','CLOSED','STALE'], STALE:['CLASSIFIED','CLOSED'], CLOSED:[] };
export function canTransition(from: PrStatus, to: PrStatus): boolean { return transitions[from].includes(to); }
export function transition(from: PrStatus, to: PrStatus): PrStatus { if (!canTransition(from,to)) throw new Error(`Illegal PR state transition: ${from} -> ${to}`); return to; }
export const allowedTransitions = transitions;
