import { z } from 'zod'

export const hlsRetrySourceSchema = z.object({
  version: z.literal(1),
  url: z
    .string()
    .url()
    .refine((value) => {
      const url = new URL(value)
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      )
    }),
  exactHeight: z.number().int().positive().optional(),
  sourceKind: z.literal('hls').optional(),
  sourceId: z.string().min(1).max(512).optional(),
})

export type HlsRetrySource = z.infer<typeof hlsRetrySourceSchema>

export function parseHlsRetrySource(value: unknown): HlsRetrySource | null {
  const result = hlsRetrySourceSchema.safeParse(value)
  return result.success ? result.data : null
}
