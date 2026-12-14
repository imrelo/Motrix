import { z } from 'zod'

const bytes = z.number().finite().nonnegative()

export const TaskConnectionSchema = z.object({
  id: z.string(),
  stream: z.enum(['video', 'audio']),
  index: z.number().int().nonnegative(),
  kind: z.enum(['init', 'segment']),
  status: z.enum([
    'queued',
    'downloading',
    'retrying',
    'paused',
    'completed',
    'error',
  ]),
  downloadedBytes: bytes,
  totalBytes: bytes.nullable(),
  downloadSpeed: bytes.nullable(),
  attempt: z.number().int().nonnegative(),
})

export type TaskConnection = z.infer<typeof TaskConnectionSchema>

export const TaskServerConnectionSchema = z.object({
  id: z.string(),
  fileIndex: z.number().int().positive(),
  endpoint: z.string(),
  downloadSpeed: bytes.nullable(),
})

export type TaskServerConnection = z.infer<typeof TaskServerConnectionSchema>

export const TaskConnectionsSnapshotSchema = z.object({
  taskId: z.string(),
  live: z.boolean(),
  connections: z.array(TaskConnectionSchema),
  servers: z.array(TaskServerConnectionSchema).optional(),
  unavailable: z.boolean().optional(),
})

export type TaskConnectionsSnapshot = z.infer<
  typeof TaskConnectionsSnapshotSchema
>

export const TaskConnectionsRequestSchema = z.object({
  taskId: z.string().min(1),
})
