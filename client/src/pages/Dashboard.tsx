import { useMemo } from 'react';
import { useDashboardData } from '../hooks/useDashboardData';
import { MetricChart } from '../components/MetricChart';
import { AnomalyFeed } from '../components/AnomalyFeed';
import { EventTimeline } from '../components/EventTimeline';
import { AskChat } from '../components/AskChat';
import { AlertBanner } from '../components/AlertBanner';
import { METRIC_NAMES } from '../types';

export function Dashboard(): JSX.Element {
  const { seriesByMetric, events, logs, anomalies, connected, loading, error } = useDashboardData();

  const eventsById = useMemo(() => new Map(events.map((e) => [e.id!, e])), [events]);
  const logsById = useMemo(() => new Map(logs.map((l) => [l.id!, l])), [logs]);

  return (
    <div className="dashboard">
      <header className="dashboard__header">
        <div>
          <h1>AI-Explained Observability Dashboard</h1>
          <p className="dashboard__subtitle">Metrics, anomalies, and plain-language explanations, correlated with deploys and events.</p>
        </div>
        <span className={`connection-indicator ${connected ? 'connection-indicator--live' : 'connection-indicator--offline'}`}>
          {connected ? 'Live' : 'Reconnecting…'}
        </span>
      </header>

      <AlertBanner anomalies={anomalies} />

      {error && <div className="error-banner">Failed to load dashboard data: {error}</div>}

      <div className="dashboard__grid">
        <section className="dashboard__charts">
          <h2>Metrics</h2>
          {loading ? (
            <p className="empty-state">Loading metric history…</p>
          ) : (
            <div className="chart-grid">
              {METRIC_NAMES.map((metric) => (
                <MetricChart key={metric} metric={metric} points={seriesByMetric[metric]} anomalies={anomalies} events={events} />
              ))}
            </div>
          )}
        </section>

        <aside className="dashboard__sidebar">
          <section className="panel">
            <h2>Anomaly Feed</h2>
            {loading ? <p className="empty-state">Loading anomalies…</p> : <AnomalyFeed anomalies={anomalies} eventsById={eventsById} logsById={logsById} />}
          </section>

          <section className="panel">
            <h2>Event Timeline</h2>
            {loading ? <p className="empty-state">Loading events…</p> : <EventTimeline events={events} />}
          </section>

          <section className="panel">
            <h2>Ask the Dashboard</h2>
            <AskChat />
          </section>
        </aside>
      </div>
    </div>
  );
}
