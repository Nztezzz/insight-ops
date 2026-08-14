import { describe, it, expect } from 'vitest';
import { templateExplain } from './templateExplain.js';
import type { AnomalyContext } from './context.js';
import type { Anomaly, EventMarker, LogLine, BaselineStats } from '../models/types.js';

function makeContext(overrides: Partial<AnomalyContext> = {}): AnomalyContext {
  const anomaly: Anomaly = {
    id: 1,
    metric: 'error_rate',
    kind: 'spike',
    ts: new Date('2026-08-05T14:12:00Z').getTime(),
    severity: 'high',
    expected: 0.6,
    actual: 8.2,
    deviation: 7.1,
    relatedEventIds: [10],
    relatedLogIds: [20, 21],
  };
  const events: EventMarker[] = [
    {
      id: 10,
      ts: new Date('2026-08-05T14:10:00Z').getTime(),
      type: 'deploy',
      title: 'Deploy deploy-482: auth middleware update',
      metadata: { deployId: 'deploy-482' },
    },
  ];
  const logExcerpts: LogLine[] = [
    {
      id: 20,
      ts: new Date('2026-08-05T14:12:30Z').getTime(),
      level: 'error',
      message: 'AuthMiddleware: failed to validate token - NullPointerException at TokenValidator.verify',
      source: 'api-gateway',
    },
  ];
  const baseline: BaselineStats = { metric: 'error_rate', hourOfDay: 14, mean: 0.6, stddev: 0.2, sampleCount: 20 };

  return { anomaly, events, logExcerpts, baseline, ...overrides };
}

describe('templateExplain', () => {
  it('grounds a spike explanation in the nearby deploy event and log pattern', () => {
    const context = makeContext();
    const result = templateExplain(context);

    expect(result.explanation).toContain('8.2');
    expect(result.explanation).toContain('Deploy deploy-482');
    expect(result.suggestedCause).toContain('deploy-482');
    expect(result.suggestedCause.toLowerCase()).toContain('authmiddleware');
  });

  it('falls back to a log-pattern-based cause when no event is nearby', () => {
    const context = makeContext({ events: [] });
    const result = templateExplain(context);

    expect(result.explanation).toContain('8.2');
    expect(result.suggestedCause.toLowerCase()).toContain('authmiddleware');
  });

  it('flags no correlation when neither events nor logs are nearby', () => {
    const context = makeContext({ events: [], logExcerpts: [] });
    const result = templateExplain(context);

    expect(result.suggestedCause).toMatch(/no correlated/i);
  });

  it('produces a drift-specific explanation mentioning sustained drift', () => {
    const context = makeContext({
      anomaly: {
        id: 2,
        metric: 'memory',
        kind: 'drift',
        ts: new Date('2026-08-05T09:00:00Z').getTime(),
        severity: 'medium',
        expected: 45,
        actual: 78,
        deviation: 5.5,
        relatedEventIds: [],
        relatedLogIds: [],
      },
      events: [],
      logExcerpts: [],
    });
    const result = templateExplain(context);
    expect(result.explanation.toLowerCase()).toContain('drift');
    expect(result.explanation).toContain('78');
  });

  it('produces a forecast_breach explanation citing the ETA', () => {
    const context = makeContext({
      anomaly: {
        id: 3,
        metric: 'latency_p95',
        kind: 'forecast_breach',
        ts: new Date('2026-08-05T09:00:00Z').getTime(),
        severity: 'medium',
        expected: 500,
        actual: 420,
        deviation: 30,
        relatedEventIds: [],
        relatedLogIds: [],
        meta: { etaMs: 6 * 60_000 },
      },
      events: [],
      logExcerpts: [],
    });
    const result = templateExplain(context);
    expect(result.explanation).toContain('500');
    expect(result.explanation).toMatch(/6 min/);
  });
});
