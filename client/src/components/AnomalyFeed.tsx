import { useState } from 'react';
import type { Anomaly, EventMarker, LogLine } from '../types';
import { METRIC_LABELS } from '../types';

interface AnomalyFeedProps {
  anomalies: Anomaly[];
  eventsById: Map<number, EventMarker>;
  logsById: Map<number, LogLine>;
}

const SEVERITY_CLASS: Record<Anomaly['severity'], string> = {
  low: 'badge badge--low',
  medium: 'badge badge--medium',
  high: 'badge badge--high',
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function AnomalyRow({ anomaly, eventsById, logsById }: { anomaly: Anomaly; eventsById: Map<number, EventMarker>; logsById: Map<number, LogLine> }): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const relatedEvents = anomaly.relatedEventIds.map((id) => eventsById.get(id)).filter(Boolean) as EventMarker[];
  const relatedLogs = anomaly.relatedLogIds.map((id) => logsById.get(id)).filter(Boolean) as LogLine[];
  const hasContext = relatedEvents.length > 0 || relatedLogs.length > 0;

  return (
    <li className="anomaly-row">
      <div className="anomaly-row__top">
        <span className={SEVERITY_CLASS[anomaly.severity]}>{anomaly.severity}</span>
        <span className="anomaly-row__metric">{METRIC_LABELS[anomaly.metric]}</span>
        <span className="anomaly-row__kind">{anomaly.kind.replace('_', ' ')}</span>
        <span className="anomaly-row__time">{formatTime(anomaly.ts)}</span>
      </div>

      <div className="anomaly-row__body">
        {anomaly.explanation ? (
          <p className="anomaly-row__explanation">
            {anomaly.explanation}
            {anomaly.explanationSource === 'fallback' && (
              <span className="anomaly-row__source" title="LLM unavailable; showing a rule-based explanation.">
                {' '}
                (auto-generated)
              </span>
            )}
          </p>
        ) : (
          <p className="anomaly-row__explanation anomaly-row__explanation--pending">
            Expected {anomaly.expected}, got {anomaly.actual}. Generating explanation…
          </p>
        )}
        {anomaly.suggestedCause && <p className="anomaly-row__cause">Suggested cause: {anomaly.suggestedCause}</p>}
      </div>

      {hasContext && (
        <button className="anomaly-row__toggle" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Hide context' : `View context (${relatedEvents.length + relatedLogs.length})`}
        </button>
      )}

      {expanded && (
        <div className="anomaly-row__context">
          {relatedEvents.map((e) => (
            <div key={`event-${e.id}`} className="context-item context-item--event">
              <span className="context-item__tag">{e.type}</span> {e.title} · {formatTime(e.ts)}
            </div>
          ))}
          {relatedLogs.map((l) => (
            <div key={`log-${l.id}`} className="context-item context-item--log">
              <span className="context-item__tag">{l.level}</span> {l.message}
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

export function AnomalyFeed({ anomalies, eventsById, logsById }: AnomalyFeedProps): JSX.Element {
  if (anomalies.length === 0) {
    return <p className="empty-state">No anomalies detected yet.</p>;
  }

  return (
    <ul className="anomaly-feed">
      {anomalies.map((a) => (
        <AnomalyRow key={a.id} anomaly={a} eventsById={eventsById} logsById={logsById} />
      ))}
    </ul>
  );
}
