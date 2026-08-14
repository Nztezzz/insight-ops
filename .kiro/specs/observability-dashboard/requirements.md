# Requirements Document

## Introduction

The AI-Explained Observability Dashboard is a full-stack application that ingests system metrics, logs, and operational events, detects anomalies using explainable statistical/ML methods, and uses an LLM to translate detected anomalies into plain-language, grounded explanations that correlate the anomaly with likely causes (deploys, config changes, traffic surges). The system ships with a synthetic data generator so the entire pipeline can be demoed end-to-end without any live production infrastructure.

## Requirements

### Requirement 1: Data Ingestion

**User Story:** As an engineer, I want to send metrics, logs, and events into the system through a simple API, so that the dashboard has real-time data to analyze without depending on a specific external monitoring vendor.

#### Acceptance Criteria

1. WHEN a client sends a POST request with a metric data point (name, value, timestamp, optional tags) THEN the system SHALL persist it and make it queryable by time range within 1 second.
2. WHEN a client sends a POST request with one or more log lines (timestamp, level, message, optional structured fields, source) THEN the system SHALL persist each log line and make it queryable by time range.
3. WHEN a client sends a POST request with an event marker (type such as deploy/config-change/feature-flag/scaling, timestamp, title, metadata) THEN the system SHALL persist the event and make it retrievable by time range.
4. WHEN a client connects via WebSocket THEN the system SHALL push newly ingested metrics, anomalies, and events to the client in near real-time (within a few seconds).
5. IF the ingestion payload is malformed or missing required fields THEN the system SHALL reject it with a 400 response and a descriptive error message, without crashing the server.
6. WHEN no external data source is configured THEN the system SHALL default to a synthetic data generator that seeds realistic metric streams, log lines, and events, including pre-baked anomaly scenarios, so the dashboard is demoable out of the box.
7. WHEN designing the ingestion layer THEN the system SHALL keep metric/log/event schemas source-agnostic so a future adapter (Prometheus, CloudWatch, Datadog export, log files) could populate the same storage without changing downstream consumers.

### Requirement 2: Storage & Time-Series Handling

**User Story:** As a developer extending the system, I want metrics, logs, and events stored in an efficient, queryable way, so that anomaly detection and correlation queries stay fast as history grows.

#### Acceptance Criteria

1. WHEN metrics are stored THEN the system SHALL use a schema optimized for time-range queries (indexed by metric name and timestamp).
2. WHEN logs and events are stored THEN the system SHALL keep them in separate tables/collections from metrics but queryable by an overlapping time range so they can be joined against a detected anomaly window.
3. WHEN a rolling baseline is needed for a metric THEN the system SHALL be able to compute historical statistics (mean/stddev or percentile bands) grouped by hour-of-day and day-of-week from retained history.
4. WHEN the retention period is exceeded THEN the system MAY prune old raw data while preserving enough aggregated history to support baseline computation (best-effort, not required for MVP demo scope).

### Requirement 3: ML Anomaly Detection & Prediction

**User Story:** As an engineer, I want the system to automatically flag abnormal metric behavior using explainable methods, so that I don't have to manually eyeball every chart for spikes, drops, or drift.

#### Acceptance Criteria

1. WHEN a new metric data point arrives THEN the system SHALL evaluate it against a seasonality-aware rolling baseline (hour-of-day/day-of-week bucketed mean and standard deviation) using a z-score style method.
2. IF a metric value's deviation from baseline exceeds a configurable threshold THEN the system SHALL record a structured anomaly with metric name, timestamp, severity, expected value, actual value, and deviation score.
3. WHEN a metric drifts steadily away from its baseline over a sustained window (e.g., N consecutive buckets trending in one direction) THEN the system SHALL flag it as a "drift" anomaly distinct from a sudden spike/drop.
4. WHEN a metric follows expected daily/weekly seasonal patterns THEN the system SHALL NOT flag the expected seasonal peak/trough as an anomaly.
5. WHEN sufficient recent trend data exists for a metric with a defined threshold (e.g., latency SLA) THEN the system SHALL provide a lightweight forecast estimating whether/when the metric is likely to breach that threshold within a short horizon (e.g., ~10 minutes), and surface this as an early-warning signal.
6. WHEN an anomaly is detected THEN the system SHALL search a configurable correlation window (e.g., +/- 5-10 minutes) around the anomaly timestamp for nearby events and log error clusters, and attach references to them on the anomaly record.
7. WHEN anomaly detection logic runs against seeded synthetic scenarios (deploy-triggered error spike, memory-leak drift, traffic-surge latency spike) THEN it SHALL correctly flag each injected anomaly and SHALL NOT flag normal baseline variation as anomalous.

### Requirement 4: LLM Explanation Layer

**User Story:** As an engineer investigating an incident, I want a plain-language explanation of each anomaly grounded in the actual surrounding data, so that I can understand likely root cause without manually cross-referencing charts, logs, and deploy history.

#### Acceptance Criteria

1. WHEN an anomaly is detected THEN the system SHALL assemble a context bundle consisting of the anomaly's structured details, nearby events within the correlation window, and relevant log excerpts/error clusters in that window.
2. WHEN the context bundle is ready THEN the system SHALL send it to an LLM and request a short, plain-language explanation and a suggested root cause / next step.
3. WHEN the LLM generates an explanation THEN it SHALL reference specific grounding details present in the context (e.g., deploy ID, timestamp, log pattern) rather than generic statements.
4. IF the LLM call fails or times out THEN the system SHALL degrade gracefully by showing the raw anomaly data in the UI instead of blocking or erroring out.
5. WHEN an anomaly has already been explained THEN the system SHALL cache the explanation and reuse it rather than re-calling the LLM for the same anomaly.
6. WHEN LLM calls are made THEN the system SHALL apply basic rate-limiting to avoid excessive repeated calls.
7. WHEN a user submits a natural-language question (e.g., "why did latency spike yesterday at 3pm?") through the ask-the-dashboard interface THEN the system SHALL retrieve relevant stored metrics/logs/events for the referenced time range and produce an answer grounded in that retrieved data.
8. IF no LLM API key/credentials are configured THEN the system SHALL fall back to a rule-based/templated explanation generator so the app remains functional without external API dependencies.

### Requirement 5: Dashboard UI

**User Story:** As an engineer, I want a clear, information-dense dashboard showing metrics, anomalies, and events together, so that I can quickly assess system health and investigate issues.

#### Acceptance Criteria

1. WHEN the dashboard loads THEN it SHALL display real-time (or near-real-time, within a few seconds of new data) charts for key metrics (CPU%, memory, latency p50/p95/p99, error rate, throughput).
2. WHEN an anomaly is detected on a metric THEN the corresponding chart SHALL display a visual marker at the anomaly's timestamp.
3. WHEN the dashboard loads THEN it SHALL display a feed/timeline of detected anomalies, each showing metric, severity, time, plain-language explanation, and links to related events/logs.
4. WHEN the dashboard loads THEN it SHALL display deploy/event markers on a timeline alongside the metric charts.
5. WHEN a user types a question into the ask-the-dashboard chat box THEN the system SHALL display the LLM-grounded (or fallback) answer in the chat UI.
6. WHEN the UI is rendered THEN it SHALL prioritize clarity and information density (clean layout, readable charts, minimal decoration) suitable for engineers monitoring the system.
7. IF a backend call fails (data fetch, LLM explanation, chat query) THEN the UI SHALL show a clear loading/error state rather than a blank or broken view.

### Requirement 6: Alerting (Nice-to-Have)

**User Story:** As an engineer, I want to be notified in-app when a severe anomaly occurs, so that I can respond quickly without constantly watching the dashboard.

#### Acceptance Criteria

1. WHEN an anomaly's severity meets or exceeds a configurable threshold THEN the system SHALL display an in-app banner/notification.
2. WHERE a webhook/Slack URL is configured THEN the system SHOULD attempt to POST a notification stub to that URL (bonus, best-effort).

### Requirement 7: Demo Mode & Testability

**User Story:** As someone evaluating this project, I want to run it locally and see a fully working demo without connecting any real infrastructure, so that I can verify the whole pipeline works end-to-end.

#### Acceptance Criteria

1. WHEN the application starts with no configuration overrides THEN it SHALL default to demo/seed mode, generating realistic historical and streaming synthetic data automatically.
2. WHEN demo mode seeds data THEN it SHALL include at least three pre-baked anomaly scenarios: a deploy-triggered error spike, a memory-leak-style drift, and a traffic-surge latency spike.
3. WHEN the anomaly detection module is tested THEN automated tests SHALL verify it flags each injected synthetic anomaly and does not flag normal baseline variation.
