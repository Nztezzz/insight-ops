import { useCallback, useEffect, useRef, useState } from 'react';
import { getAnomalies, getEventRange, getLogRange, getMetricRange } from '../api/client';
import { useLiveSocket } from './useLiveSocket';
import { METRIC_NAMES, type Anomaly, type EventMarker, type LogLine, type MetricName, type MetricPoint } from '../types';

const MAX_POINTS_PER_METRIC = 500;
const HISTORY_WINDOW_MS = 60 * 60_000; // last 1h of history on load

export interface DashboardState {
  seriesByMetric: Record<MetricName, MetricPoint[]>;
  events: EventMarker[];
  logs: LogLine[];
  anomalies: Anomaly[];
  connected: boolean;
  loading: boolean;
  error: string | null;
}

function emptySeries(): Record<MetricName, MetricPoint[]> {
  const result = {} as Record<MetricName, MetricPoint[]>;
  for (const m of METRIC_NAMES) result[m] = [];
  return result;
}

function appendCapped(points: MetricPoint[], point: MetricPoint): MetricPoint[] {
  const next = [...points, point];
  if (next.length > MAX_POINTS_PER_METRIC) next.splice(0, next.length - MAX_POINTS_PER_METRIC);
  return next;
}

/**
 * Loads recent REST history on mount, then keeps everything fresh via the
 * live WebSocket feed. This is the single source of truth the dashboard UI
 * reads from (Requirement 5.1, 5.2, 5.3, 5.4).
 */
export function useDashboardData(): DashboardState {
  const [seriesByMetric, setSeriesByMetric] = useState<Record<MetricName, MetricPoint[]>>(emptySeries);
  const [events, setEvents] = useState<EventMarker[]>([]);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const seenAnomalyIds = useRef<Set<number>>(new Set());
  const seenEventIds = useRef<Set<number>>(new Set());
  const seenLogIds = useRef<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;

    async function loadHistory(): Promise<void> {
      try {
        setLoading(true);
        setError(null);
        const now = Date.now();
        const from = now - HISTORY_WINDOW_MS;

        const [metricResults, eventResult, logResult, anomalyResult] = await Promise.all([
          Promise.all(METRIC_NAMES.map((m) => getMetricRange(m, from, now))),
          getEventRange(from, now),
          getLogRange(from, now),
          getAnomalies({ from, to: now, limit: 200 }),
        ]);

        if (cancelled) return;

        const next = emptySeries();
        METRIC_NAMES.forEach((m, i) => {
          next[m] = metricResults[i].slice(-MAX_POINTS_PER_METRIC);
        });
        setSeriesByMetric(next);
        setEvents(eventResult);
        eventResult.forEach((e) => e.id !== undefined && seenEventIds.current.add(e.id));
        setLogs(logResult);
        logResult.forEach((l) => l.id !== undefined && seenLogIds.current.add(l.id));
        setAnomalies(anomalyResult.sort((a, b) => b.ts - a.ts));
        anomalyResult.forEach((a) => a.id !== undefined && seenAnomalyIds.current.add(a.id));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load dashboard data');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadHistory();
    return () => {
      cancelled = true;
    };
  }, []);

  const onMetric = useCallback((point: MetricPoint) => {
    setSeriesByMetric((prev) => ({ ...prev, [point.metric]: appendCapped(prev[point.metric] ?? [], point) }));
  }, []);

  const onEvent = useCallback((event: EventMarker) => {
    if (event.id !== undefined) {
      if (seenEventIds.current.has(event.id)) return;
      seenEventIds.current.add(event.id);
    }
    setEvents((prev) => [...prev, event]);
  }, []);

  const onLog = useCallback((log: LogLine) => {
    if (log.id !== undefined) {
      if (seenLogIds.current.has(log.id)) return;
      seenLogIds.current.add(log.id);
    }
    setLogs((prev) => {
      const next = [...prev, log];
      if (next.length > MAX_POINTS_PER_METRIC) next.splice(0, next.length - MAX_POINTS_PER_METRIC);
      return next;
    });
  }, []);

  const onAnomaly = useCallback((anomaly: Anomaly) => {
    if (anomaly.id !== undefined) {
      if (seenAnomalyIds.current.has(anomaly.id)) return;
      seenAnomalyIds.current.add(anomaly.id);
    }
    setAnomalies((prev) => [anomaly, ...prev]);
  }, []);

  const onAnomalyUpdated = useCallback((updated: Anomaly) => {
    setAnomalies((prev) => prev.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)));
  }, []);

  useLiveSocket({
    onMetric,
    onEvent,
    onLog,
    onAnomaly,
    onAnomalyUpdated,
    onConnectionChange: setConnected,
  });

  return { seriesByMetric, events, logs, anomalies, connected, loading, error };
}
