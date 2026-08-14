import type { MetricName, MetricPoint, LogLine, EventMarker } from '../models/types.js';
import { METRIC_NAMES } from '../models/types.js';

/**
 * Deterministic PRNG (mulberry32) so tests can seed the generator and get
 * reproducible output.
 */
export function mulberry32(seed: number): () => number {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface MetricProfile {
  base: number;
  amplitude: number;
  noise: number;
  min: number;
  max: number;
}

/** Baseline diurnal profile per metric: base level, day/night swing, noise stddev. */
const PROFILES: Record<MetricName, MetricProfile> = {
  cpu: { base: 35, amplitude: 20, noise: 3, min: 2, max: 100 },
  memory: { base: 45, amplitude: 8, noise: 2, min: 5, max: 100 },
  latency_p50: { base: 80, amplitude: 20, noise: 5, min: 10, max: 2000 },
  latency_p95: { base: 180, amplitude: 40, noise: 10, min: 20, max: 5000 },
  latency_p99: { base: 320, amplitude: 70, noise: 18, min: 30, max: 8000 },
  error_rate: { base: 0.5, amplitude: 0.2, noise: 0.15, min: 0, max: 100 },
  throughput: { base: 500, amplitude: 300, noise: 25, min: 0, max: 20000 },
};

/**
 * Returns the "normal" diurnal value for a metric at a given timestamp:
 * a sine wave peaking at 2pm local time plus random noise, clamped to
 * a sane range. This intentionally produces a real daily peak so the
 * anomaly detector's seasonal baseline has something to learn.
 */
export function diurnalValue(metric: MetricName, ts: number, rng: () => number): number {
  const profile = PROFILES[metric];
  const date = new Date(ts);
  const hour = date.getHours() + date.getMinutes() / 60;
  // peak around hour 14 (2pm)
  const phase = ((hour - 14) / 24) * 2 * Math.PI;
  const seasonal = Math.cos(phase);
  const noise = (rng() - 0.5) * 2 * profile.noise;
  const value = profile.base + profile.amplitude * seasonal + noise;
  return Math.min(profile.max, Math.max(profile.min, value));
}

export interface GeneratedDataset {
  metrics: MetricPoint[];
  logs: LogLine[];
  events: EventMarker[];
}

export interface GeneratorOptions {
  /** Start timestamp (ms epoch) of the generated history window. */
  startTs: number;
  /** End timestamp (ms epoch), exclusive. */
  endTs: number;
  /** Resolution between points, in ms. Default 60_000 (1/min). */
  stepMs?: number;
  /** RNG seed for determinism. */
  seed?: number;
}

/**
 * Generates a plain baseline dataset (no injected anomalies) for all metrics
 * across [startTs, endTs). Used both for seeding normal history and as the
 * substrate that scenario injectors mutate.
 */
export function generateBaseline(opts: GeneratorOptions): GeneratedDataset {
  const { startTs, endTs, seed = 42 } = opts;
  const stepMs = opts.stepMs ?? 60_000;
  const rng = mulberry32(seed);

  const metrics: MetricPoint[] = [];
  for (let ts = startTs; ts < endTs; ts += stepMs) {
    for (const metric of METRIC_NAMES) {
      metrics.push({ metric, value: round(diurnalValue(metric, ts, rng)), ts });
    }
  }
  return { metrics, logs: [], events: [] };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------- Scenario injectors ----------------

/**
 * Scenario 1: Deploy-triggered error spike.
 * Adds a `deploy` event, then spikes error_rate ~8x baseline for ~10 minutes
 * starting 2 minutes after the deploy, plus correlated error logs mentioning
 * "AuthMiddleware".
 */
export function injectDeployErrorSpike(
  dataset: GeneratedDataset,
  anchorTs: number,
  deployId = 'deploy-482'
): void {
  dataset.events.push({
    ts: anchorTs,
    type: 'deploy',
    title: `Deploy ${deployId}: auth middleware update`,
    metadata: { deployId, service: 'api-gateway', version: 'v2.14.0' },
  });

  const spikeStart = anchorTs + 2 * 60_000;
  const spikeEnd = spikeStart + 10 * 60_000;

  for (const point of dataset.metrics) {
    if (point.metric === 'error_rate' && point.ts >= spikeStart && point.ts < spikeEnd) {
      point.value = round(point.value * 8 + 5);
    }
    // Latency often ticks up slightly alongside error spikes from retries.
    if (point.metric === 'latency_p95' && point.ts >= spikeStart && point.ts < spikeEnd) {
      point.value = round(point.value * 1.4);
    }
  }

  const logTimestamps = [spikeStart + 30_000, spikeStart + 90_000, spikeStart + 180_000, spikeStart + 300_000];
  for (const ts of logTimestamps) {
    dataset.logs.push({
      ts,
      level: 'error',
      message: `AuthMiddleware: failed to validate token - NullPointerException at TokenValidator.verify`,
      source: 'api-gateway',
      fields: { deployId },
    });
  }
}

/**
 * Scenario 2: Memory-leak-style drift.
 * `memory` increases quasi-linearly over `durationMs` without recovering,
 * well beyond normal variance, with no corresponding event (organic leak).
 */
export function injectMemoryLeakDrift(
  dataset: GeneratedDataset,
  anchorTs: number,
  durationMs = 3 * 60 * 60_000,
  totalIncreasePct = 45
): void {
  const endTs = anchorTs + durationMs;
  for (const point of dataset.metrics) {
    if (point.metric === 'memory' && point.ts >= anchorTs && point.ts < endTs) {
      const progress = (point.ts - anchorTs) / durationMs;
      point.value = round(Math.min(98, point.value + totalIncreasePct * progress));
    } else if (point.metric === 'memory' && point.ts >= endTs && point.ts < endTs + 30 * 60_000) {
      // Plateau at the leaked level for a while after (no GC recovery).
      point.value = round(Math.min(98, point.value + totalIncreasePct));
    }
  }
}

/**
 * Scenario 3: Traffic-surge latency spike.
 * `throughput` ramps up sharply; `latency_p95`/`p99` follow shortly after,
 * crossing an SLA threshold. A `scaling` event is added shortly after as
 * delayed mitigation.
 */
export function injectTrafficSurgeLatencySpike(dataset: GeneratedDataset, anchorTs: number): void {
  const rampDuration = 8 * 60_000;
  const latencyDelay = 90_000; // latency follows throughput by 1.5 min
  const surgeEnd = anchorTs + rampDuration + 12 * 60_000;

  for (const point of dataset.metrics) {
    if (point.metric === 'throughput' && point.ts >= anchorTs && point.ts < surgeEnd) {
      point.value = round(point.value * 3.5);
    }
    if (
      (point.metric === 'latency_p95' || point.metric === 'latency_p99') &&
      point.ts >= anchorTs + latencyDelay &&
      point.ts < surgeEnd + latencyDelay
    ) {
      const multiplier = point.metric === 'latency_p95' ? 2.8 : 3.4;
      point.value = round(point.value * multiplier);
    }
  }

  dataset.events.push({
    ts: anchorTs + rampDuration + 4 * 60_000,
    type: 'scaling',
    title: 'Auto-scaling: added 4 replicas to api-gateway',
    metadata: { replicasAdded: 4, service: 'api-gateway' },
  });
}

export type ScenarioName = 'deploy_error_spike' | 'memory_leak_drift' | 'traffic_surge_latency';

export function injectScenario(dataset: GeneratedDataset, scenario: ScenarioName, anchorTs: number): void {
  switch (scenario) {
    case 'deploy_error_spike':
      injectDeployErrorSpike(dataset, anchorTs);
      break;
    case 'memory_leak_drift':
      injectMemoryLeakDrift(dataset, anchorTs);
      break;
    case 'traffic_surge_latency':
      injectTrafficSurgeLatencySpike(dataset, anchorTs);
      break;
  }
}
