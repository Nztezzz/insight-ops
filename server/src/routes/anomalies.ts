import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { queryAnomalies } from '../db/repository.js';
import { METRIC_NAMES } from '../models/types.js';

export function createAnomaliesRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/anomalies', (req, res) => {
    const metric = req.query.metric as string | undefined;
    if (metric && !METRIC_NAMES.includes(metric as any)) {
      return res.status(400).json({ error: `Unknown metric '${metric}'` });
    }
    const from = req.query.from ? Number(req.query.from) : undefined;
    const to = req.query.to ? Number(req.query.to) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;

    res.json(queryAnomalies(db, { metric: metric as any, from, to, limit }));
  });

  return router;
}
