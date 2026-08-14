import type { DatabaseSync } from 'node:sqlite';
import type {
  MetricPoint,
  LogLine,
  EventMarker,
  Anomaly,
  BaselineStats,
  MetricName,
  AlertConfig,
  Severity,
} from '../models/types.js';

/** Number of days of history to look back when computing a seasonal baseline. */
const BASELINE_LOOKBACK_DAYS = 14;

// ---------- Metrics ----------

export function insertMetric(db: DatabaseSync, point: MetricPoint): number {
  const stmt = db.prepare(
    `INSERT INTO metrics (metric, value, ts, tags_json) VALUES (?, ?, ?, ?)`
  );
  const info = stmt.run(point.metric, point.value, point.ts, point.tags ? JSON.stringify(point.tags) : null);
  return Number(info.lastInsertRowid);
}

export function queryMetricRange(
  db: DatabaseSync,
  metric: MetricName,
  from: number,
  to: number
): MetricPoint[] {
  const rows = db
    .prepare(`SELECT * FROM metrics WHERE metric = ? AND ts >= ? AND ts <= ? ORDER BY ts ASC`)
    .all(metric, from, to) as any[];
  return rows.map(rowToMetric);
}

/**
 * Returns up to `limit` of the most recent points for `metric` at or before
 * `beforeTs` (inclusive), in chronological order. Filtering by `beforeTs`
 * (rather than just taking the last N rows in the table) matters because
 * data may not always be strictly append-only relative to "now" -- e.g.
 * backfilled/seeded history, or points arriving slightly out of order --
 * so "recent" must always mean "recent relative to the point being
 * evaluated", not "last N rows in the table".
 */
export function queryRecentMetricPoints(
  db: DatabaseSync,
  metric: MetricName,
  limit: number,
  beforeTs: number = Date.now()
): MetricPoint[] {
  const rows = db
    .prepare(`SELECT * FROM metrics WHERE metric = ? AND ts <= ? ORDER BY ts DESC LIMIT ?`)
    .all(metric, beforeTs, limit) as any[];
  return rows.map(rowToMetric).reverse();
}

function rowToMetric(row: any): MetricPoint {
  return {
    id: row.id,
    metric: row.metric,
    value: row.value,
    ts: row.ts,
    tags: row.tags_json ? JSON.parse(row.tags_json) : undefined,
  };
}

// ---------- Logs ----------

export function insertLog(db: DatabaseSync, log: LogLine): number {
  const stmt = db.prepare(
    `INSERT INTO logs (ts, level, message, source, fields_json) VALUES (?, ?, ?, ?, ?)`
  );
  const info = stmt.run(
    log.ts,
    log.level,
    log.message,
    log.source ?? null,
    log.fields ? JSON.stringify(log.fields) : null
  );
  return Number(info.lastInsertRowid);
}

export function queryLogRange(db: DatabaseSync, from: number, to: number): LogLine[] {
  const rows = db
    .prepare(`SELECT * FROM logs WHERE ts >= ? AND ts <= ? ORDER BY ts ASC`)
    .all(from, to) as any[];
  return rows.map(rowToLog);
}

function rowToLog(row: any): LogLine {
  return {
    id: row.id,
    ts: row.ts,
    level: row.level,
    message: row.message,
    source: row.source ?? undefined,
    fields: row.fields_json ? JSON.parse(row.fields_json) : undefined,
  };
}

// ---------- Events ----------

export function insertEvent(db: DatabaseSync, event: EventMarker): number {
  const stmt = db.prepare(`INSERT INTO events (ts, type, title, metadata_json) VALUES (?, ?, ?, ?)`);
  const info = stmt.run(
    event.ts,
    event.type,
    event.title,
    event.metadata ? JSON.stringify(event.metadata) : null
  );
  return Number(info.lastInsertRowid);
}

export function queryEventRange(db: DatabaseSync, from: number, to: number): EventMarker[] {
  const rows = db
    .prepare(`SELECT * FROM events WHERE ts >= ? AND ts <= ? ORDER BY ts ASC`)
    .all(from, to) as any[];
  return rows.map(rowToEvent);
}

function rowToEvent(row: any): EventMarker {
  return {
    id: row.id,
    ts: row.ts,
    type: row.type,
    title: row.title,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : undefined,
  };
}

// ---------- Anomalies ----------

export function insertAnomaly(db: DatabaseSync, anomaly: Anomaly): number {
  const stmt = db.prepare(`
    INSERT INTO anomalies
      (metric, kind, ts, severity, expected, actual, deviation, related_event_ids, related_log_ids, explanation, suggested_cause, explained_at, explanation_source, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    anomaly.metric,
    anomaly.kind,
    anomaly.ts,
    anomaly.severity,
    anomaly.expected,
    anomaly.actual,
    anomaly.deviation,
    JSON.stringify(anomaly.relatedEventIds ?? []),
    JSON.stringify(anomaly.relatedLogIds ?? []),
    anomaly.explanation ?? null,
    anomaly.suggestedCause ?? null,
    anomaly.explainedAt ?? null,
    anomaly.explanationSource ?? null,
    anomaly.meta ? JSON.stringify(anomaly.meta) : null
  );
  return Number(info.lastInsertRowid);
}

export function updateAnomalyExplanation(
  db: DatabaseSync,
  id: number,
  explanation: string,
  suggestedCause: string,
  source: 'llm' | 'fallback'
): void {
  db.prepare(
    `UPDATE anomalies SET explanation = ?, suggested_cause = ?, explained_at = ?, explanation_source = ? WHERE id = ?`
  ).run(explanation, suggestedCause, Date.now(), source, id);
}

export interface AnomalyFilter {
  from?: number;
  to?: number;
  metric?: MetricName;
  limit?: number;
}

export function queryAnomalies(db: DatabaseSync, filter: AnomalyFilter = {}): Anomaly[] {
  const clauses: string[] = [];
  const params: any[] = [];
  if (filter.from !== undefined) {
    clauses.push('ts >= ?');
    params.push(filter.from);
  }
  if (filter.to !== undefined) {
    clauses.push('ts <= ?');
    params.push(filter.to);
  }
  if (filter.metric) {
    clauses.push('metric = ?');
    params.push(filter.metric);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = filter.limit ?? 200;
  const rows = db
    .prepare(`SELECT * FROM anomalies ${where} ORDER BY ts DESC LIMIT ?`)
    .all(...params, limit) as any[];
  return rows.map(rowToAnomaly);
}

export function getAnomalyById(db: DatabaseSync, id: number): Anomaly | undefined {
  const row = db.prepare(`SELECT * FROM anomalies WHERE id = ?`).get(id) as any;
  return row ? rowToAnomaly(row) : undefined;
}

function rowToAnomaly(row: any): Anomaly {
  return {
    id: row.id,
    metric: row.metric,
    kind: row.kind,
    ts: row.ts,
    severity: row.severity,
    expected: row.expected,
    actual: row.actual,
    deviation: row.deviation,
    relatedEventIds: JSON.parse(row.related_event_ids ?? '[]'),
    relatedLogIds: JSON.parse(row.related_log_ids ?? '[]'),
    explanation: row.explanation ?? undefined,
    suggestedCause: row.suggested_cause ?? undefined,
    explainedAt: row.explained_at ?? undefined,
    explanationSource: row.explanation_source ?? undefined,
    meta: row.meta_json ? JSON.parse(row.meta_json) : undefined,
  };
}

// ---------- Baselines ----------

/**
 * Computes a seasonal baseline (mean/stddev) for a metric bucketed by
 * hour-of-day, using up to BASELINE_LOOKBACK_DAYS of history ending just
 * before `beforeTs`. This lets expected diurnal peaks/troughs be excluded
 * from anomaly flags (Requirement 3.4) while still catching real deviations.
 */
export function computeSeasonalBaseline(
  db: DatabaseSync,
  metric: MetricName,
  beforeTs: number
): BaselineStats {
  const hourOfDay = new Date(beforeTs).getHours();
  const lookbackStart = beforeTs - BASELINE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;

  const rows = db
    .prepare(`SELECT value, ts FROM metrics WHERE metric = ? AND ts >= ? AND ts < ?`)
    .all(metric, lookbackStart, beforeTs) as { value: number; ts: number }[];

  const bucketValues = rows
    .filter((r) => new Date(r.ts).getHours() === hourOfDay)
    .map((r) => r.value);

  if (bucketValues.length < 5) {
    // Not enough history for this hour bucket yet; fall back to all recent history.
    const allValues = rows.map((r) => r.value);
    return computeStats(metric, hourOfDay, allValues);
  }

  return computeStats(metric, hourOfDay, bucketValues);
}

function computeStats(metric: MetricName, hourOfDay: number, values: number[]): BaselineStats {
  if (values.length === 0) {
    return { metric, hourOfDay, mean: 0, stddev: 0, sampleCount: 0 };
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { metric, hourOfDay, mean, stddev: Math.sqrt(variance), sampleCount: values.length };
}

// ---------- Alert config ----------

export function getAlertConfig(db: DatabaseSync): AlertConfig {
  const row = db.prepare(`SELECT * FROM alert_config WHERE id = 1`).get() as any;
  return { severityThreshold: row.severity_threshold as Severity, webhookUrl: row.webhook_url ?? undefined };
}

export function setAlertConfig(db: DatabaseSync, config: AlertConfig): void {
  db.prepare(`UPDATE alert_config SET severity_threshold = ?, webhook_url = ? WHERE id = 1`).run(
    config.severityThreshold,
    config.webhookUrl ?? null
  );
}
