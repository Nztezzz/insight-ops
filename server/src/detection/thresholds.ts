import type { MetricName, Severity } from '../models/types.js';

/** Z-score deviation multiplier beyond which a point is flagged spike/drop. */
export const Z_SCORE_THRESHOLD = 3;

/** Minimum stddev floor to avoid flagging tiny noise as huge z-scores when variance is ~0. */
export const MIN_STDDEV: Record<MetricName, number> = {
  cpu: 1.5,
  memory: 1,
  latency_p50: 4,
  latency_p95: 8,
  latency_p99: 14,
  error_rate: 0.2,
  throughput: 15,
};

/** Rolling window size (number of points) used for drift/forecast checks. */
export const DRIFT_WINDOW_SIZE = 30;

/** Minimum fraction of total drift-window change (relative to baseline stddev) to call it "drift". */
export const DRIFT_STDDEV_MULTIPLE = 4;

/** Minimum R^2 for a linear fit to be considered a "sustained" trend rather than noise. */
export const DRIFT_MIN_R2 = 0.6;

/** SLA thresholds used for forecast-breach checks. Only metrics listed here get forecast checks. */
export const SLA_THRESHOLDS: Partial<Record<MetricName, number>> = {
  latency_p95: 500,
  latency_p99: 900,
  error_rate: 5,
};

/** Forecast horizon for early-warning breach prediction. */
export const FORECAST_HORIZON_MS = 10 * 60_000;

export function severityFromDeviation(absZ: number): Severity {
  if (absZ >= 6) return 'high';
  if (absZ >= 4) return 'medium';
  return 'low';
}
