import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { getDb } from './db/connection.js';
import { seedHistory, startLiveStream } from './generator/seed.js';
import { Broadcaster } from './ws/broadcaster.js';
import { createIngestRouter } from './routes/ingest.js';
import { createAnomaliesRouter } from './routes/anomalies.js';
import { createChatRouter } from './routes/chat.js';
import { createAlertsRouter } from './routes/alerts.js';
import { processIngestedPoint, backfillDetection } from './pipeline/anomalyPipeline.js';

const PORT = Number(process.env.PORT ?? 4000);
// Demo mode is the default (Requirement 7.1): with no config overrides the
// server seeds synthetic history and starts a live synthetic stream.
const DEMO_MODE = process.env.DEMO_MODE !== 'false';

async function main(): Promise<void> {
  const db = getDb();

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  const httpServer = createServer(app);
  const broadcaster = new Broadcaster(httpServer);

  app.use('/api', createIngestRouter(db, broadcaster));
  app.use('/api', createAnomaliesRouter(db));
  app.use('/api', createChatRouter(db));
  app.use('/api', createAlertsRouter(db));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, demoMode: DEMO_MODE, llmConfigured: Boolean(process.env.OPENAI_API_KEY) });
  });

  // Generic error handler: never let an unhandled route error crash the process.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  if (DEMO_MODE) {
    const hasHistory = (db.prepare('SELECT COUNT(*) as c FROM metrics').get() as { c: number }).c > 0;
    if (!hasHistory) {
      const now = Date.now();
      const historyStart = now - 48 * 60 * 60_000;
      console.log('[demo] seeding ~48h of synthetic history with 3 pre-baked anomaly scenarios...');
      seedHistory(db, now);
      console.log('[demo] seed complete. Running anomaly detection over seeded history...');
      backfillDetection(db, historyStart, now, broadcaster);
      console.log('[demo] backfill detection complete.');
    } else {
      console.log('[demo] existing data found, skipping seed.');
    }

    startLiveStream(db, {
      onMetric: (point) => {
        broadcaster.broadcast({ type: 'metric', payload: point });
        processIngestedPoint(db, point as any, broadcaster);
      },
      onLog: (log) => broadcaster.broadcast({ type: 'log', payload: log }),
      onEvent: (event) => broadcaster.broadcast({ type: 'event', payload: event }),
    });
    console.log('[demo] live synthetic stream started.');
  }

  httpServer.listen(PORT, () => {
    console.log(`[server] listening on http://localhost:${PORT} (demo mode: ${DEMO_MODE})`);
  });
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exit(1);
});
