import OpenAI from 'openai';
import type { AnomalyContext } from './context.js';
import { templateExplain, type ExplanationResult } from './templateExplain.js';
import { TokenBucketRateLimiter } from './rateLimiter.js';

const OPENAI_MODEL = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
const LLM_TIMEOUT_MS = 5000;

// Max 1 call/sec sustained, burst of 5 (Requirement 4.6).
const rateLimiter = new TokenBucketRateLimiter(5, 1 / 1000);

// In-memory cache keyed by anomaly signature so identical anomalies aren't
// re-explained repeatedly within a process lifetime (Requirement 4.5). The
// persisted `explanation` column on the anomalies table is the durable
// cache across restarts; callers should check that first via the repository
// before calling `explain()`.
const memoryCache = new Map<string, ExplanationResult & { source: 'llm' | 'fallback' }>();

export function anomalySignature(context: AnomalyContext): string {
  const { anomaly } = context;
  // Bucket timestamp to the nearest minute so near-duplicate detections of
  // the same underlying event collapse to one cache entry.
  const bucketTs = Math.floor(anomaly.ts / 60_000);
  return `${anomaly.metric}:${anomaly.kind}:${bucketTs}:${context.events.map((e) => e.id).join(',')}`;
}

let openaiClient: OpenAI | null | undefined;

function getClient(): OpenAI | null {
  if (openaiClient !== undefined) return openaiClient;
  const apiKey = process.env.OPENAI_API_KEY;
  openaiClient = apiKey ? new OpenAI({ apiKey }) : null;
  return openaiClient;
}

function buildPrompt(context: AnomalyContext): { system: string; user: string } {
  const { anomaly, events, logExcerpts, baseline } = context;

  const system =
    'You are an SRE assistant embedded in an observability dashboard. Given a detected anomaly and its ' +
    'surrounding context (nearby deploy/config events and error logs), write a short, plain-language ' +
    'explanation (2-4 sentences) of what happened, citing specific details from the context (event ' +
    'titles/IDs, timestamps, log patterns). Do not invent facts not present in the context. Then give a ' +
    'one-sentence suggested root cause / next step. Respond as JSON: {"explanation": string, "suggestedCause": string}.';

  const user = JSON.stringify(
    {
      anomaly: {
        metric: anomaly.metric,
        kind: anomaly.kind,
        time: new Date(anomaly.ts).toISOString(),
        severity: anomaly.severity,
        expected: anomaly.expected,
        actual: anomaly.actual,
        deviation: anomaly.deviation,
        meta: anomaly.meta,
      },
      baseline: { mean: baseline.mean, stddev: baseline.stddev, hourOfDay: baseline.hourOfDay },
      nearbyEvents: events.map((e) => ({
        id: e.id,
        type: e.type,
        title: e.title,
        time: new Date(e.ts).toISOString(),
        metadata: e.metadata,
      })),
      logExcerpts: logExcerpts.map((l) => ({
        time: new Date(l.ts).toISOString(),
        level: l.level,
        message: l.message,
        source: l.source,
      })),
    },
    null,
    2
  );

  return { system, user };
}

async function callOpenAI(context: AnomalyContext): Promise<ExplanationResult> {
  const client = getClient();
  if (!client) throw new Error('OPENAI_API_KEY not configured');

  const { system, user } = buildPrompt(context);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);

  try {
    const response = await client.chat.completions.create(
      {
        model: OPENAI_MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_tokens: 300,
      },
      { signal: controller.signal }
    );

    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error('Empty LLM response');
    const parsed = JSON.parse(content) as Partial<ExplanationResult>;
    if (!parsed.explanation || !parsed.suggestedCause) throw new Error('Malformed LLM response');
    return { explanation: parsed.explanation, suggestedCause: parsed.suggestedCause };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Produces a grounded explanation for an anomaly. Tries the LLM first (if
 * configured and within rate limits), falling back to the deterministic
 * template generator on any failure, timeout, or missing credentials
 * (Requirement 4.2, 4.4, 4.8). Results are cached in-memory by anomaly
 * signature (Requirement 4.5).
 */
export async function explain(
  context: AnomalyContext
): Promise<ExplanationResult & { source: 'llm' | 'fallback' }> {
  const signature = anomalySignature(context);
  const cached = memoryCache.get(signature);
  if (cached) return cached;

  const client = getClient();
  if (client && rateLimiter.tryAcquire()) {
    try {
      const result = await callOpenAI(context);
      const withSource = { ...result, source: 'llm' as const };
      memoryCache.set(signature, withSource);
      return withSource;
    } catch (err) {
      // Graceful degradation: fall through to template on any LLM error.
      console.warn('[llm] explanation call failed, using fallback:', (err as Error).message);
    }
  }

  const fallback = { ...templateExplain(context), source: 'fallback' as const };
  memoryCache.set(signature, fallback);
  return fallback;
}
