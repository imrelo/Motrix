import { TaskConnectionsSnapshotSchema } from '@shared/schemas/task-connections'
import type { DownloadTask } from '@shared/types/task'
import { TaskKind, TaskStatus, TaskType } from '@shared/types/task'
import { makeDownloadTask } from '@test-utils/task'
import { describe, expect, it, vi } from 'vitest'
import {
  createGetTaskConnectionsHandler,
  type GetTaskConnectionsDeps,
} from './get-task-connections'

function mediaDeps(
  mediaCoordinator: GetTaskConnectionsDeps['mediaCoordinator'],
  kind = TaskKind.Hls
) {
  return {
    mediaCoordinator,
    taskManager: {
      getById: vi.fn().mockReturnValue(makeDownloadTask({ kind })),
    },
    engineAdapter: { getTaskServers: vi.fn() },
  }
}

describe('getTaskConnections', () => {
  it.each([TaskKind.Hls, TaskKind.Mux])(
    'returns a live %s snapshot without dropping unknown or zero speeds',
    async (kind) => {
      const connections = [
        {
          id: 'video:0',
          stream: 'video' as const,
          index: 0,
          kind: 'segment' as const,
          status: 'downloading' as const,
          downloadedBytes: 25,
          totalBytes: null,
          downloadSpeed: null,
          attempt: 1,
        },
        {
          id: 'audio:0',
          stream: 'audio' as const,
          index: 0,
          kind: 'segment' as const,
          status: 'paused' as const,
          downloadedBytes: 5,
          totalBytes: 10,
          downloadSpeed: 0,
          attempt: 1,
        },
      ]
      const mediaCoordinator = {
        getTaskConnections: vi.fn().mockReturnValue(connections),
      }
      const result = await createGetTaskConnectionsHandler(
        mediaDeps(mediaCoordinator, kind)
      )({
        taskId: 'task',
      })
      expect(result).toEqual({ taskId: 'task', live: true, connections })
      expect(TaskConnectionsSnapshotSchema.parse(result)).toEqual(result)
      expect(mediaCoordinator.getTaskConnections).toHaveBeenCalledWith('task')
    }
  )

  it('distinguishes a runtime still preparing from an absent or finished runtime', async () => {
    const mediaCoordinator = {
      getTaskConnections: vi.fn().mockReturnValueOnce([]).mockReturnValue(null),
    }
    const handler = createGetTaskConnectionsHandler(mediaDeps(mediaCoordinator))
    await expect(handler({ taskId: 'preparing' })).resolves.toEqual({
      taskId: 'preparing',
      live: true,
      connections: [],
    })
    await expect(handler({ taskId: 'gone' })).resolves.toEqual({
      taskId: 'gone',
      live: false,
      connections: [],
    })
  })

  it.each([null, {}, { taskId: '' }, { taskId: 123 }])(
    'rejects an invalid request before reading runtime state: %j',
    async (payload) => {
      const mediaCoordinator = { getTaskConnections: vi.fn() }
      const handler = createGetTaskConnectionsHandler(
        mediaDeps(mediaCoordinator)
      )
      await expect(handler(payload)).rejects.toThrow()
      expect(mediaCoordinator.getTaskConnections).not.toHaveBeenCalled()
    }
  )
})

describe('direct task connections', () => {
  const servers = [
    {
      id: '1:https://cdn.example:0',
      fileIndex: 1,
      endpoint: 'https://cdn.example',
      downloadSpeed: 0,
    },
  ]

  function setup(overrides: Partial<DownloadTask> = {}) {
    let task: DownloadTask | undefined = makeDownloadTask(overrides)
    const mediaCoordinator = { getTaskConnections: vi.fn() }
    const engineAdapter = { getTaskServers: vi.fn().mockResolvedValue(servers) }
    const taskManager = { getById: vi.fn(() => task) }
    const handler = createGetTaskConnectionsHandler({
      mediaCoordinator,
      engineAdapter,
      taskManager,
    })
    return {
      handler,
      mediaCoordinator,
      engineAdapter,
      getTask: () => task,
      setTask: (next: DownloadTask | undefined) => {
        task = next
      },
    }
  }

  it.each([TaskType.Http, TaskType.Ftp, TaskType.Metalink])(
    'returns only real server fields for an active %s download',
    async (type) => {
      const { handler, engineAdapter, mediaCoordinator } = setup({ type })
      const result = await handler({ taskId: 'task-1' })
      expect(result).toEqual({
        taskId: 'task-1',
        live: true,
        connections: [],
        servers,
      })
      expect(TaskConnectionsSnapshotSchema.safeParse(result).success).toBe(true)
      expect(engineAdapter.getTaskServers).toHaveBeenCalledExactlyOnceWith(
        'gid-1'
      )
      expect(mediaCoordinator.getTaskConnections).not.toHaveBeenCalled()
    }
  )

  it.each([
    TaskStatus.Paused,
    TaskStatus.Queued,
    TaskStatus.Finalizing,
    TaskStatus.Completed,
    TaskStatus.Error,
    TaskStatus.Removed,
  ])('does not query servers for a %s task', async (status) => {
    const { handler, engineAdapter } = setup({ status })
    await expect(handler({ taskId: 'task-1' })).resolves.toEqual({
      taskId: 'task-1',
      live: false,
      connections: [],
      servers: [],
    })
    expect(engineAdapter.getTaskServers).not.toHaveBeenCalled()
  })

  it('returns an empty snapshot for a missing task and an engine-less direct task', async () => {
    const { handler, engineAdapter, setTask } = setup({ engineTaskId: '' })
    await expect(handler({ taskId: 'task-1' })).resolves.toMatchObject({
      live: false,
      servers: [],
    })
    setTask(undefined)
    await expect(handler({ taskId: 'missing' })).resolves.toEqual({
      taskId: 'missing',
      live: false,
      connections: [],
    })
    expect(engineAdapter.getTaskServers).not.toHaveBeenCalled()
  })

  it('reports an adapter without server support as unavailable', async () => {
    const handler = createGetTaskConnectionsHandler({
      taskManager: { getById: () => makeDownloadTask() },
      engineAdapter: {},
      mediaCoordinator: { getTaskConnections: vi.fn() },
    })
    await expect(handler({ taskId: 'task-1' })).resolves.toEqual({
      taskId: 'task-1',
      live: false,
      connections: [],
      servers: [],
      unavailable: true,
    })
  })

  it.each(['pause', 'complete', 'delete', 'retry'] as const)(
    'discards a response made stale by %s',
    async (change) => {
      const { handler, engineAdapter, getTask, setTask } = setup()
      const pending = Promise.withResolvers<typeof servers>()
      engineAdapter.getTaskServers.mockReturnValueOnce(pending.promise)
      const result = handler({ taskId: 'task-1' })
      if (change === 'delete') setTask(undefined)
      else {
        const task = getTask()!
        if (change === 'pause') task.status = TaskStatus.Paused
        if (change === 'complete') task.status = TaskStatus.Completed
        if (change === 'retry') task.engineTaskId = 'new-gid'
      }
      pending.resolve(servers)
      await expect(result).resolves.toEqual({
        taskId: 'task-1',
        live: false,
        connections: [],
        servers: [],
      })
    }
  )

  it('continues after a regular task refresh and resumes querying a paused task', async () => {
    const { handler, engineAdapter, getTask, setTask } = setup()
    const pending = Promise.withResolvers<typeof servers>()
    engineAdapter.getTaskServers.mockReturnValueOnce(pending.promise)
    const result = handler({ taskId: 'task-1' })
    setTask({ ...getTask()!, downloadedBytes: 123 })
    pending.resolve(servers)
    await expect(result).resolves.toMatchObject({ live: true, servers })
    getTask()!.status = TaskStatus.Paused
    await handler({ taskId: 'task-1' })
    expect(engineAdapter.getTaskServers).toHaveBeenCalledTimes(1)
    getTask()!.status = TaskStatus.Downloading
    await expect(handler({ taskId: 'task-1' })).resolves.toMatchObject({
      live: true,
      servers,
    })
    expect(engineAdapter.getTaskServers).toHaveBeenCalledTimes(2)
  })

  it('propagates an engine failure for Retry but ignores a failure after task deletion', async () => {
    const { handler, engineAdapter, setTask } = setup()
    const failure = new Error('Engine connection lost')
    engineAdapter.getTaskServers.mockRejectedValueOnce(failure)
    await expect(handler({ taskId: 'task-1' })).rejects.toBe(failure)
    const pending = Promise.withResolvers<typeof servers>()
    engineAdapter.getTaskServers.mockReturnValueOnce(pending.promise)
    const result = handler({ taskId: 'task-1' })
    setTask(undefined)
    pending.reject(failure)
    await expect(result).resolves.toMatchObject({ live: false, servers: [] })
  })

  it.each([TaskType.Bt, TaskType.Magnet])(
    'does not request server connections for %s peers',
    async (type) => {
      const { handler, engineAdapter } = setup({ type, kind: TaskKind.Bt })
      await expect(handler({ taskId: 'task-1' })).resolves.toEqual({
        taskId: 'task-1',
        live: false,
        connections: [],
      })
      expect(engineAdapter.getTaskServers).not.toHaveBeenCalled()
    }
  )
})
