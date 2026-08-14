import { z } from 'zod';
import { METRIC_NAMES } from '../models/types.js';

export const metricPointSchema = z.object({
  metric: z.enum(METRIC_NAMES),
  value: z.number(),
  ts: z.number(),
  tags: z.record(z.string()).optional(),
});

export const metricPointsSchema = z.union([metricPointSchema, z.array(metricPointSchema)]);

export const logLineSchema = z.object({
  ts: z.number(),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  message: z.string().min(1),
  source: z.string().optional(),
  fields: z.record(z.unknown()).optional(),
});

export const logLinesSchema = z.union([logLineSchema, z.array(logLineSchema)]);

export const eventMarkerSchema = z.object({
  ts: z.number(),
  type: z.enum(['deploy', 'config_change', 'feature_flag', 'scaling', 'other']),
  title: z.string().min(1),
  metadata: z.record(z.unknown()).optional(),
});

export const alertConfigSchema = z.object({
  severityThreshold: z.enum(['low', 'medium', 'high']),
  webhookUrl: z.string().url().optional().or(z.literal('')),
});

export const chatRequestSchema = z.object({
  question: z.string().min(1),
});
