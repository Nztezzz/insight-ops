/** Mirrors server/src/models/types.ts. Kept as a plain duplicate (no shared
 * package) since this is a two-package demo project; if this grew into a
 * long-lived monorepo these would move to a shared workspace package. */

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

export const METRIC_LABELS: Record<MetricName, string> = {
  cpu: 'CPU %',
  memory: 'Memory %',
  latency_p50: 'Latency p50 (ms)',
  latency_p95: 'Latency p95 (ms)',
  latency_p99: 'Latency p99 (ms)',
  error_rate: 'Error Rate %',
  throughput: 'Throughput (req/s)',
};

export interface MetricPoint {
  id?: number;
  metric: MetricName;
  value: number;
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
  meta?: Record<string, unknown>;
}

export interface AlertConfig {
  severityThreshold: Severity;
  webhookUrl?: string;
}

export interface ChatResult {
  answer: string;
  groundedOn: {
    from: number;
    to: number;
    anomalyIds: number[];
    eventIds: number[];
    logIds: number[];
  };
}
