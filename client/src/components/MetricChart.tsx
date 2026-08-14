import { useMemo } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Anomaly, EventMarker, MetricName, MetricPoint } from '../types';
import { METRIC_LABELS } from '../types';

interface MetricChartProps {
  metric: MetricName;
  points: MetricPoint[];
  anomalies: Anomaly[];
  events: EventMarker[];
}

const SEVERITY_COLOR: Record<Anomaly['severity'], string> = {
  low: '#eab308',
  medium: '#f97316',
  high: '#ef4444',
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function MetricChart({ metric, points, anomalies, events }: MetricChartProps): JSX.Element {
  const data = useMemo(() => points.map((p) => ({ ts: p.ts, value: p.value })), [points]);

  const metricAnomalies = useMemo(() => anomalies.filter((a) => a.metric === metric), [anomalies, metric]);

  const visibleEvents = useMemo(() => {
    if (data.length === 0) return [];
    const minTs = data[0].ts;
    const maxTs = data[data.length - 1].ts;
    return events.filter((e) => e.ts >= minTs && e.ts <= maxTs);
  }, [events, data]);

  // Map an anomaly timestamp to the nearest chart point's ts/value so the
  // ReferenceDot lands on the actual line rather than floating off-axis.
  function nearestPoint(ts: number): { ts: number; value: number } | null {
    if (data.length === 0) return null;
    let closest = data[0];
    let bestDiff = Math.abs(data[0].ts - ts);
    for (const point of data) {
      const diff = Math.abs(point.ts - ts);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = point;
      }
    }
    return closest;
  }

  return (
    <div className="metric-chart">
      <div className="metric-chart__header">
        <span className="metric-chart__title">{METRIC_LABELS[metric]}</span>
        {metricAnomalies.length > 0 && (
          <span className="metric-chart__badge">
            {metricAnomalies.length} {metricAnomalies.length === 1 ? 'anomaly' : 'anomalies'}
          </span>
        )}
      </div>
      <ResponsiveContainer width="100%" height={180}>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#26303d" />
          <XAxis
            dataKey="ts"
            tickFormatter={formatTime}
            stroke="#7d8a99"
            fontSize={11}
            minTickGap={40}
          />
          <YAxis stroke="#7d8a99" fontSize={11} width={40} />
          <Tooltip
            labelFormatter={(ts) => new Date(Number(ts)).toLocaleString()}
            formatter={(value: number) => [value, METRIC_LABELS[metric]]}
            contentStyle={{ background: '#161b22', border: '1px solid #30363d', fontSize: 12 }}
          />
          <Line type="monotone" dataKey="value" stroke="#58a6ff" strokeWidth={1.75} dot={false} isAnimationActive={false} />

          {visibleEvents.map((e) => (
            <ReferenceLine
              key={`event-${e.id}`}
              x={e.ts}
              stroke="#8b949e"
              strokeDasharray="4 4"
              label={{ value: e.type === 'deploy' ? 'deploy' : e.type, position: 'insideTopLeft', fontSize: 10, fill: '#8b949e' }}
            />
          ))}

          {metricAnomalies.map((a) => {
            const point = nearestPoint(a.ts);
            if (!point) return null;
            return (
              <ReferenceDot
                key={`anomaly-${a.id}`}
                x={point.ts}
                y={point.value}
                r={5}
                fill={SEVERITY_COLOR[a.severity]}
                stroke="#0d1117"
                strokeWidth={1}
              />
            );
          })}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
