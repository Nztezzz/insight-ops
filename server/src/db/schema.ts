import type { DatabaseSync } from 'node:sqlite';

/**
 * Creates all tables/indexes if they don't already exist.
 * Metrics/logs/events are stored in separate tables (Requirement 2.2) but
 * all indexed by timestamp so they can be joined by time range.
 */
export function initSchema(db: DatabaseSync): void {
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      metric TEXT NOT NULL,
      value REAL NOT NULL,
      ts INTEGER NOT NULL,
      tags_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_metrics_metric_ts ON metrics(metric, ts);

    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      source TEXT,
      fields_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts);

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      metadata_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

    CREATE TABLE IF NOT EXISTS anomalies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      metric TEXT NOT NULL,
      kind TEXT NOT NULL,
      ts INTEGER NOT NULL,
      severity TEXT NOT NULL,
      expected REAL NOT NULL,
      actual REAL NOT NULL,
      deviation REAL NOT NULL,
      related_event_ids TEXT NOT NULL DEFAULT '[]',
      related_log_ids TEXT NOT NULL DEFAULT '[]',
      explanation TEXT,
      suggested_cause TEXT,
      explained_at INTEGER,
      explanation_source TEXT,
      meta_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_anomalies_metric_ts ON anomalies(metric, ts);

    CREATE TABLE IF NOT EXISTS alert_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      severity_threshold TEXT NOT NULL DEFAULT 'high',
      webhook_url TEXT
    );
  `);

  db.prepare(
    `INSERT OR IGNORE INTO alert_config (id, severity_threshold, webhook_url) VALUES (1, 'high', NULL)`
  ).run();
}
