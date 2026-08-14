import { describe, it, expect, beforeEach } from 'vitest';
import { createInMemoryDb } from '../db/connection.js';
import { insertMetric, insertLog, insertEvent } from '../db/repository.js';
import { evaluatePoint } from './detector.js';
import {
  generateBaseline,
  injectDeployErrorSpike,
  injectMemoryLeakDrift,
  injectTrafficSurgeLatencySpike,
  type GeneratedDataset,
} from '../generator/syntheticData.js';
import type { DatabaseSync } from 'node:sqlite';
import type { Anomaly, MetricPoint } from '../models/types.js';

const STEP_MS = 60_000;
const HISTORY_HOURS = 48;

/**
 * Seeds a fresh in-memory DB with a dataset and returns the db + the set of
 * metric points in chronological order (so tests can feed them one-by-one
 * through the detector, mimicking real ingestion).
 */
function seedDataset(dataset: GeneratedDataset): DatabaseSync {
  const db = createInMemoryDb();
  for (const m of dataset.metrics) insertMetric(db, m);
  for (const l of dataset.logs) insertLog(db, l);
  for (const e of dataset.events) insertEvent(db, e);
  return db;
}

/**
 * Re-runs detection for every point of `metric` in the dataset window
 * [from, to), as if each had just been ingested in order, and collects all
 * resulting anomalies.
 */
function detectOverWindow(
  db: DatabaseSync,
  dataset: GeneratedDataset,
  metric: MetricPoint['metric'],
  from: number,
  to: number
): Omit<Anomaly, 'id'>[] {
  const points = dataset.metrics
    .filter((p) => p.metric === metric && p.ts >= from && p.ts < to)
    .sort((a, b) => a.ts - b.ts);

  const anomalies: Omit<Anomaly, 'id'>[] = [];
  for (const point of points) {
    const results = evaluatePoint(db, point);
    for (const r of results) anomalies.push(r.anomaly);
  }
  return anomalies;
}

describe('anomaly detector', () => {
  const now = new Date('2026-08-05T18:00:00Z').getTime(); // fixed reference "now"
  const startTs = now - HISTORY_HOURS * 60 * 60_000;

  describe('scenario: deploy-triggered error spike', () => {
    let db: DatabaseSync;
    let dataset: GeneratedDataset;
    let anchorTs: number;

    beforeEach(() => {
      dataset = generateBaseline({ startTs, endTs: now, stepMs: STEP_MS, seed: 42 });
      anchorTs = startTs + 20 * 60 * 60_000;
      injectDeployErrorSpike(dataset, anchorTs);
      db = seedDataset(dataset);
    });

    it('flags error_rate spikes during the injected window', () => {
      const windowEnd = anchorTs + 15 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'error_rate', anchorTs, windowEnd);
      const spikes = anomalies.filter((a) => a.metric === 'error_rate' && a.kind === 'spike');
      expect(spikes.length).toBeGreaterThan(0);
    });

    it('correlates the error spike with the nearby deploy event and error logs', () => {
      const windowEnd = anchorTs + 15 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'error_rate', anchorTs, windowEnd);
      const spike = anomalies.find((a) => a.metric === 'error_rate' && a.kind === 'spike');
      expect(spike).toBeDefined();
      expect(spike!.relatedEventIds.length).toBeGreaterThan(0);
      expect(spike!.relatedLogIds.length).toBeGreaterThan(0);
    });
  });

  describe('scenario: memory leak drift', () => {
    let db: DatabaseSync;
    let dataset: GeneratedDataset;
    let anchorTs: number;

    beforeEach(() => {
      dataset = generateBaseline({ startTs, endTs: now, stepMs: STEP_MS, seed: 42 });
      anchorTs = startTs + 6 * 60 * 60_000;
      injectMemoryLeakDrift(dataset, anchorTs);
      db = seedDataset(dataset);
    });

    it('flags a sustained drift anomaly on memory during the leak window', () => {
      const windowEnd = anchorTs + 3 * 60 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'memory', anchorTs, windowEnd);
      const drifts = anomalies.filter((a) => a.metric === 'memory' && a.kind === 'drift');
      expect(drifts.length).toBeGreaterThan(0);
    });
  });

  describe('scenario: traffic surge latency spike', () => {
    let db: DatabaseSync;
    let dataset: GeneratedDataset;
    let anchorTs: number;

    beforeEach(() => {
      dataset = generateBaseline({ startTs, endTs: now, stepMs: STEP_MS, seed: 42 });
      anchorTs = startTs + 34 * 60 * 60_000;
      injectTrafficSurgeLatencySpike(dataset, anchorTs);
      db = seedDataset(dataset);
    });

    it('flags a throughput spike at the start of the surge', () => {
      const windowEnd = anchorTs + 10 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'throughput', anchorTs, windowEnd);
      const spikes = anomalies.filter((a) => a.metric === 'throughput' && a.kind === 'spike');
      expect(spikes.length).toBeGreaterThan(0);
    });

    it('flags a latency_p95 spike shortly after the surge begins', () => {
      const windowStart = anchorTs + 60_000;
      const windowEnd = anchorTs + 20 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'latency_p95', windowStart, windowEnd);
      const spikes = anomalies.filter((a) => a.metric === 'latency_p95' && a.kind === 'spike');
      expect(spikes.length).toBeGreaterThan(0);
    });

    it('finds the scaling event correlated with the latency spike', () => {
      const windowStart = anchorTs + 60_000;
      const windowEnd = anchorTs + 20 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'latency_p95', windowStart, windowEnd);
      const spike = anomalies.find((a) => a.metric === 'latency_p95' && a.kind === 'spike');
      expect(spike).toBeDefined();
      expect(spike!.relatedEventIds.length).toBeGreaterThan(0);
    });
  });

  describe('normal baseline variation (no injected anomaly)', () => {
    let db: DatabaseSync;
    let dataset: GeneratedDataset;

    beforeEach(() => {
      dataset = generateBaseline({ startTs, endTs: now, stepMs: STEP_MS, seed: 42 });
      db = seedDataset(dataset);
    });

    it('does not flag any anomalies during a normal 3-hour window with no injected scenario', () => {
      // Pick a window far from any scenario anchor (scenarios are injected
      // separately per-test and not present in this dataset at all).
      const windowStart = startTs + 44 * 60 * 60_000;
      const windowEnd = windowStart + 3 * 60 * 60_000;

      for (const metric of ['cpu', 'memory', 'latency_p95', 'error_rate', 'throughput'] as const) {
        const anomalies = detectOverWindow(db, dataset, metric, windowStart, windowEnd);
        expect(anomalies, `expected no anomalies for ${metric} in normal window`).toHaveLength(0);
      }
    });

    it('does not flag the expected diurnal peak hour as an anomaly', () => {
      // The generator's diurnal profile peaks around 2pm. Evaluate a full
      // day of cpu points including that peak; none should be flagged as
      // spikes/drops since the seasonal baseline already expects the peak.
      const dayStart = startTs + 10 * 24 * 60 * 60_000;
      const dayEnd = dayStart + 24 * 60 * 60_000;
      const anomalies = detectOverWindow(db, dataset, 'cpu', dayStart, dayEnd);
      const spikesOrDrops = anomalies.filter((a) => a.kind === 'spike' || a.kind === 'drop');
      expect(spikesOrDrops).toHaveLength(0);
    });
  });
});
