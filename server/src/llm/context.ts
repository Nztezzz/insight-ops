import type { DatabaseSync } from 'node:sqlite';
import type { Anomaly, EventMarker, LogLine, BaselineStats } from '../models/types.js';
import { queryEventRange, queryLogRange, computeSeasonalBaseline } from '../db/repository.js';
import { CORRELATION_WINDOW_MS } from '../detection/detector.js';

export interface AnomalyContext {
  anomaly: Anomaly;
  events: EventMarker[];
  logExcerpts: LogLine[];
  baseline: BaselineStats;
}

/**
 * Assembles the grounding context bundle for an anomaly: the anomaly's own
 * structured fields, nearby events, relevant error/warn log excerpts, and
 * the baseline stats it was compared against (Requirement 4.1).
 */
export function buildContext(db: DatabaseSync, anomaly: Anomaly): AnomalyContext {
  const from = anomaly.ts - CORRELATION_WINDOW_MS;
  const to = anomaly.ts + CORRELATION_WINDOW_MS;

  const events = queryEventRange(db, from, to);
  const logExcerpts = queryLogRange(db, from, to)
    .filter((l) => l.level === 'error' || l.level === 'warn')
    .slice(0, 10);
  const baseline = computeSeasonalBaseline(db, anomaly.metric, anomaly.ts);

  return { anomaly, events, logExcerpts, baseline };
}
