import { TaskInstancePhase, TaskKind, TaskStatus } from '@shared/types/task'
import { makeDownloadTask } from '@test-utils/task'
import { describe, expect, it, vi } from 'vitest'
import { retryHlsTask } from './retry-hls-task'
import { TaskManager } from './task-manager'

function fixture() {
  const taskManager = new TaskManager()
  const task = makeDownloadTask({
    id: 'hls',
    kind: TaskKind.Hls,
    status: TaskStatus.Error,
    engineTaskId: '',
    instances: [],
  })
  task.instances.push({
    instanceId: 'seg:hls',
    motrixId: task.id,
    gid: null,
    phase: TaskInstancePhase.HlsSegment,
    status: TaskStatus.Error,
    progress: 0,
    totalBytes: 0,
    downloadedBytes: 0,
    uploadedBytes: 0,
    diskPath: task.diskPath,
    transitionPhase: task.transitionPhase,
    uris: [],
    uriHash: null,
    payload: {
      hlsRetrySource: {
        version: 1,
        url: 'https://example.test/watch/1',
        exactHeight: 720,
      },
    },
    createdAt: 1,
    updatedAt: 1,
  })
  taskManager.add(task)
  const deps = {
    taskManager,
    coordinator: {
      canRetry: vi.fn(() => false),
      retry: vi.fn(async () => ({ taskId: task.id })),
    },
    pipeline: { retryResolved: vi.fn(async () => ({ taskId: task.id })) },
    resolveMedia: vi.fn(async () => ({
      kind: 'hls' as const,
      playlist: '#EXTM3U',
      baseUrl: 'https://cdn.test/video.m3u8',
      container: 'mp4' as const,
      headers: { Cookie: 'fresh-private' },
      requestPolicy: { hostPermissions: ['https://cdn.test/*'] },
    })),
  }
  return { task, deps }
}

describe('retryHlsTask', () => {
  it('resolves persisted HLS source again with format hint and keeps task identity', async () => {
    const { task, deps } = fixture()
    await retryHlsTask(task.id, deps)
    expect(deps.resolveMedia).toHaveBeenCalledWith(
      'https://example.test/watch/1',
      undefined,
      { exactHeight: 720 }
    )
    expect(deps.pipeline.retryResolved).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: task.id,
        finalName: task.finalName,
        saveDir: task.saveDir,
        resolved: expect.objectContaining({
          headers: { Cookie: 'fresh-private' },
        }),
      })
    )
    expect(JSON.stringify(task)).not.toContain('fresh-private')
  })

  it('never resurrects a task removed while its source is resolving', async () => {
    const { task, deps } = fixture()
    deps.resolveMedia.mockImplementation(async () => {
      deps.taskManager.remove(task.id)
      return {
        kind: 'hls',
        playlist: '#EXTM3U',
        baseUrl: 'https://cdn.test/video.m3u8',
        container: 'mp4',
        headers: { Cookie: 'fresh-private' },
        requestPolicy: { hostPermissions: ['https://cdn.test/*'] },
      }
    })
    await expect(retryHlsTask(task.id, deps)).rejects.toThrow('changed')
    expect(deps.pipeline.retryResolved).not.toHaveBeenCalled()
    expect(deps.coordinator.retry).not.toHaveBeenCalled()
  })

  it('refuses old restored HLS with no replay inputs', async () => {
    const { task, deps } = fixture()
    task.instances[0].payload = {}
    await expect(retryHlsTask(task.id, deps)).rejects.toThrow('unavailable')
    expect(deps.resolveMedia).not.toHaveBeenCalled()
  })
})
