import { useState } from 'react';
import type { Anomaly } from '../types';
import { METRIC_LABELS } from '../types';

interface AlertBannerProps {
  anomalies: Anomaly[];
}

/**
 * Shows a dismissible in-app banner for the most recent high-severity
 * anomaly (Requirement 6.1). Dismissal is tracked by anomaly id, so if a
 * newer high-severity anomaly arrives after the current one was dismissed,
 * the banner reappears for the new one.
 */
export function AlertBanner({ anomalies }: AlertBannerProps): JSX.Element | null {
  const latestHigh = anomalies.find((a) => a.severity === 'high');
  const [dismissedId, setDismissedId] = useState<number | undefined>(undefined);

  if (!latestHigh || latestHigh.id === dismissedId) return null;

  return (
    <div className="alert-banner">
      <span className="alert-banner__icon">⚠</span>
      <span className="alert-banner__text">
        High severity anomaly on <strong>{METRIC_LABELS[latestHigh.metric]}</strong>: expected {latestHigh.expected}, got{' '}
        {latestHigh.actual} at {new Date(latestHigh.ts).toLocaleTimeString()}.
        {latestHigh.explanation ? ` ${latestHigh.explanation}` : ''}
      </span>
      <button className="alert-banner__dismiss" onClick={() => setDismissedId(latestHigh.id)}>
        Dismiss
      </button>
    </div>
  );
}
