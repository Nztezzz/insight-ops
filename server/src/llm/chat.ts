import type { DatabaseSync } from 'node:sqlite';
import OpenAI from 'openai';
import { inferTimeRange } from './timeRange.js';
import { queryAnomalies, queryEventRange, queryLogRange } from '../db/repository.js';
import { METRIC_NAMES } from '../models/types.js';

export interface ChatResult {
  answer: string;
  groundedOn: {
    from: number;
    to: number;
    anomalyIds: number[];
    eventIds: number[];
    logIds: number[];
  };
}

const OPENAI_MODEL = process.env.OPENAI_MODEL ?? 'gpt-4o-mini';
const LLM_TIMEOUT_MS = 5000;

let openaiClient: OpenAI | null | undefined;
function getClient(): OpenAI | null {
  if (openaiClient !== undefined) return openaiClient;
  const apiKey = process.env.OPENAI_API_KEY;
  openaiClient = apiKey ? new OpenAI({ apiKey }) : null;
  return openaiClient;
}

/**
 * Answers a natural-language question about system behavior, grounded in
 * stored metrics/logs/events/anomalies for the time range inferred from the
 * question (Requirement 4.7). Falls back to a templated summary if no LLM
 * is configured or the call fails (Requirement 4.8, 4.4).
 */
export async function askDashboard(db: DatabaseSync, question: string): Promise<ChatResult> {
  const { from, to } = inferTimeRange(question);

  const anomalies = queryAnomalies(db, { from, to, limit: 20 });
  const events = queryEventRange(db, from, to);
  const errorLogs = queryLogRange(db, from, to).filter((l) => l.level === 'error' || l.level === 'warn').slice(0, 15);

  const groundedOn = {
    from,
    to,
    anomalyIds: anomalies.map((a) => a.id!).filter((id) => id !== undefined),
    eventIds: events.map((e) => e.id!).filter((id) => id !== undefined),
    logIds: errorLogs.map((l) => l.id!).filter((id) => id !== undefined),
  };

  const client = getClient();
  if (client) {
    try {
      const answer = await callOpenAIChat(client, question, { from, to, anomalies, events, errorLogs });
      return { answer, groundedOn };
    } catch (err) {
      console.warn('[chat] LLM call failed, using fallback:', (err as Error).message);
    }
  }

  return { answer: templateAnswer(question, { from, to, anomalies, events, errorLogs }), groundedOn };
}

interface GroundingData {
  from: number;
  to: number;
  anomalies: ReturnType<typeof queryAnomalies>;
  events: ReturnType<typeof queryEventRange>;
  errorLogs: ReturnType<typeof queryLogRange>;
}

async function callOpenAIChat(client: OpenAI, question: string, data: GroundingData): Promise<string> {
  const system =
    'You are an SRE assistant embedded in an observability dashboard. Answer the user question using ONLY ' +
    'the provided metrics/anomalies/events/logs context. Cite specific timestamps, event titles, or log ' +
    'patterns from the context. If the context does not contain enough information to answer, say so ' +
    'plainly instead of guessing. Keep the answer to 2-5 sentences.';

  const user = JSON.stringify(
    {
      question,
      rangeCoveredByContext: { from: new Date(data.from).toISOString(), to: new Date(data.to).toISOString() },
      anomalies: data.anomalies.map((a) => ({
        metric: a.metric,
        kind: a.kind,
        time: new Date(a.ts).toISOString(),
        severity: a.severity,
        expected: a.expected,
        actual: a.actual,
        explanation: a.explanation,
      })),
      events: data.events.map((e) => ({ type: e.type, title: e.title, time: new Date(e.ts).toISOString() })),
      errorLogs: data.errorLogs.map((l) => ({ time: new Date(l.ts).toISOString(), level: l.level, message: l.message })),
    },
    null,
    2
  );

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
        temperature: 0.3,
        max_tokens: 300,
      },
      { signal: controller.signal }
    );
    const content = response.choices[0]?.message?.content;
    if (!content) throw new Error('Empty LLM response');
    return content.trim();
  } finally {
    clearTimeout(timeout);
  }
}

function templateAnswer(question: string, data: GroundingData): string {
  const rangeStr = `${new Date(data.from).toLocaleString()} - ${new Date(data.to).toLocaleString()}`;

  if (data.anomalies.length === 0) {
    return `I didn't find any detected anomalies between ${rangeStr}. ${
      data.events.length > 0
        ? `There ${data.events.length === 1 ? 'was' : 'were'} ${data.events.length} event(s) in that window: ${data.events
            .map((e) => `"${e.title}"`)
            .join(', ')}.`
        : 'No deploy/config/scaling events were recorded in that window either.'
    }`;
  }

  const lines = data.anomalies.slice(0, 5).map((a) => {
    const time = new Date(a.ts).toLocaleTimeString();
    const base = `${a.metric} ${a.kind} at ${time} (expected ~${a.expected}, actual ${a.actual}, severity ${a.severity})`;
    return a.explanation ? `${base} - ${a.explanation}` : base;
  });

  return `Between ${rangeStr}, I found ${data.anomalies.length} anomaly record(s):\n${lines.join('\n')}`;
}
