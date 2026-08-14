import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getAlertConfig, setAlertConfig } from '../db/repository.js';
import { alertConfigSchema } from './validation.js';

export function createAlertsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get('/alerts/config', (_req, res) => {
    res.json(getAlertConfig(db));
  });

  router.put('/alerts/config', (req, res) => {
    const parsed = alertConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid alert config', details: parsed.error.issues });
    }
    const webhookUrl = parsed.data.webhookUrl === '' ? undefined : parsed.data.webhookUrl;
    setAlertConfig(db, { severityThreshold: parsed.data.severityThreshold, webhookUrl });
    res.json(getAlertConfig(db));
  });

  return router;
}
