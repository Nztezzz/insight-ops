import type { DatabaseSync } from 'node:sqlite';
import type { Anomaly, MetricName, MetricPoint, Severity } from '../models/types.js';
import { METRIC_NAMES } from '../models/types.js';
import { evaluatePoint } from '../detection/detector.js';
import { insertAnomaly, updateAnomalyExplanation, getAlertConfig, queryMetricRange } from '../db/repository.js';
import { buildContext } from '../llm/context.js';
import { explain } from '../llm/explain.js';
import type { Broadcaster } from '../ws/broadcaster.js';

type PersistedAnomaly = Anomaly & { id: number };

const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2 };

/**
 * Runs anomaly detection on a freshly-ingested metric point, persists any
 * detected anomalies, broadcasts them immediately (so the UI shows raw data
 * right away per Requirement 4.4), then asynchronously fetches an LLM/
 * template explanation and broadcasts the update once ready. Also fires the
 * best-effort webhook alert for high-severity anomalies (Requirement 6).
 */
export function processIngestedPoint(db: DatabaseSync, point: MetricPoint, broadcaster?: Broadcaster): void {
  const results = evaluatePoint(db, point);

  for (const { anomaly } of results) {
    const id = insertAnomaly(db, anomaly);
    const persisted: PersistedAnomaly = { ...anomaly, id };

    broadcaster?.broadcast({ type: 'anomaly', payload: persisted });
    maybeFireAlert(db, persisted);

    // Explanation runs async so it never blocks ingestion latency.
    void explainAndBroadcast(db, persisted, broadcaster);
  }
}

async function explainAndBroadcast(
  db: DatabaseSync,
  anomaly: PersistedAnomaly,
  broadcaster?: Broadcaster
): Promise<void> {
  try {
    const context = buildContext(db, anomaly);
    const result = await explain(context);
    updateAnomalyExplanation(db, anomaly.id, result.explanation, result.suggestedCause, result.source);
    broadcaster?.broadcast({
      type: 'anomaly_updated',
      payload: { ...anomaly, explanation: result.explanation, suggestedCause: result.suggestedCause, explanationSource: result.source },
    });
  } catch (err) {
    // Explanation is best-effort; the raw anomaly record already persisted
    // and was broadcast, satisfying graceful degradation (Requirement 4.4).
    console.warn('[pipeline] failed to explain anomaly', anomaly.id, err);
  }
}

/**
 * Runs anomaly detection over metric points already persisted in storage
 * for the given time range, without re-inserting them (they're already
 * there). Used right after seeding demo history so the pre-baked anomaly
 * scenarios are detected and explained immediately on startup, instead of
 * only becoming visible once matching live-stream points happen to arrive.
 */
export function backfillDetection(
  db: DatabaseSync,
  from: number,
  to: number,
  broadcaster?: Broadcaster,
  metrics: MetricName[] = [...METRIC_NAMES]
): void {
  for (const metric of metrics) {
    const points = queryMetricRange(db, metric, from, to);
    for (const point of points) {
      const results = evaluatePoint(db, point);
      for (const { anomaly } of results) {
        const id = insertAnomaly(db, anomaly);
        const persisted: PersistedAnomaly = { ...anomaly, id };
        broadcaster?.broadcast({ type: 'anomaly', payload: persisted });
        maybeFireAlert(db, persisted);
        void explainAndBroadcast(db, persisted, broadcaster);
      }
    }
  }
}

function maybeFireAlert(db: DatabaseSync, anomaly: { severity: Severity; metric: string; ts: number }): void {
  const config = getAlertConfig(db);
  if (SEVERITY_RANK[anomaly.severity] < SEVERITY_RANK[config.severityThreshold]) return;
  if (!config.webhookUrl) return;

  fetch(config.webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: `[${anomaly.severity.toUpperCase()}] Anomaly detected on ${anomaly.metric} at ${new Date(anomaly.ts).toISOString()}`,
    }),
  }).catch((err) => {
    console.warn('[pipeline] webhook alert failed:', (err as Error).message);
  });
}
