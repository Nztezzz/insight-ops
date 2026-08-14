import type { Anomaly, ChatResult, EventMarker, LogLine, MetricName, MetricPoint, AlertConfig } from '../types';

const BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let message = `Request failed: ${res.status}`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch {
      // ignore body parse errors, use default message
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export function getHealth(): Promise<{ ok: boolean; demoMode: boolean; llmConfigured: boolean }> {
  return request('/health');
}

export function getMetricRange(metric: MetricName, from: number, to: number): Promise<MetricPoint[]> {
  return request(`/metrics?metric=${metric}&from=${from}&to=${to}`);
}

export function getEventRange(from: number, to: number): Promise<EventMarker[]> {
  return request(`/events?from=${from}&to=${to}`);
}

export function getLogRange(from: number, to: number): Promise<LogLine[]> {
  return request(`/logs?from=${from}&to=${to}`);
}

export function getAnomalies(params: { from?: number; to?: number; metric?: MetricName; limit?: number } = {}): Promise<Anomaly[]> {
  const search = new URLSearchParams();
  if (params.from !== undefined) search.set('from', String(params.from));
  if (params.to !== undefined) search.set('to', String(params.to));
  if (params.metric) search.set('metric', params.metric);
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  return request(`/anomalies?${search.toString()}`);
}

export function askDashboard(question: string): Promise<ChatResult> {
  return request('/chat', { method: 'POST', body: JSON.stringify({ question }) });
}

export function getAlertConfig(): Promise<AlertConfig> {
  return request('/alerts/config');
}

export function setAlertConfig(config: AlertConfig): Promise<AlertConfig> {
  return request('/alerts/config', { method: 'PUT', body: JSON.stringify(config) });
}
