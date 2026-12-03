# AI-Explained Observability Dashboard

A dashboard that ingests metrics, logs, and deploy/config events, detects anomalies with explainable
statistical methods, and uses an LLM (with a deterministic fallback) to turn each anomaly into a
plain-language explanation grounded in the surrounding deploys, config changes, and error logs.

Runs in **demo mode by default**: on first start, the server seeds ~48 hours of realistic synthetic
history containing three pre-baked incident scenarios, backfills anomaly detection over that history,
and then keeps streaming live synthetic data (with more anomalies) so the whole pipeline is visible
immediately without connecting anything real.

## Quick start

Requirements: Node.js 22.5+ (Node 24 recommended). No native build tools needed — storage uses Node's
built-in `node:sqlite` module.

```bash
npm run install:all      # installs server + client dependencies

npm run dev:server       # terminal 1: http://localhost:4000 (seeds + streams demo data)
npm run dev:client       # terminal 2: http://localhost:5173 (proxies /api and /ws to the server)
```

Open `http://localhost:5173`. You should immediately see:
- Metric charts (CPU, memory, latency p50/p95/p99, error rate, throughput) with colored anomaly dots
- An anomaly feed with plain-language explanations, severity, and expandable related events/logs
- A deploy/scaling event timeline
- An "Ask the Dashboard" chat box
- A high-severity alert banner (appears once a `high` severity anomaly exists)

### Running tests

```bash
npm run test:server      # or: cd server && npx vitest run
```

13 tests cover the anomaly detector against the three seeded scenarios (and confirm normal variation /
expected daily peaks are *not* flagged) plus the template-explanation fallback's grounding.

### Enabling real LLM explanations

By default there's no `OPENAI_API_KEY`, so explanations come from a deterministic, still-grounded
template generator. To use OpenAI instead, create `server/.env`:

```
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini   # optional, this is the default
```

Restart the server. `GET /api/health` reports `llmConfigured: true/false`.

### Turning off demo mode

Set `DEMO_MODE=false` (env var) to skip seeding/streaming and only serve whatever is ingested via the
real REST endpoints (`POST /api/metrics`, `/api/logs`, `/api/events`).

## Project structure

```
server/               Node + TypeScript + Express + ws + node:sqlite
  src/models/         Shared MetricPoint/LogLine/EventMarker/Anomaly types
  src/db/             SQLite schema, connection, repository (insert/query/baseline)
  src/generator/      Synthetic data generator + 3 scenario injectors + seed/live-stream orchestration
  src/detection/      Anomaly detector (z-score, drift, forecast-breach) + correlation
  src/llm/            Context assembly, OpenAI explain() with template fallback, chat/ask-the-dashboard
  src/pipeline/       Wires ingestion -> detection -> explanation -> WS broadcast -> alert webhook
  src/routes/         REST endpoints (metrics/logs/events/anomalies/chat/alerts) + zod validation
  src/ws/             WebSocket broadcaster
  src/index.ts        Entry point; demo-mode seeding + live stream startup

client/               React + TypeScript + Vite + Recharts
  src/api/client.ts   REST wrapper
  src/hooks/          useLiveSocket (WS), useDashboardData (REST history + live merge)
  src/components/     MetricChart, AnomalyFeed, EventTimeline, AskChat, AlertBanner
  src/pages/Dashboard.tsx
```

Full requirements/design/task breakdown used to build this: `.kiro/specs/observability-dashboard/`.

## Architecture

```
Synthetic Generator ──┐
                       ▼
Ingestion API (REST)  Storage (SQLite: metrics / logs / events / anomalies, all indexed by ts)
                       │
                       ▼
              Anomaly Detector (per metric, on every new point)
                       │  seasonal z-score · sustained drift · forecast-breach
                       ▼
              Correlation (events + error/warn logs within +/-10 min window)
                       │
                       ▼
              LLM Explainer (OpenAI, cached, rate-limited) ──fallback──> Template Explainer
                       │
                       ▼
        WebSocket broadcast ──▶ React dashboard (charts, feed, timeline, alert banner)
                       │
        Ask-the-Dashboard chat (time-range heuristics -> grounded retrieval -> LLM/template answer)
```

## How the anomaly-detection-to-explanation pipeline works

1. **Ingestion.** Every metric point — whether from the synthetic generator or `POST /api/metrics` —
   is inserted into the `metrics` table and immediately handed to the detector
   (`server/src/pipeline/anomalyPipeline.ts`).

2. **Detection** (`server/src/detection/detector.ts`), three independent, explainable checks per point:
   - **Seasonal z-score** (`zScoreCheck`): compares the point against a mean/stddev baseline bucketed
     by hour-of-day, computed from up to 14 days of history (`computeSeasonalBaseline`). This means a
     normal 2pm traffic peak isn't flagged, but an 8x error-rate spike is.
   - **Sustained drift** (`driftCheck`): fits a line across the last 30 points; if the fit is confident
     (R² ≥ 0.6) and the cumulative change is large relative to baseline stddev, it's flagged as `drift`
     — this is what catches the memory-leak scenario, which never single-handedly crosses the z-score
     threshold at any one point but steadily climbs.
   - **Forecast/early-warning** (`forecastBreachCheck`): linearly extrapolates the recent trend and, for
     metrics with a configured SLA threshold (`latency_p95`, `latency_p99`, `error_rate`), flags a
     `forecast_breach` if the metric is projected to cross that threshold within 10 minutes.

   Every flagged anomaly then runs `correlate()`, which searches events and error/warn logs within a
   +/-10 minute window and attaches their IDs to the anomaly record.

3. **Explanation** (`server/src/llm/`). The anomaly + its correlated events/logs/baseline are assembled
   into a context bundle (`buildContext`) and passed to `explain()`:
   - If `OPENAI_API_KEY` is set, it calls OpenAI with a system prompt that requires citing specific
     details from the context (deploy IDs, timestamps, log text) and returns JSON
     `{ explanation, suggestedCause }`.
   - The call is rate-limited (token bucket, ~1/sec) and cached by anomaly signature so the same
     anomaly is never re-explained.
   - On any failure, timeout (5s), or missing API key, it falls back to `templateExplain()` — a
     deterministic string builder that still cites the same grounding details (nearest deploy/scaling
     event, dominant log pattern), so the UI never shows a blank or generic explanation.

4. **Delivery.** The raw anomaly is persisted and broadcast over WebSocket immediately (so the UI shows
   real data right away); the explanation is attached and broadcast as a follow-up `anomaly_updated`
   message once ready, without blocking ingestion.

5. **Ask-the-dashboard chat** (`server/src/llm/chat.ts`) reuses the same idea in the other direction: it
   parses a rough time range out of the question (`timeRange.ts` — "yesterday", "at 3pm", "last hour",
   etc.), pulls matching anomalies/events/logs for that range, and asks the LLM (or falls back to a
   templated summary) to answer using only that retrieved data.

## The three seeded demo scenarios

Injected into the seeded history (and periodically re-triggered during the live stream) by
`server/src/generator/syntheticData.ts`:

1. **Deploy-triggered error spike** — a `deploy` event, then `error_rate` jumps ~8x for 10 minutes with
   correlated `AuthMiddleware` error logs. Detected as a `spike`.
2. **Memory-leak drift** — `memory` climbs ~45% over 3 hours with no corresponding event. Detected as
   `drift`.
3. **Traffic-surge latency spike** — `throughput` triples, `latency_p95`/`p99` follow ~90s later and
   cross their SLA thresholds, with a delayed `scaling` event. Detected as `spike` (and often
   `forecast_breach` shortly before the SLA is actually crossed).

## Deployment

### Railway

1. Connect your GitHub repo to Railway
2. Set root directory to `server`
3. Railway will auto-detect Node.js and use the included `railway.toml` configuration
4. Add environment variables (optional):
   - `OPENAI_API_KEY` - for real LLM explanations
   - `PORT` - Railway sets this automatically
   - `DEMO_MODE=true` - to enable demo mode in production

### Render

1. Connect your GitHub repo to Render
2. Use the included `render.yaml` blueprint (or manual setup):
   - **Root Directory**: `server`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Node Version**: 22.11.0 or higher
3. Add environment variables (optional):
   - `OPENAI_API_KEY` - for real LLM explanations
   - `DEMO_MODE=true` - to enable demo mode

### Vercel (Client Only)

Deploy the client to Vercel:
1. Set **Root Directory** to `client`
2. Build Command: `npm run build`
3. Output Directory: `dist`
4. Add environment variable:
   - `VITE_API_URL` - your deployed server URL (e.g., `https://your-app.up.railway.app`)

Then update `client/src/api/client.ts` to use the environment variable:
```typescript
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
```

**Important**: Railway and Render require **Node.js 22+** because this project uses `node:sqlite` (experimental built-in module). Make sure your deployment platform is configured to use Node 22.11.0 or higher.

## Known limitations / things a production version would need

- `node:sqlite` is used instead of `better-sqlite3` to avoid requiring a native C++ build toolchain on
  this machine; it's still marked experimental by Node and would want revisiting before production use.
  **Requires Node.js 22.5+** (Node 24 recommended).
- No authentication on the REST/WebSocket API — this is a local demo tool, not something to expose
  publicly as-is.
- The backfill detection pass on first startup evaluates every seeded point sequentially; this is fine
  for a 48h demo window but would need batching/indexing work for months of real history.
- Alerting is a best-effort webhook POST stub (`GET/PUT /api/alerts/config`); there's no retry/queue.
