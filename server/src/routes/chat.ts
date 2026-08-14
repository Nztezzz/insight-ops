import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { chatRequestSchema } from './validation.js';
import { askDashboard } from '../llm/chat.js';

export function createChatRouter(db: DatabaseSync): Router {
  const router = Router();

  router.post('/chat', async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid chat payload', details: parsed.error.issues });
    }

    try {
      const result = await askDashboard(db, parsed.data.question);
      res.json(result);
    } catch (err) {
      console.error('[chat] unexpected error:', err);
      res.status(500).json({ error: 'Failed to answer question' });
    }
  });

  return router;
}
