import type { DatabaseSync } from 'node:sqlite';
import { insertMetric, insertLog, insertEvent } from '../db/repository.js';
import {
  generateBaseline,
  injectScenario,
  type GeneratedDataset,
  type ScenarioName,
} from './syntheticData.js';

const HISTORY_HOURS = 48;
const STEP_MS = 60_000; // 1 point per minute

/**
 * Seeds ~48h of backdated synthetic history ending "now", with the three
 * pre-baked anomaly scenarios injected at fixed, spread-out offsets so they
 * land within the seeded window and are immediately visible on load.
 */
export function seedHistory(db: DatabaseSync, now: number = Date.now()): void {
  const startTs = now - HISTORY_HOURS * 60 * 60_000;
  const dataset: GeneratedDataset = generateBaseline({ startTs, endTs: now, stepMs: STEP_MS, seed: 42 });

  // Spread scenarios across the seeded window, each with enough room after
  // it to show the anomaly resolving (or plateauing) before "now".
  const memoryLeakStart = startTs + 6 * 60 * 60_000;
  const deployErrorStart = startTs + 20 * 60 * 60_000;
  const trafficSurgeStart = startTs + 34 * 60 * 60_000;

  injectScenario(dataset, 'memory_leak_drift', memoryLeakStart);
  injectScenario(dataset, 'deploy_error_spike', deployErrorStart);
  injectScenario(dataset, 'traffic_surge_latency', trafficSurgeStart);

  db.exec('BEGIN');
  try {
    for (const m of dataset.metrics) insertMetric(db, m);
    for (const l of dataset.logs) insertLog(db, l);
    for (const e of dataset.events) insertEvent(db, e);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export interface LiveStreamHandle {
  stop(): void;
}

export interface LiveStreamCallbacks {
  onMetric?: (point: { metric: string; value: number; ts: number }) => void;
  onLog?: (log: { ts: number; level: string; message: string; source?: string }) => void;
  onEvent?: (event: { ts: number; type: string; title: string }) => void;
}

/**
 * Continues emitting one point per metric on a fixed tick, and periodically
 * (every SCENARIO_INTERVAL_MS +/- jitter) triggers one of the three scenario
 * types starting "now" so anomalies keep appearing during a live demo
 * session. Metric points/logs/events are persisted immediately via the
 * repository and also handed to the provided callbacks (used to broadcast
 * over WebSocket and to feed the anomaly detector).
 */
export function startLiveStream(
  db: DatabaseSync,
  callbacks: LiveStreamCallbacks = {},
  options: { tickMs?: number; scenarioIntervalMs?: number } = {}
): LiveStreamHandle {
  const tickMs = options.tickMs ?? 2000;
  const scenarioIntervalMs = options.scenarioIntervalMs ?? 12 * 60_000;

  let seed = Date.now();
  const scenarios: ScenarioName[] = ['deploy_error_spike', 'memory_leak_drift', 'traffic_surge_latency'];
  let scenarioIdx = 0;

  const tick = setInterval(() => {
    const now = Date.now();
    seed += 1;
    const dataset = generateBaseline({ startTs: now, endTs: now + STEP_MS, stepMs: STEP_MS, seed });

    for (const point of dataset.metrics) {
      insertMetric(db, point);
      callbacks.onMetric?.(point);
    }
  }, tickMs);

  const scenarioTimer = setInterval(() => {
    const now = Date.now();
    const scenario = scenarios[scenarioIdx % scenarios.length];
    scenarioIdx += 1;

    // Build a short dataset window covering the scenario's effect and inject it.
    const windowDataset = generateBaseline({
      startTs: now,
      endTs: now + 4 * 60 * 60_000,
      stepMs: STEP_MS,
      seed: seed + scenarioIdx,
    });
    injectScenario(windowDataset, scenario, now);

    for (const m of windowDataset.metrics) {
      insertMetric(db, m);
      callbacks.onMetric?.(m);
    }
    for (const l of windowDataset.logs) {
      insertLog(db, l);
      callbacks.onLog?.(l);
    }
    for (const e of windowDataset.events) {
      insertEvent(db, e);
      callbacks.onEvent?.(e);
    }
  }, scenarioIntervalMs);

  return {
    stop() {
      clearInterval(tick);
      clearInterval(scenarioTimer);
    },
  };
}
