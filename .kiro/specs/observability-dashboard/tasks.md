# Implementation Plan

- [x] 1. Scaffold project structure
  - Created root workspace with `server/` (Node + TypeScript + Express) and `client/` (React + TypeScript + Vite) packages, plus root README and `.gitignore`.
  - Configured TypeScript, `package.json` scripts (`dev`, `build`, `test`) for both packages and a root convenience script.
  - _Requirements: 7.1_
  - _Note: storage uses Node's built-in `node:sqlite` (DatabaseSync) instead of `better-sqlite3`, since the latter requires a native C++ build toolchain not available on this machine. Functionally equivalent for this project's needs._

- [x] 2. Define shared data models and DB schema
  - [x] 2.1 Created `server/src/models/types.ts` with `MetricPoint`, `LogLine`, `EventMarker`, `Anomaly` interfaces and `MetricName` union.
  - [x] 2.2 Created SQLite schema (`server/src/db/schema.ts`) and initialized `node:sqlite` DB with `metrics`, `logs`, `events`, `anomalies` tables and indexes.
  - [x] 2.3 Implemented repository functions: insert/query for metrics, logs, events, anomalies, and `computeSeasonalBaseline`.
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3_

- [x] 3. Build the synthetic data generator
  - [x] 3.1 Implemented diurnal base-pattern generator per metric with configurable noise and injectable RNG seed (`syntheticData.ts`).
  - [x] 3.2 Implemented the three pre-baked anomaly scenarios (deploy error spike, memory leak drift, traffic surge latency spike) as composable injection functions.
  - [x] 3.3 Implemented `seedHistory()` (backfills ~48h) and `startLiveStream()` (continues emitting + periodically re-triggers scenarios) in `seed.ts`.
  - _Requirements: 1.6, 7.1, 7.2_

- [x] 4. Implement ingestion API and storage wiring
  - [x] 4.1 Added zod validation schemas for metric/log/event payloads.
  - [x] 4.2 Implemented `POST/GET /api/metrics`, `/api/logs`, `/api/events` routes backed by the repository layer.
  - [x] 4.3 Implemented WebSocket server (`/ws`) broadcasting `metric`, `log`, `event`, `anomaly`, `anomaly_updated` messages; wired generator + ingestion routes to broadcast on insert.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7_

- [x] 5. Implement anomaly detection module
  - [x] 5.1 Implemented `zScoreCheck` using seasonal baseline buckets (hour-of-day).
  - [x] 5.2 Implemented `driftCheck` (sustained-direction regression over a rolling window).
  - [x] 5.3 Implemented `forecastBreachCheck` (linear extrapolation vs. configured SLA thresholds).
  - [x] 5.4 Implemented `correlate()` to attach nearby events and clustered error logs within the correlation window.
  - [x] 5.5 Wired detector into the ingestion pipeline (`anomalyPipeline.ts`) so every new metric point is evaluated and qualifying anomalies are persisted + broadcast; added `backfillDetection()` to run detection over seeded history at startup.
  - _Requirements: 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [x] 6. Write anomaly detection tests
  - `server/src/detection/detector.test.ts`: 8 tests, fixed-seed synthetic data, asserting each of the 3 injected scenarios is flagged with the expected kind/metric (+ correlation), normal variation is not flagged, and the diurnal peak hour is not flagged. All passing.
  - _Requirements: 3.7, 7.3_

- [x] 7. Implement LLM explanation service
  - [x] 7.1 Implemented `buildContext(anomaly)` (`llm/context.ts`) assembling anomaly + related events/logs/baseline stats.
  - [x] 7.2 Implemented `templateExplain(context)` deterministic fallback generator (`llm/templateExplain.ts`), covered by 5 unit tests.
  - [x] 7.3 Implemented `explain(context)` (`llm/explain.ts`) with OpenAI call, in-memory cache keyed by anomaly signature, token-bucket rate limiting, and fallback to template on missing key/error/timeout.
  - [x] 7.4 Wired `explain()` into the pipeline so it runs after an anomaly is persisted, updating the anomaly row and broadcasting `anomaly_updated` over WS.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.8_

- [x] 8. Implement ask-the-dashboard chat
  - [x] 8.1 Implemented lightweight time-reference parsing heuristics (`llm/timeRange.ts`: "yesterday", "3pm", "last hour", etc.).
  - [x] 8.2 Implemented `POST /api/chat` (`llm/chat.ts` + `routes/chat.ts`) retrieving relevant metrics/events/logs/anomalies for the inferred range and producing an LLM (or template) grounded answer.
  - _Requirements: 4.7_

- [x] 9. Implement alerting stub
  - Implemented `GET/PUT /api/alerts/config` for severity threshold + optional webhook URL, and a best-effort webhook POST (`maybeFireAlert` in `anomalyPipeline.ts`) when a high-severity anomaly is created.
  - _Requirements: 6.1, 6.2_

- [x] 10. Build client foundation
  - [x] 10.1 Scaffolded Vite React app, API client wrapper (`api/client.ts`), and `useLiveSocket` WS hook with auto-reconnect.
  - [x] 10.2 Set up `useDashboardData` merging REST history + WS live updates into capped per-metric buffers (500 points).
  - _Requirements: 5.1_

- [x] 11. Build dashboard UI components
  - [x] 11.1 Implemented `MetricChart` (Recharts) with anomaly markers (colored by severity) and event reference lines overlaid.
  - [x] 11.2 Implemented `AnomalyFeed` with severity badges, explanation text (with "auto-generated" tag for fallback explanations), and expandable related events/logs; pending/loading state shown when explanation not yet ready.
  - [x] 11.3 Implemented `EventTimeline` listing deploy/config/scaling events.
  - [x] 11.4 Implemented `AskChat` chat panel with loading/error states.
  - [x] 11.5 Implemented `AlertBanner` for high-severity anomalies (dismissible, reappears for newer high-severity anomalies).
  - [x] 11.6 Composed all components into `Dashboard` page with a clean, information-dense dark-mode layout (`styles.css`).
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1_

- [x] 12. Wire end-to-end demo mode and verify
  - Server defaults to demo mode (auto-seed + backfill detection + live stream) on startup with no config. Verified manually: server seeds, detects anomalies across all 3 scenarios (200+ anomaly records after backfill), `/api/health`, `/api/anomalies`, `/api/events`, `/api/chat` all respond correctly; client dev server proxies `/api` and `/ws` and builds/runs without errors.
  - Full test suite passes: 13/13 vitest tests (detector scenarios + template explanation grounding).
  - Both `server` and `client` production builds (`tsc`, `vite build`) succeed with zero TypeScript errors and zero npm audit vulnerabilities.
  - _Requirements: 7.1, 7.2, 7.3_

- [x] 13. Write README
  - Documented setup (install/run instructions for server + client, enabling real LLM via `OPENAI_API_KEY`), architecture diagram, the anomaly-detection-to-LLM-explanation pipeline end-to-end, the three seeded scenarios, and known limitations.
  - _Requirements: (deliverable)_
