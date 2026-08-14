import type { AnomalyContext } from './context.js';

export interface ExplanationResult {
  explanation: string;
  suggestedCause: string;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    day: 'numeric',
  });
}

function dominantLogPattern(logExcerpts: AnomalyContext['logExcerpts']): string | null {
  if (logExcerpts.length === 0) return null;
  // Group by a normalized prefix (first 40 chars, collapsing whitespace) to
  // find the most common error pattern in the window.
  const counts = new Map<string, number>();
  for (const l of logExcerpts) {
    const key = l.message.replace(/\s+/g, ' ').slice(0, 60);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: [string, number] | null = null;
  for (const entry of counts) {
    if (!best || entry[1] > best[1]) best = entry;
  }
  return best ? best[0] : null;
}

/**
 * Deterministic, template-based explanation generator used when no LLM
 * credentials are configured or the LLM call fails/times out. Still cites
 * specific grounding details from the context (Requirement 4.3, 4.4, 4.8).
 */
export function templateExplain(context: AnomalyContext): ExplanationResult {
  const { anomaly, events, logExcerpts } = context;
  const time = formatTime(anomaly.ts);
  const logPattern = dominantLogPattern(logExcerpts);
  const deployEvent = events.find((e) => e.type === 'deploy');
  const scalingEvent = events.find((e) => e.type === 'scaling');
  const nearestEvent = events[0];

  const metricLabel = anomaly.metric.replace(/_/g, ' ');

  let cause: string;
  let explanationParts: string[] = [];

  if (anomaly.kind === 'forecast_breach') {
    const etaMin = anomaly.meta?.etaMs ? Math.round(Number(anomaly.meta.etaMs) / 60_000) : null;
    explanationParts.push(
      `${metricLabel} is trending upward and is projected to cross its threshold of ${anomaly.expected}${etaMin !== null ? ` in about ${etaMin} min` : ' soon'} if the current trend continues (currently ${anomaly.actual}).`
    );
    cause = 'Sustained upward trend approaching SLA threshold; investigate recent load or resource changes.';
  } else if (anomaly.kind === 'drift') {
    explanationParts.push(
      `${metricLabel} has been steadily drifting from ${anomaly.expected} toward ${anomaly.actual} over a sustained window as of ${time}, without recovering.`
    );
    cause = deployEvent
      ? `Possible slow leak or misconfiguration introduced by ${deployEvent.title} (${time}).`
      : 'Possible resource leak (e.g. memory not being released) since no related deploy/config event was found nearby.';
  } else {
    const direction = anomaly.kind === 'spike' ? 'spiked to' : 'dropped to';
    explanationParts.push(`${metricLabel} ${direction} ${anomaly.actual} at ${time} (baseline ~${anomaly.expected}).`);

    if (deployEvent) {
      explanationParts.push(`This occurred shortly after ${deployEvent.title}.`);
      cause = `Likely caused by recent deploy "${deployEvent.title}"${logPattern ? `; logs show repeated errors matching "${logPattern}"` : ''}.`;
    } else if (scalingEvent) {
      explanationParts.push(`A scaling event ("${scalingEvent.title}") occurred nearby, suggesting a traffic surge.`);
      cause = `Likely caused by a traffic surge, partially mitigated by "${scalingEvent.title}".`;
    } else if (nearestEvent) {
      explanationParts.push(`Nearest related event: "${nearestEvent.title}" at ${formatTime(nearestEvent.ts)}.`);
      cause = `Possibly related to "${nearestEvent.title}".`;
    } else if (logPattern) {
      explanationParts.push(`Logs in this window show a recurring pattern: "${logPattern}".`);
      cause = `Likely related to the recurring log pattern "${logPattern}"; no deploy/config event found nearby.`;
    } else {
      cause = 'No correlated deploy, config change, or error pattern found nearby; investigate manually.';
    }
  }

  return {
    explanation: explanationParts.join(' '),
    suggestedCause: cause,
  };
}
