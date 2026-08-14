import type { DatabaseSync } from 'node:sqlite';
import type { Anomaly, MetricPoint, BaselineStats } from '../models/types.js';
import { computeSeasonalBaseline, queryRecentMetricPoints, queryEventRange, queryLogRange } from '../db/repository.js';
import { linearRegression, projectForward } from './stats.js';
import {
  Z_SCORE_THRESHOLD,
  MIN_STDDEV,
  DRIFT_WINDOW_SIZE,
  DRIFT_STDDEV_MULTIPLE,
  DRIFT_MIN_R2,
  SLA_THRESHOLDS,
  FORECAST_HORIZON_MS,
  severityFromDeviation,
} from './thresholds.js';

/** Correlation window searched around an anomaly for related events/error logs. */
export const CORRELATION_WINDOW_MS = 10 * 60_000;

export interface DetectionResult {
  anomaly: Omit<Anomaly, 'id'>;
}

/**
 * Evaluates a single newly-ingested metric point against seasonal baseline,
 * sustained drift, and forecast-breach checks. Returns zero or more
 * candidate anomalies (a point could, in principle, trigger more than one
 * check, e.g. a spike that is also part of a longer drift).
 */
export function evaluatePoint(db: DatabaseSync, point: MetricPoint): DetectionResult[] {
  const results: DetectionResult[] = [];

  const baseline = computeSeasonalBaseline(db, point.metric, point.ts);
  const spikeOrDrop = zScoreCheck(point, baseline);
  if (spikeOrDrop) results.push({ anomaly: spikeOrDrop });

  const recentWindow = queryRecentMetricPoints(db, point.metric, DRIFT_WINDOW_SIZE, point.ts);
  const drift = driftCheck(point, recentWindow, baseline);
  if (drift) results.push({ anomaly: drift });

  const forecast = forecastBreachCheck(point, recentWindow);
  if (forecast) results.push({ anomaly: forecast });

  // Attach correlation context (events + related logs) to each candidate.
  for (const result of results) {
    const { eventIds, logIds } = correlate(db, result.anomaly.ts);
    result.anomaly.relatedEventIds = eventIds;
    result.anomaly.relatedLogIds = logIds;
  }

  return results;
}

/**
 * Sudden spike/drop detection via seasonal z-score (Requirement 3.1, 3.2).
 * Uses an hour-of-day bucketed baseline so expected diurnal peaks are not
 * flagged (Requirement 3.4), and a per-metric stddev floor so near-zero
 * variance periods don't produce runaway z-scores from tiny noise.
 */
export function zScoreCheck(point: MetricPoint, baseline: BaselineStats): Omit<Anomaly, 'id'> | null {
  if (baseline.sampleCount < 3) return null; // not enough history to judge yet

  const stddev = Math.max(baseline.stddev, MIN_STDDEV[point.metric]);
  const z = (point.value - baseline.mean) / stddev;
  const absZ = Math.abs(z);

  if (absZ < Z_SCORE_THRESHOLD) return null;

  return {
    metric: point.metric,
    kind: z > 0 ? 'spike' : 'drop',
    ts: point.ts,
    severity: severityFromDeviation(absZ),
    expected: round(baseline.mean),
    actual: point.value,
    deviation: round(z),
    relatedEventIds: [],
    relatedLogIds: [],
  };
}

/**
 * Sustained drift detection (Requirement 3.3): fits a line across the last
 * DRIFT_WINDOW_SIZE points and flags a drift anomaly if the trend is both
 * "sustained" (high R^2, i.e. consistently moving in one direction rather
 * than noisy) and its cumulative change over the window is large relative
 * to the metric's baseline stddev.
 */
export function driftCheck(
  point: MetricPoint,
  recentWindow: MetricPoint[],
  baseline: BaselineStats
): Omit<Anomaly, 'id'> | null {
  if (recentWindow.length < DRIFT_WINDOW_SIZE) return null;

  const values = recentWindow.map((p) => p.value);
  const fit = linearRegression(values);
  if (fit.r2 < DRIFT_MIN_R2) return null;

  const stddev = Math.max(baseline.stddev, MIN_STDDEV[point.metric]);
  const totalChange = fit.slope * (values.length - 1);
  if (Math.abs(totalChange) < DRIFT_STDDEV_MULTIPLE * stddev) return null;

  const expectedIfFlat = values[0];
  const deviationScore = totalChange / stddev;

  return {
    metric: point.metric,
    kind: 'drift',
    ts: point.ts,
    severity: severityFromDeviation(Math.abs(deviationScore)),
    expected: round(expectedIfFlat),
    actual: point.value,
    deviation: round(deviationScore),
    relatedEventIds: [],
    relatedLogIds: [],
    meta: { slopePerPoint: round(fit.slope), r2: round(fit.r2), windowSize: values.length },
  };
}

/**
 * Forecast/early-warning check (Requirement 3.5): linearly extrapolates the
 * recent trend and flags a `forecast_breach` anomaly if the metric is
 * projected to cross its configured SLA threshold within FORECAST_HORIZON_MS.
 */
export function forecastBreachCheck(
  point: MetricPoint,
  recentWindow: MetricPoint[]
): Omit<Anomaly, 'id'> | null {
  const slaThreshold = SLA_THRESHOLDS[point.metric];
  if (slaThreshold === undefined) return null;
  if (recentWindow.length < 5) return null;
  if (point.value >= slaThreshold) return null; // already breached; spike/drop check handles that

  const values = recentWindow.map((p) => p.value);
  const fit = linearRegression(values);
  if (fit.slope <= 0 || fit.r2 < 0.5) return null; // only warn on a confident upward trend

  const avgStepMs = averageStepMs(recentWindow);
  if (avgStepMs <= 0) return null;

  const stepsAheadAtHorizon = FORECAST_HORIZON_MS / avgStepMs;
  const projectedValue = projectForward(fit, values.length - 1, stepsAheadAtHorizon);

  if (projectedValue < slaThreshold) return null;

  // Estimate time-to-breach for the UI/explanation.
  const stepsToBreach = (slaThreshold - values[values.length - 1]) / fit.slope;
  const etaMs = Math.max(0, stepsToBreach * avgStepMs);

  return {
    metric: point.metric,
    kind: 'forecast_breach',
    ts: point.ts,
    severity: etaMs < 5 * 60_000 ? 'high' : 'medium',
    expected: slaThreshold,
    actual: point.value,
    deviation: round(projectedValue - slaThreshold),
    relatedEventIds: [],
    relatedLogIds: [],
    meta: { projectedValue: round(projectedValue), etaMs: Math.round(etaMs), horizonMs: FORECAST_HORIZON_MS },
  };
}

function averageStepMs(points: MetricPoint[]): number {
  if (points.length < 2) return 0;
  const diffs: number[] = [];
  for (let i = 1; i < points.length; i++) diffs.push(points[i].ts - points[i - 1].ts);
  return diffs.reduce((a, b) => a + b, 0) / diffs.length;
}

/**
 * Searches events and error/warn logs within +/- CORRELATION_WINDOW_MS of
 * the anomaly timestamp (Requirement 3.6).
 */
export function correlate(db: DatabaseSync, anomalyTs: number): { eventIds: number[]; logIds: number[] } {
  const from = anomalyTs - CORRELATION_WINDOW_MS;
  const to = anomalyTs + CORRELATION_WINDOW_MS;

  const events = queryEventRange(db, from, to);
  const logs = queryLogRange(db, from, to).filter((l) => l.level === 'error' || l.level === 'warn');

  return {
    eventIds: events.map((e) => e.id!).filter((id) => id !== undefined),
    logIds: logs.map((l) => l.id!).filter((id) => id !== undefined),
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
