import type { MediaMetaStore } from '@core/task/media-meta-store'
import { vi } from 'vitest'

export function makeMediaMetaStoreStub() {
  return {
    reset: vi.fn<NonNullable<MediaMetaStore['reset']>>(
      async (id) => `/metadata/media/${id}/files.json`
    ),
    persist: vi.fn<MediaMetaStore['persist']>(
      async (id) => `/metadata/media/${id}/files.json`
    ),
    read: vi.fn<MediaMetaStore['read']>(async () => null),
    update: vi.fn<MediaMetaStore['update']>(),
    release: vi.fn<MediaMetaStore['release']>(async () => {}),
    remove: vi.fn<MediaMetaStore['remove']>(async () => {}),
  } satisfies MediaMetaStore
}
