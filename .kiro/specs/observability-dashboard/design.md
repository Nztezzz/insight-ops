# Design Document

## Overview

The system is a full-stack TypeScript application split into a `server` (Node.js/Express + WebSocket + SQLite) and a `client` (React + Vite + Recharts). It runs in **demo mode by default**: on startup, the server seeds a SQLite database with several hours of synthetic history containing three pre-baked anomaly scenarios, then continues streaming synthetic live data. Real ingestion endpoints exist alongside the generator, so real data sources could later replace or supplement the generator without changing storage, detection, or UI code.

Stack choice rationale: Node/TypeScript end-to-end avoids a polyglot split (no separate Python ML service) while still supporting explainable statistical anomaly detection (z-score/seasonal baselines, linear-regression forecasting) without heavyweight ML dependencies. SQLite (via `better-sqlite3`) gives a zero-infra, file-based time-series-capable store that's trivial to run and inspect, satisfying "lightweight store with efficient range queries."

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                            client (React)                        │
│  MetricChart(s) │ AnomalyFeed │ EventTimeline │ AskChat │ AlertBar│
│         WebSocket client  +  REST fetch (axios/fetch)            │
└───────────────────────────┬───────────────────────────────────────┘
                            │ HTTP + WS
┌───────────────────────────▼───────────────────────────────────────┐
│                         server (Express)                          │
│  routes: /api/metrics /api/logs /api/events /api/anomalies        │
│          /api/chat  /api/alerts/config                            │
│  WebSocket server: broadcasts new metric points + new anomalies   │
│                                                                     │
│  ┌───────────────┐   ┌────────────────────┐   ┌─────────────────┐ │
│  │ SyntheticData  │→ │ Ingestion/Storage   │→ │ Anomaly Detector │ │
│  │ Generator      │  │ Layer (SQLite)      │  │ (per-metric)     │ │
│  └───────────────┘   └─────────┬───────────┘   └────────┬────────┘ │
│                                 │                        │          │
│                                 │                 ┌──────▼───────┐  │
│                                 └────────────────▶│ LLM Explainer │  │
│                                                    │ (+ cache)    │  │
│                                                    └──────┬───────┘  │
│                                                           │          │
│                                              anomalies table updated │
└─────────────────────────────────────────────────────────────────────┘
```

Data flow for the core pipeline (Requirement 3 & 4):
1. Generator (or real client) emits a metric point → stored in `metrics` table → broadcast over WS.
2. On each new point, the Detector recomputes the seasonal baseline bucket for that metric and evaluates z-score, sustained drift, and forecast-breach checks.
3. If flagged, an `anomalies` row is inserted (metric, ts, severity, expected, actual, kind, deviation) and the Detector queries `events` and `logs` within a correlation window (±10 min) for context.
4. The anomaly + context bundle is handed to the Explainer, which checks a cache (keyed by anomaly signature), and if missed, calls the LLM (or template fallback if no API key / on failure) to produce `explanation` + `suggestedCause`, then updates the anomaly row.
5. The updated anomaly is broadcast over WS to the client, which renders it in the feed and as a chart marker.

## Components and Interfaces

### 1. Data Models (`server/src/models/types.ts`)

```ts
type MetricName = 'cpu' | 'memory' | 'latency_p50' | 'latency_p95' | 'latency_p99' | 'error_rate' | 'throughput';

interface MetricPoint { id?: number; metric: MetricName; value: number; ts: number; tags?: Record<string,string>; }
interface LogLine { id?: number; ts: number; level: 'debug'|'info'|'warn'|'error'; message: string; source?: string; fields?: Record<string, unknown>; }
interface EventMarker { id?: number; ts: number; type: 'deploy'|'config_change'|'feature_flag'|'scaling'|'other'; title: string; metadata?: Record<string, unknown>; }
interface Anomaly {
  id?: number; metric: MetricName; ts: number; kind: 'spike'|'drop'|'drift'|'forecast_breach';
  severity: 'low'|'medium'|'high'; expected: number; actual: number; deviation: number;
  relatedEventIds: number[]; relatedLogIds: number[];
  explanation?: string; suggestedCause?: string; explainedAt?: number; explanationSource?: 'llm'|'fallback';
}
```

### 2. Storage Layer (`server/src/db/`)

- SQLite file `data/observability.db`, created via `better-sqlite3`.
- Tables: `metrics(id, metric, value, ts, tags_json)`, indexed on `(metric, ts)`; `logs(id, ts, level, message, source, fields_json)` indexed on `ts`; `events(id, ts, type, title, metadata_json)` indexed on `ts`; `anomalies(id, metric, ts, kind, severity, expected, actual, deviation, related_event_ids, related_log_ids, explanation, suggested_cause, explained_at, explanation_source)` indexed on `(metric, ts)`.
- Repository functions: `insertMetric`, `queryMetricRange(metric, from, to)`, `insertLog`, `queryLogRange(from, to)`, `insertEvent`, `queryEventRange(from, to)`, `insertAnomaly`, `updateAnomalyExplanation`, `queryAnomalies(filter)`, `computeSeasonalBaseline(metric, ts)`.
- Baseline computation: bucket by `hourOfDay` (0-23); average + stddev of historical values in that bucket (last N days) gives the seasonal baseline used by the detector. This satisfies Requirement 2.3 without a separate aggregation job — computed on demand with a capped lookback query, memoized briefly per metric.

### 3. Synthetic Data Generator (`server/src/generator/`)

- `seedHistory()`: generates ~48 hours of backdated data per metric at 1-point/minute resolution with a diurnal sine-wave pattern + noise, then injects three scenarios at fixed offsets:
  - **Deploy error spike**: an `event` (type `deploy`, id `deploy-482`) followed within 2 minutes by an `error_rate` spike to 8x baseline for ~10 minutes, plus correlated `error` log lines mentioning "AuthMiddleware".
  - **Memory leak drift**: `memory` metric increases quasi-linearly over ~3 hours without recovering, well beyond normal variance, no corresponding event (simulates an organic leak).
  - **Traffic surge latency spike**: `throughput` metric ramps up sharply, `latency_p95`/`p99` follow shortly after crossing a defined SLA threshold, with an `event` of type `scaling` added shortly after as the (delayed) mitigation.
- `startLiveStream()`: continues emitting one point per metric every ~2s (configurable) after seeding, looping in a similar diurnal pattern with occasional randomized minor noise, so the "real-time" demo keeps moving. A timer-based scheduler re-triggers one of the three scenario types at a random future point every ~10-15 minutes of demo runtime so anomalies keep appearing during a live demo session.
- Pure functions with an injectable RNG seed for deterministic unit tests.

### 4. Ingestion API (`server/src/routes/ingest.ts`)

- `POST /api/metrics` — body: `MetricPoint | MetricPoint[]`, validated (zod), inserted, broadcast on WS `metric` channel, passed to detector.
- `POST /api/logs` — body: `LogLine | LogLine[]`, validated, inserted.
- `POST /api/events` — body: `EventMarker`, validated, inserted, broadcast on WS `event` channel.
- `GET /api/metrics?metric=&from=&to=` , `GET /api/logs?from=&to=`, `GET /api/events?from=&to=` for range reads used by the UI and by the LLM context assembler.
- `GET /api/anomalies?from=&to=&metric=` for the anomaly feed.
- WebSocket endpoint `/ws`: on connect, no history push (client fetches via REST first); server pushes `{type: 'metric'|'anomaly'|'event', payload}` messages as they occur.

### 5. Anomaly Detector (`server/src/detection/`)

Explainable, rule-based (no black-box ML) per Requirement 3:
- `zScoreCheck(metric, point, baseline)`: flags `spike`/`drop` when `|value - mean| > threshold * stddev` (threshold configurable per metric, default 3). Uses seasonal baseline (hour-of-day bucket) so expected diurnal peaks aren't flagged (Requirement 3.4).
- `driftCheck(metric, recentWindow)`: linear regression slope over the last N buckets (e.g., 30 points); flags `drift` if slope sustained beyond a per-metric threshold across the whole window (monotonic direction, R² above a minimum) even if no single point crosses the z-score threshold.
- `forecastBreachCheck(metric, recentWindow, slaThreshold)`: simple linear extrapolation from recent slope; if projected value crosses the configured SLA threshold within the forecast horizon (default 10 min), emits a `forecast_breach` anomaly with the projected breach time as metadata (Requirement 3.5). Only applies to metrics with a defined threshold (e.g., `latency_p95`, `error_rate`).
- `correlate(anomaly)`: queries events and logs within ±`CORRELATION_WINDOW_MS` (default 10 min) of the anomaly timestamp; logs are matched for `level = error/warn` and simple keyword clustering (grouping by normalized message prefix) to surface the dominant error pattern.
- Runs synchronously on each ingested point (cheap arithmetic, no external calls), so latency stays low.
- Severity assigned from deviation magnitude / slope steepness: low/medium/high thresholds configurable.

### 6. LLM Explanation Service (`server/src/llm/`)

- `buildContext(anomaly)`: assembles `{ anomaly, events, logExcerpts, baselineStats }` from the correlation step.
- `explain(context)`:
  - Cache key = hash of `metric + kind + roundedTs(bucket) + relatedEventIds`. In-memory `Map` cache (+ persisted `explanation` column doubles as cache across restarts) — satisfies "don't re-explain the same anomaly repeatedly."
  - If `OPENAI_API_KEY` present: call OpenAI Chat Completions with a system prompt instructing grounded, concise (2-4 sentence) explanations citing specific IDs/timestamps/log patterns from the context, plus a "suggested next step." Simple token-bucket rate limiter (e.g., max 1 call/sec, burst 5) guards repeated calls.
  - If no key, call fails, or times out (5s): fallback to `templateExplain(context)` — a deterministic string builder using the same context fields (e.g., "Error rate hit {actual}% (baseline {expected}%) at {time}, ~{gap} after deploy {eventTitle}. Likely cause: recent deploy. Suggested step: check {logPattern} errors and consider rollback."). This satisfies graceful degradation (Req 4.4, 4.8) without ever leaving the anomaly unexplained.
- `askDashboard(question)`: parses a rough time reference from the question (natural language date/time extraction, e.g. via a small regex/heuristic set for "yesterday", "3pm", "last hour"), pulls metrics/events/logs/anomalies for the inferred range, and sends them + the question to the LLM (or a template fallback that just lists matching anomalies/events if LLM unavailable) to produce a grounded answer.

### 7. REST endpoints for chat & alerts

- `POST /api/chat` — body `{ question: string }` → `{ answer: string, groundedOn: {...} }`.
- `GET /api/alerts/config` / `PUT /api/alerts/config` — get/set severity threshold and optional webhook URL (stub: best-effort `fetch` POST to the configured URL when a `high` severity anomaly is created).

### 8. Client (`client/src/`)

- `api/client.ts`: REST wrapper + WS hook (`useLiveSocket`).
- `components/MetricChart.tsx`: Recharts `LineChart` per metric, with `ReferenceDot`/`ReferenceLine` overlays for anomalies and events in view.
- `components/AnomalyFeed.tsx`: scrollable list, newest first, severity badge, explanation text, "view context" expand (shows related events/logs), loading skeleton while explanation pending, error state if explanation missing (still shows raw anomaly fields per Req 5.7/4.4).
- `components/EventTimeline.tsx`: horizontal timeline strip synced to the same time axis as charts.
- `components/AskChat.tsx`: simple chat panel, POSTs to `/api/chat`, shows loading/error states.
- `components/AlertBanner.tsx`: shows when a `high` severity anomaly arrives via WS; dismissible.
- `pages/Dashboard.tsx`: composes the above in a grid layout (charts top, feed + timeline + chat in side panels).
- State: React Query (or simple hooks + context) for REST data + a WS-driven store (Zustand or context) for live updates appended to in-memory series (capped length, e.g. last 500 points per metric, matching demo scope).

## Data Models

Covered above in section 1; SQLite DDL mirrors those TS interfaces 1:1 with `_json` TEXT columns for nested objects (tags, metadata, fields) and `related_event_ids`/`related_log_ids` stored as JSON arrays of ints.

## Error Handling

- All routes wrapped in try/catch → structured `{ error: string }` JSON with appropriate status (400 validation via zod `safeParse`, 500 unexpected).
- LLM failures never throw to the caller path that creates the anomaly; `explain()` internally catches and falls back, always resolving with *some* explanation.
- WebSocket send failures (client disconnected) are caught and ignored per-client; one client's failure doesn't affect broadcast to others.
- Client-side: React Query-style `isLoading`/`isError` states surfaced as explicit UI states (spinner / inline error banner), never a blank screen.

## Testing Strategy

- Unit tests (Vitest) for the detection module against the synthetic generator's fixed-seed output:
  - Assert each of the 3 injected scenarios produces at least one anomaly of the expected `kind`/`metric` within the expected time window.
  - Assert normal baseline noise (no injected scenario) over a comparable window produces zero anomalies, to guard against over-flagging.
  - Assert seasonal diurnal peaks (generator's normal sine-wave peak hour) are not flagged.
- Unit tests for `buildContext`/template fallback: given a fixed anomaly + fake events/logs, assert the produced string contains the grounding details (event id, timestamp, log keyword) — this is checked on the deterministic fallback path so tests don't depend on a live LLM call.
- These tests double as the "verification" step in the build process (Requirement 7.3).
