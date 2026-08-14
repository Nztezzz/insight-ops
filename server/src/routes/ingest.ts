import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  insertMetric,
  insertLog,
  insertEvent,
  queryMetricRange,
  queryLogRange,
  queryEventRange,
} from '../db/repository.js';
import { metricPointsSchema, logLinesSchema, eventMarkerSchema } from './validation.js';
import type { Broadcaster } from '../ws/broadcaster.js';
import { processIngestedPoint } from '../pipeline/anomalyPipeline.js';
import { METRIC_NAMES } from '../models/types.js';

export function createIngestRouter(db: DatabaseSync, broadcaster?: Broadcaster): Router {
  const router = Router();

  // ---------- Metrics ----------
  router.post('/metrics', (req, res) => {
    const parsed = metricPointsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid metric payload', details: parsed.error.issues });
    }
    const points = Array.isArray(parsed.data) ? parsed.data : [parsed.data];
    for (const point of points) {
      const id = insertMetric(db, point);
      const persisted = { ...point, id };
      broadcaster?.broadcast({ type: 'metric', payload: persisted });
      processIngestedPoint(db, persisted, broadcaster);
    }
    res.status(201).json({ inserted: points.length });
  });

  router.get('/metrics', (req, res) => {
    const metric = req.query.metric as string | undefined;
    const from = Number(req.query.from ?? Date.now() - 60 * 60_000);
    const to = Number(req.query.to ?? Date.now());

    if (metric) {
      if (!METRIC_NAMES.includes(metric as any)) {
        return res.status(400).json({ error: `Unknown metric '${metric}'` });
      }
      return res.json(queryMetricRange(db, metric as any, from, to));
    }

    const result: Record<string, unknown> = {};
    for (const m of METRIC_NAMES) result[m] = queryMetricRange(db, m, from, to);
    res.json(result);
  });

  // ---------- Logs ----------
  router.post('/logs', (req, res) => {
    const parsed = logLinesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid log payload', details: parsed.error.issues });
    }
    const logs = Array.isArray(parsed.data) ? parsed.data : [parsed.data];
    for (const log of logs) {
      const id = insertLog(db, log);
      broadcaster?.broadcast({ type: 'log', payload: { ...log, id } });
    }
    res.status(201).json({ inserted: logs.length });
  });

  router.get('/logs', (req, res) => {
    const from = Number(req.query.from ?? Date.now() - 60 * 60_000);
    const to = Number(req.query.to ?? Date.now());
    res.json(queryLogRange(db, from, to));
  });

  // ---------- Events ----------
  router.post('/events', (req, res) => {
    const parsed = eventMarkerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid event payload', details: parsed.error.issues });
    }
    const id = insertEvent(db, parsed.data);
    const persisted = { ...parsed.data, id };
    broadcaster?.broadcast({ type: 'event', payload: persisted });
    res.status(201).json(persisted);
  });

  router.get('/events', (req, res) => {
    const from = Number(req.query.from ?? Date.now() - 60 * 60_000);
    const to = Number(req.query.to ?? Date.now());
    res.json(queryEventRange(db, from, to));
  });

  return router;
}
