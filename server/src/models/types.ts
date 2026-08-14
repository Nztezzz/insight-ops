/**
 * Shared data models for metrics, logs, events, and anomalies.
 * These interfaces are intentionally source-agnostic (Requirement 1.7) so a
 * future adapter (Prometheus, CloudWatch, Datadog export, log files) could
 * populate the same storage without changing downstream consumers.
 */

export const METRIC_NAMES = [
  'cpu',
  'memory',
  'latency_p50',
  'latency_p95',
  'latency_p99',
  'error_rate',
  'throughput',
] as const;

export type MetricName = (typeof METRIC_NAMES)[number];

export interface MetricPoint {
  id?: number;
  metric: MetricName;
  value: number;
  /** epoch milliseconds */
  ts: number;
  tags?: Record<string, string>;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogLine {
  id?: number;
  ts: number;
  level: LogLevel;
  message: string;
  source?: string;
  fields?: Record<string, unknown>;
}

export type EventType = 'deploy' | 'config_change' | 'feature_flag' | 'scaling' | 'other';

export interface EventMarker {
  id?: number;
  ts: number;
  type: EventType;
  title: string;
  metadata?: Record<string, unknown>;
}

export type AnomalyKind = 'spike' | 'drop' | 'drift' | 'forecast_breach';
export type Severity = 'low' | 'medium' | 'high';
export type ExplanationSource = 'llm' | 'fallback';

export interface Anomaly {
  id?: number;
  metric: MetricName;
  kind: AnomalyKind;
  ts: number;
  severity: Severity;
  expected: number;
  actual: number;
  deviation: number;
  relatedEventIds: number[];
  relatedLogIds: number[];
  explanation?: string;
  suggestedCause?: string;
  explainedAt?: number;
  explanationSource?: ExplanationSource;
  /** Extra metadata specific to the anomaly kind, e.g. forecasted breach time */
  meta?: Record<string, unknown>;
}

export interface BaselineStats {
  metric: MetricName;
  hourOfDay: number;
  mean: number;
  stddev: number;
  sampleCount: number;
}

export interface AlertConfig {
  severityThreshold: Severity;
  webhookUrl?: string;
}
